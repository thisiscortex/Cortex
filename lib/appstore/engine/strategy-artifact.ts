import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ArtifactInstall } from '../manifest';
import {
  ArtifactDescriptorError,
  readAppArtifactDescriptor,
  selectArtifactTarget,
  type AppArtifact,
  type AppArtifactTarget,
} from '../artifact-descriptor';
import { resolveInside } from '../fs';
import { acquireDirLease } from '../archive-lease';
import { scheduleArchiveSweepOnce } from '../archive-sweeper';
import { appPaths } from '../paths';
import {
  ArtifactArchiveError,
  ArtifactDownloadError,
  downloadVerifiedArtifact,
  extractVerifiedArchive,
} from './artifact-runtime';
import { EngineError } from './types';

/**
 * The artifact strategy: install pinned, prebuilt downloads.
 *
 * The ordering exists to make one property true — **`current/` is never touched
 * until everything has been verified**. Downloads land in a cache, extraction
 * lands in staging, `expectedInstalledPaths` is checked in staging, and only
 * then is the tree promoted. A half-installed product whose binaries are absent
 * would otherwise be indistinguishable from a working one until it was run.
 *
 *   download → verify (sha256 + exact bytes + redirect allowlist)
 *     → extract into staging (entry caps, size caps, symlink-escape checks)
 *     → assert expectedInstalledPaths in staging
 *     → promote into current/
 *
 * There is no `probe` field. CapForge and cua-driver both run one — execute the
 * installed binary, compare its stdout digest — and it is a genuinely good
 * check, but it means the install EXECUTES third-party code it just downloaded,
 * as the host, before anything has reviewed it. An app that wants that declares
 * `install.adapter`, which is reviewed as an adapter and runs in its own child
 * process. Add the field when a product needs it, not in advance.
 */

export interface ArtifactProgress {
  /** 0-1 across the whole target, not per artifact. */
  fraction: number;
  label: string;
}

export interface ArtifactInstallOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (progress: ArtifactProgress) => void;
  /** Overrides the host target. Only tests should pass this. */
  targetId?: Parameters<typeof selectArtifactTarget>[1];
}

/** Copy a verified staging tree over the install, creating what is missing. */
function promoteTree(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const destination = path.join(to, entry.name);
    if (entry.isDirectory()) {
      promoteTree(source, destination);
    } else if (entry.isSymbolicLink()) {
      // Already proven to resolve inside the extraction root by the extractor;
      // recreated rather than followed so a link never becomes a copy.
      fs.rmSync(destination, { force: true });
      fs.symlinkSync(fs.readlinkSync(source), destination);
    } else if (entry.isFile()) {
      fs.rmSync(destination, { force: true });
      fs.copyFileSync(source, destination);
      fs.chmodSync(destination, fs.statSync(source).mode & 0o777);
    }
    // Anything else — a device node, a socket — is not something an app package
    // has any business installing, and the extractor already refused it.
  }
}

function assertInstalled(root: string, target: AppArtifactTarget): void {
  for (const relative of target.expectedInstalledPaths) {
    const resolved = resolveInside(root, relative);
    if (!fs.existsSync(resolved)) {
      throw new EngineError(
        `The downloaded artifacts did not produce "${relative}", which this app says it installs.`,
        'artifact_missing_installed_path',
      );
    }
  }
}

async function placeArtifact(
  artifact: AppArtifact,
  archivePath: string,
  stagingRoot: string,
  stagingOut: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  const destination = resolveInside(stagingOut, ...artifact.installRelativePath.split('/'));

  if (artifact.kind === 'file') {
    // `installRelativePath` names the FILE for a bare download, and the
    // directory to unpack into for an archive. Both are already proven to stay
    // inside the install by `resolveInside`.
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    fs.copyFileSync(archivePath, destination);
    return;
  }

  fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
  await extractVerifiedArchive({ artifact, archivePath, stagingRoot, destination, signal });
}

export async function artifactInstall(
  appId: string,
  install: ArtifactInstall,
  options: ArtifactInstallOptions = {},
): Promise<{ targetId: string; artifactIds: string[] }> {
  const paths = appPaths(appId);
  const descriptorPath = resolveInside(paths.current, install.descriptorRef);

  let descriptor;
  try {
    descriptor = readAppArtifactDescriptor(descriptorPath);
  } catch (error) {
    if (error instanceof ArtifactDescriptorError) throw new EngineError(error.message, error.code);
    throw error;
  }

  const selected = selectArtifactTarget(descriptor, options.targetId);
  if (!selected) {
    // Named, not generic: "this app is not available for your computer" with
    // the platform spelled out is the difference between a user filing a bug
    // and a user understanding the product.
    throw new EngineError(
      `This app does not ship a build for ${process.platform}-${process.arch}. It supports: ${Object.keys(descriptor.targets).join(', ')}.`,
      'artifact_platform_unsupported',
    );
  }
  const { targetId, target } = selected;

  // Both inside the app root, so an uninstall reclaims the download cache with
  // everything else rather than leaving gigabytes behind.
  const downloadsRoot = path.join(paths.root, 'downloads');
  const stagingParent = path.join(paths.root, 'staging');
  const stagingRoot = path.join(stagingParent, crypto.randomUUID());
  const stagingOut = path.join(stagingRoot, 'out');
  fs.mkdirSync(stagingOut, { recursive: true, mode: 0o700 });

  scheduleArchiveSweepOnce();
  // Held for the whole install: it keeps the sweeper and a concurrent install
  // of another app off these archives, and is how a finished install deletes its
  // own downloads without pulling one out from under a live neighbour.
  const lease = await acquireDirLease(downloadsRoot);
  const consumed: string[] = [];

  const totalBytes = target.artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0);
  let completedBytes = 0;

  try {
    for (const artifact of target.artifacts) {
      const downloaded = await downloadVerifiedArtifact(artifact, {
        downloadsRoot,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        onProgress: ({ bytesDownloaded }) => {
          options.onProgress?.({
            fraction: totalBytes === 0 ? 1 : Math.min(1, (completedBytes + bytesDownloaded) / totalBytes),
            label: `Downloading ${artifact.id}`,
          });
        },
      });
      completedBytes += artifact.bytes;
      consumed.push(downloaded.filePath);

      options.onProgress?.({
        fraction: totalBytes === 0 ? 1 : completedBytes / totalBytes,
        label: `Unpacking ${artifact.id}`,
      });
      await placeArtifact(artifact, downloaded.filePath, stagingRoot, stagingOut, options.signal);
    }

    // In staging, before promotion: a target that did not produce what it
    // promised must never reach the install directory at all.
    assertInstalled(stagingOut, target);
    promoteTree(stagingOut, paths.current);
    assertInstalled(paths.current, target);
    // Verified and promoted: the install is the only copy that matters. A
    // failed install never reaches this line, so its verified downloads stay
    // for the retry (and the sweeper ages them out if nobody retries).
    lease.discard(consumed);
  } catch (error) {
    if (error instanceof EngineError) throw error;
    if (error instanceof ArtifactDownloadError) {
      throw new EngineError(
        `An artifact this app pins could not be downloaded: ${error.message}`,
        'artifact_download_failed',
      );
    }
    if (error instanceof ArtifactArchiveError) {
      throw new EngineError(
        `An artifact this app pins could not be unpacked: ${error.message}`,
        'artifact_extract_failed',
      );
    }
    throw error;
  } finally {
    // Staging is per-install; the download CACHE is kept, so a repair after a
    // failure does not re-download gigabytes that already verified.
    fs.rmSync(stagingRoot, { recursive: true, force: true });
    // And the parent, once it is empty. A concurrent install of the same app is
    // already refused by `operation_in_progress`, but rmdir fails harmlessly on
    // a non-empty directory either way, so this can never take another
    // install's staging with it.
    try { fs.rmdirSync(stagingParent); } catch { /* still in use, or already gone */ }
    lease.release();
  }

  return { targetId, artifactIds: target.artifacts.map((artifact) => artifact.id) };
}

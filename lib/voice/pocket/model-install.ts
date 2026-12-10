import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as tar from 'tar';
import { downloadVerified } from '@/lib/models/download';
import {
  POCKET_RELEASE_BYTES,
  POCKET_RELEASE_HOSTS,
  POCKET_RELEASE_SHA256,
  POCKET_RELEASE_URL,
  pocketModelDir,
  pocketModelFiles,
  voiceTtsRoot,
} from './manifest';
import { pocketArchivePath, pocketModelOnDisk } from './model-files';

/**
 * Download the pinned Pocket release asset once, verify it, extract the two
 * model files into the single canonical `voice-tts/pocket-model/`, and delete
 * the archive. No installer archive survives an install: not the `.partial`,
 * not the finished `.tar.gz`, not the extraction staging directory.
 *
 * The caller holds the cross-process model lock (model-gate.ts), which is what
 * makes the fixed-name `.partial` safe to resume.
 */

export class PocketModelError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'PocketModelError';
  }
}

function sha256File(file: string): string | null {
  try {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let read: number;
      while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
    } finally { fs.closeSync(fd); }
    return hash.digest('hex');
  } catch { return null; }
}

/** Full hash check of an extracted model directory. */
export function pocketModelVerified(dir: string): boolean {
  for (const [name, { bytes, sha256 }] of Object.entries(pocketModelFiles())) {
    try {
      const stat = fs.lstatSync(path.join(dir, name));
      if (!stat.isFile() || stat.size !== bytes || sha256File(path.join(dir, name)) !== sha256) return false;
    } catch { return false; }
  }
  return true;
}

async function extractVerified(archive: string, staging: string): Promise<void> {
  const seen = new Set<string>();
  // Never throw from the entry callback: tar emits it synchronously and a throw there is an uncaught exception.
  let unexpected = false;
  await tar.t({
    file: archive,
    strict: true,
    onReadEntry(entry) {
      const name = String(entry.path || '').replace(/^\.\//, '').replace(/\/+$/, '');
      // The macOS-built release carries two AppleDouble sidecars; they hold no weights and are skipped.
      if (name.startsWith('._') && Object.hasOwn(pocketModelFiles(), name.slice(2)) && entry.type === 'File' && entry.size <= 1024) return;
      if (entry.type !== 'File' || !Object.hasOwn(pocketModelFiles(), name) || seen.has(name)) { unexpected = true; return; }
      seen.add(name);
    },
  });
  if (unexpected) throw new PocketModelError('The Pocket model archive has unexpected contents.', 'pocket_archive_invalid');
  if (seen.size !== Object.keys(pocketModelFiles()).length) {
    throw new PocketModelError('The Pocket model archive is incomplete.', 'pocket_archive_invalid');
  }
  await tar.x({
    file: archive, cwd: staging, strict: true, preservePaths: false,
    filter: (name) => !path.posix.basename(name).startsWith('._'),
  });
}

export async function installPocketModel(options: {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onProgress?: (bytesDone: number, bytesTotal: number) => void;
  onStage?: (stage: 'model' | 'verifying') => void;
  /** Tests substitute a tiny archive; production always uses the pinned release. */
  release?: { url: string; bytes: number; sha256: string };
} = {}): Promise<{ downloadedBytes: number }> {
  if (pocketModelOnDisk() && pocketModelVerified(pocketModelDir())) return { downloadedBytes: 0 };
  const release = options.release ?? { url: POCKET_RELEASE_URL, bytes: POCKET_RELEASE_BYTES, sha256: POCKET_RELEASE_SHA256 };
  const archive = pocketArchivePath();
  const root = voiceTtsRoot();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const staging = path.join(root, `.model-staging-${process.pid}-${crypto.randomUUID()}`);
  let backup: string | null = null;
  let downloadedBytes = 0;
  try {
    options.onStage?.('model');
    ({ bytes: downloadedBytes } = await downloadVerified({
      url: release.url,
      destination: archive,
      allowedHosts: [...POCKET_RELEASE_HOSTS],
      digest: { sha256: release.sha256 },
      expectedBytes: release.bytes,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      resume: true,
      onProgress: (done, total) => options.onProgress?.(done, total ?? release.bytes),
    }));
    options.onStage?.('verifying');
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    await extractVerified(archive, staging);
    if (!pocketModelVerified(staging)) throw new PocketModelError('The Pocket model files failed checksum verification.', 'pocket_model_corrupt');
    const target = pocketModelDir();
    if (fs.existsSync(target)) {
      if (fs.lstatSync(target).isSymbolicLink()) throw new PocketModelError('The Pocket model folder must not be a symlink.', 'pocket_model_unsafe');
      backup = path.join(root, `.model-backup-${process.pid}-${crypto.randomUUID()}`);
      fs.renameSync(target, backup);
    }
    try { fs.renameSync(staging, target); } catch (error) {
      if (backup) fs.renameSync(backup, target);
      throw error;
    }
    for (const name of Object.keys(pocketModelFiles())) { try { fs.chmodSync(path.join(target, name), 0o600); } catch { /* best effort */ } }
    try { fs.chmodSync(target, 0o700); } catch { /* best effort */ }
    if (backup) { fs.rmSync(backup, { recursive: true, force: true }); backup = null; }
    return { downloadedBytes };
  } catch (error) {
    if (backup && fs.existsSync(backup)) {
      fs.rmSync(pocketModelDir(), { recursive: true, force: true });
      fs.renameSync(backup, pocketModelDir());
    }
    if ((error as { code?: string }).code === 'pocket_archive_invalid') fs.rmSync(archive, { force: true });
    throw error;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    // Never keep the installer archive: a finished one is deleted here; an interrupted `.partial` is kept (resume) by downloadVerified.
    fs.rmSync(archive, { force: true });
    try { fs.rmdirSync(path.dirname(archive)); } catch { /* still holds a .partial, or already gone */ }
  }
}

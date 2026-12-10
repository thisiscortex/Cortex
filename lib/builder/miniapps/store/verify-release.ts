// Verifies the App Store assets of a published mini app release the way an
// install will meet them: downloaded anonymously, checked by the registry's and
// the engine's own code, then installed into a throwaway folder and started.
// Builder's Store preflight runs it, and so does the team before it signs a
// registry entry (scripts/review-miniapp-store-submission.ts): the preflight on
// the author's computer is a convenience, never the proof.

import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { readAppArtifactDescriptor, type AppArtifact } from '../../../appstore/artifact-descriptor';
import { downloadVerifiedArtifact, extractVerifiedArchive } from '../../../appstore/engine/artifact-runtime';
import { parseCortexAppManifestBytes } from '../../../appstore/manifest';
import { fetchVerifiedPackageRegistry, inspectAndExtractArchive } from '../../../appstore/registry';
import { findNodeBin } from '../../../paths';
import { releaseAssetUrl } from '../../core';
import { checkMiniAppArchive, isElectronBundle, launchMiniApp, launchTauriMiniApp } from '../smoke';
import {
  STORE_APPS_DIR, STORE_ID_PREFIX, STORE_MIN_API, STORE_REDIRECT_HOSTS, STORE_STATIC_FILES,
  storeManifestText, storePackageJsonText, storeStaticFile,
} from './layout';
import { storeReleaseName, type StoreArch, type StoreRelease } from './package';

const MAX_RELEASE_BYTES = 64 * 1024;
const MAX_PACKAGE_BYTES = 5 * 1024 * 1024;
const SHA = /^[0-9a-f]{64}$/;

export interface StoreCheck {
  name: string;
  ok: boolean;
  detail: string;
  advisory?: boolean;
  /** Who can repair a failure: new release options, or a change to the app. */
  fix?: StoreFix;
}

export type StoreFix = 'options' | 'code';

export interface StoreVerification {
  ok: boolean;
  checks: StoreCheck[];
  release: StoreRelease | null;
}

export interface VerifyStoreReleaseInput {
  repo: string;
  tag: string;
  slug: string;
  /** An empty scratch folder; removed by the caller. */
  workDir: string;
  fetchImpl?: typeof fetch;
  /** Start the built app on this Mac (off in tests without a real bundle). */
  launch?: boolean;
}

class CheckFailed extends Error {}
/** Nothing about the app or its release is wrong: only checking again helps. */
class RegistryUnread extends CheckFailed {}
const fail = (message: string): never => { throw new CheckFailed(message); };

const sha256 = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');

async function fetchRelease(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const response = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000), cache: 'no-store' });
  if (response.status === 404) {
    return fail('The release has no App Store package, or its repository is private. Turn on "Cortex App Store package" in Set up release, publish again, and keep the repository public.');
  }
  if (!response.ok) return fail(`GitHub answered ${response.status} for the release description.`);
  const text = await response.text();
  if (text.length > MAX_RELEASE_BYTES) return fail('The release description is too large.');
  try { return JSON.parse(text); } catch { return fail('The release description is not JSON.'); }
}

/** Every address must be this release's own asset: nothing may point elsewhere. */
function parseRelease(value: unknown, input: VerifyStoreReleaseInput): StoreRelease {
  const release = value as StoreRelease;
  const id = `${STORE_ID_PREFIX}${input.slug}`;
  const version = input.tag.replace(/^v/, '');
  const asset = (name: string) => releaseAssetUrl(input.repo, input.tag, name);
  const wrong = (field: string) => fail(`The release description has a wrong ${field}.`);
  if (!release || typeof release !== 'object' || release.schemaVersion !== 1) wrong('schemaVersion');
  if (release.id !== id) wrong('app id');
  if (release.tag !== input.tag || release.version !== version) wrong('version');
  if (typeof release.name !== 'string' || !release.name || release.name.length > 60) wrong('name');
  if (typeof release.commit !== 'string' || !/^[0-9a-f]{40}$/.test(release.commit)) wrong('commit');
  if (release.repository?.toLowerCase() !== `https://github.com/${input.repo}`.toLowerCase()) wrong('repository');
  if (release.minCortexApi !== STORE_MIN_API) wrong('minCortexApi');
  if (release.signing !== 'adhoc' && release.signing !== 'developer-id') wrong('signing');
  if ((release.signing === 'adhoc') !== (release.teamId === null)) wrong('teamId');
  if (release.manifestUrl !== asset(`${id}-${version}.cortex-app.json`) || !SHA.test(release.manifestSha256)) wrong('manifest');
  const archive = release.archive;
  if (archive?.url !== asset(`${id}-${version}.tar.gz`) || !SHA.test(archive.sha256)
    || !Number.isInteger(archive.bytes) || archive.bytes <= 0 || archive.bytes > MAX_PACKAGE_BYTES) wrong('package');
  if (JSON.stringify(archive.allowedRedirectHosts) !== JSON.stringify(STORE_REDIRECT_HOSTS)) wrong('redirect hosts');
  if (!Array.isArray(release.platforms) || !release.platforms.length
    || release.platforms.some((platform) => platform !== 'darwin-arm64' && platform !== 'darwin-x64')) wrong('platforms');
  if (release.iconUrl !== null && release.iconUrl !== asset(`${id}-icon.png`)) wrong('icon');
  return release;
}

function listFiles(root: string, prefix = ''): string[] {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(root, relative) : [relative];
  });
}

/** The package may hold nothing but what Cortex itself writes into one. */
function checkPackage(dir: string, release: StoreRelease, slug: string): void {
  const manifestBytes = fs.readFileSync(path.join(dir, 'cortex-app.json'));
  parseCortexAppManifestBytes(manifestBytes);
  if (sha256(manifestBytes) !== release.manifestSha256) fail('The packaged manifest is not the one the release names.');
  if (manifestBytes.toString('utf8') !== storeManifestText({ slug, productName: release.name, version: release.version })) {
    fail('The packaged manifest differs from the one Cortex Builder writes. Publish again with this version of Cortex.');
  }
  const expected = ['app.json', 'cortex-app.json', 'package.json', 'runtime-descriptor.json', ...STORE_STATIC_FILES].sort();
  const found = listFiles(dir).sort();
  if (JSON.stringify(found) !== JSON.stringify(expected)) fail(`The package holds unexpected files: ${found.join(', ')}`);
  for (const relative of STORE_STATIC_FILES) {
    if (fs.readFileSync(path.join(dir, relative), 'utf8') !== storeStaticFile(relative)) {
      fail(`${relative} differs from Cortex Builder's own copy. Publish again with this version of Cortex.`);
    }
  }
  if (fs.readFileSync(path.join(dir, 'package.json'), 'utf8') !== storePackageJsonText({ slug, version: release.version })) {
    fail('The packaged package.json differs from the one Cortex Builder writes.');
  }
  const app = JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8')) as Record<string, unknown>;
  if (app.bundleId !== `app.cortex.miniapp.${slug}` || app.signing !== release.signing || app.teamId !== release.teamId || app.name !== release.name) {
    fail('app.json does not describe this app and its signature.');
  }
}

function platformArtifacts(dir: string, release: StoreRelease, input: VerifyStoreReleaseInput) {
  const descriptor = readAppArtifactDescriptor(path.join(dir, 'runtime-descriptor.json'));
  const platforms = Object.keys(descriptor.targets).sort();
  if (JSON.stringify(platforms) !== JSON.stringify([...release.platforms].sort())) fail('The package and the release name different platforms.');
  return platforms.map((platform) => {
    const target = descriptor.targets[platform as keyof typeof descriptor.targets]!;
    const arch = platform.replace('darwin-', '') as StoreArch;
    const [artifact, ...more] = target.artifacts;
    const url = releaseAssetUrl(input.repo, input.tag, `${input.slug}-${release.version}-mac-${arch}.app.tar.gz`);
    if (more.length || artifact.url !== url || artifact.installRelativePath !== STORE_APPS_DIR
      || JSON.stringify(artifact.allowedRedirectHosts) !== JSON.stringify(STORE_REDIRECT_HOSTS)) {
      fail(`The ${platform} download does not point at this release.`);
    }
    return { arch, artifact, expected: target.expectedInstalledPaths };
  });
}

const childEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => {
  const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1', ...extra };
  for (const key of ['HOME', 'USER', 'PATH', 'TMPDIR', 'CFFIXED_USER_HOME']) if (process.env[key]) env[key] = process.env[key]!;
  return env as NodeJS.ProcessEnv;
};

function runAdapter(dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(findNodeBin(), ['cortex/adapter.mjs'], { cwd: dir, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new CheckFailed(output.trim().slice(-600) || `the install check exited with ${code}`));
    });
  });
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = net.createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as net.AddressInfo;
    server.close(() => resolve(port));
  });
});

/** The service behind Open must answer; nothing is opened here. */
async function checkControl(dir: string): Promise<void> {
  const port = await freePort();
  const child: ChildProcess = spawn(findNodeBin(), ['control/server.mjs'], { cwd: dir, env: childEnv({ MINIAPP_CONTROL_PORT: String(port) }), stdio: 'ignore' });
  try {
    const deadline = Date.now() + 15_000;
    for (;;) {
      try {
        const health = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_000) });
        if (health.ok) break;
      } catch { /* not listening yet */ }
      if (child.exitCode !== null || Date.now() > deadline) fail('The Open service did not start.');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const status = await (await fetch(`http://127.0.0.1:${port}/api/launch`, { signal: AbortSignal.timeout(10_000) })).json() as { state?: string };
    if (!['ready', 'starting', 'failed'].includes(status.state ?? '')) fail('The Open service gave an unreadable status.');
  } finally {
    child.kill('SIGKILL');
  }
}

async function checkArch(entry: { arch: StoreArch; artifact: AppArtifact; expected: string[] }, packageDir: string, input: VerifyStoreReleaseInput): Promise<string> {
  const root = path.join(input.workDir, entry.arch);
  fs.cpSync(packageDir, root, { recursive: true });
  const downloaded = await downloadVerifiedArtifact(entry.artifact, { downloadsRoot: path.join(input.workDir, 'downloads'), fetchImpl: input.fetchImpl });
  const destination = path.join(root, STORE_APPS_DIR);
  fs.mkdirSync(destination, { recursive: true });
  await extractVerifiedArchive({ artifact: entry.artifact, archivePath: downloaded.filePath, stagingRoot: root, destination });
  const missing = entry.expected.filter((relative) => !fs.existsSync(path.join(root, relative)));
  if (missing.length) fail(`The download lacks ${missing.join(', ')}`);
  await runAdapter(root);
  await checkControl(root);
  const executable = path.join(root, entry.expected.find((relative) => relative.includes('/Contents/MacOS/'))!);
  // An Electron app is looked into; a Tauri app has its frontend inside the executable and is started.
  if (isElectronBundle(executable)) checkMiniAppArchive(path.join(executable, '..', '..', 'Resources', 'app.asar'));
  // Only this Mac's own build is started; the other one is checked without running.
  if (entry.arch !== process.arch || input.launch === false) return `${entry.arch}: installed into a scratch folder and checked`;
  await (isElectronBundle(executable) ? launchMiniApp : launchTauriMiniApp)(executable);
  return `${entry.arch}: installed into a scratch folder and started`;
}

export async function verifyStoreRelease(input: VerifyStoreReleaseInput): Promise<StoreVerification> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const checks: StoreCheck[] = [];
  let release: StoreRelease | null = null;
  let failed = false;
  /** Runs one step; once a required one fails, what depends on it is not run. */
  const step = async (name: string, run: () => Promise<string>, fix?: StoreFix) => {
    if (failed) return;
    try {
      checks.push({ name, ok: true, detail: await run() });
    } catch (error) {
      failed = true;
      checks.push({ name, ok: false, detail: (error instanceof Error ? error.message : String(error)).slice(0, 600), fix: error instanceof RegistryUnread ? undefined : fix });
    }
  };

  const id = `${STORE_ID_PREFIX}${input.slug}`;
  const packageDir = path.join(input.workDir, 'package');
  let artifacts: ReturnType<typeof platformArtifacts> = [];

  await step('App Store package is public', async () => {
    const url = releaseAssetUrl(input.repo, input.tag, storeReleaseName(id, input.tag.replace(/^v/, '')));
    release = parseRelease(await fetchRelease(url, fetchImpl), input);
    return `${input.repo}@${input.tag}`;
  }, 'options');
  await step('Package matches its description', async () => {
    const downloaded = await downloadVerifiedArtifact(
      { id: 'package', kind: 'file', url: release!.archive.url, bytes: release!.archive.bytes, sha256: release!.archive.sha256, allowedRedirectHosts: STORE_REDIRECT_HOSTS, installRelativePath: 'package.tar.gz' },
      { downloadsRoot: path.join(input.workDir, 'downloads'), fetchImpl },
    );
    await inspectAndExtractArchive(downloaded.filePath, packageDir);
    return `sha256 ${release!.archive.sha256.slice(0, 12)}…`;
  }, 'options');
  await step('Structure follows the App Store layout', async () => {
    checkPackage(packageDir, release!, input.slug);
    artifacts = platformArtifacts(packageDir, release!, input);
    return `${id} · ${release!.platforms.join(', ')}`;
  }, 'options');
  await step('Installs and starts', async () => {
    const results: string[] = [];
    for (const entry of artifacts) results.push(await checkArch(entry, packageDir, input));
    return results.join(' · ');
  }, 'code');
  if (!failed) {
    const publisher = release!.signing === 'adhoc'
      ? 'Ad-hoc signed: Apple has not verified the publisher, and the listing says so.'
      : `Developer ID team ${release!.teamId}`;
    checks.push({ name: 'Publisher', ok: release!.signing !== 'adhoc', detail: publisher, advisory: true });
  }
  await step('App id is available', async () => {
    let registry;
    try {
      registry = await fetchVerifiedPackageRegistry({ fetchImpl });
    } catch (error) {
      throw new RegistryUnread(`The App Store registry could not be read, so the id could not be checked. Try again. ${(error as Error).message}`);
    }
    const taken = registry.packages.find((entry) => entry.id === id);
    if (taken && taken.repository.replace(/\/$/, '').toLowerCase() !== release!.repository.toLowerCase()) {
      return fail(`"${id}" already belongs to another app in the store. Rename the app.`);
    }
    return taken ? `${id} is already listed from this repository (this is an update)` : `${id} is free`;
  }, 'code');

  return { ok: !failed, checks, release: failed ? null : release };
}

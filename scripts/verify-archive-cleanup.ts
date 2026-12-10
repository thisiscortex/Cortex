import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';

// Everything under a throwaway root BEFORE any app module is loaded: this
// verifier deletes files, so it must never be able to see the real data dir.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-archive-cleanup-')));
const dataDir = path.join(root, 'data');
const registryCache = path.join(root, 'registry-cache');
process.env.CORTEX_DATA_DIR = dataDir;
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');
process.env.CORTEX_APPSTORE_REGISTRY_CACHE_ROOT = registryCache;
process.env.CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP = '1';
process.env.CORTEX_ARCHIVE_SWEEP = '0';
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'appstore-subscription.json'), JSON.stringify({ whopLicenseKey: 'C-ARCHIVE-VERIFY' }), { mode: 0o600 });

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 24 * 60 * 60_000;
const registryUrl = 'http://127.0.0.1:48762/registry.json';
const archiveUrl = 'http://127.0.0.1:48762/pkg.tar.gz';
process.env.APP_STORE_PACKAGE_REGISTRY_URL = registryUrl;

const sha = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');
const hex20 = (seed: string) => sha(Buffer.from(seed)).slice(0, 20);
const checks: string[] = [];
const pass = (label: string) => { checks.push(label); console.log(`ok   ${label}`); };

function age(file: string, ms: number): void {
  const t = new Date(Date.now() - ms);
  fs.utimesSync(file, t, t);
}
function put(file: string, size = 64, ageMs = 3 * DAY): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(size, 7));
  age(file, ageMs);
  return file;
}
function run(mode: string, ...args: string[]): Promise<{ ok: boolean; failure?: string | null; removedFiles?: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn('bun', [path.join(REPO, 'scripts/archive-cleanup-tests/worker.ts'), mode, ...args], {
      env: process.env, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', (code) => {
      if (code !== 0) return reject(new Error(`worker ${mode} exited ${code}`));
      try { resolve(JSON.parse(out)); } catch (error) { reject(error); }
    });
  });
}

async function main(): Promise<void> {
  const lease = await import('../lib/appstore/archive-lease');
  const sweeper = await import('../lib/appstore/archive-sweeper');
  const registry = await import('../lib/appstore/registry');
  const { cloneOrCopyFileExclusive } = await import('../lib/appstore/fs');

  // ---- 1. Registry: archive removed after a successful install -------------
  const manifestBytes = fs.readFileSync(path.join(REPO, 'lib/appstore/manifests/openbot.cortex-app.json'));
  const appManifest = JSON.parse(manifestBytes.toString('utf8'));
  const appId = String(appManifest.id);
  const pkgSource = path.join(root, 'pkg-source');
  fs.mkdirSync(pkgSource);
  fs.writeFileSync(path.join(pkgSource, 'cortex-app.json'), manifestBytes);
  const archiveFile = path.join(root, 'pkg.tar.gz');
  await tar.c({ cwd: pkgSource, file: archiveFile, gzip: true, portable: true, noMtime: true }, ['cortex-app.json']);
  const archiveBytes = fs.readFileSync(archiveFile);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON = JSON.stringify({ k: publicKey.export({ format: 'pem', type: 'spki' }).toString() });
  const sign = (manifestSha256: string) => {
    const unsigned = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      packages: [{
        id: appId,
        version: String(appManifest.version),
        repository: `https://github.com/thisiscortex/cortex-app-${appId}`,
        manifestUrl: `https://github.com/thisiscortex/cortex-app-${appId}/releases/download/v${appManifest.version}/cortex-app.json`,
        manifestSha256,
        archive: { url: archiveUrl, bytes: archiveBytes.length, sha256: sha(archiveBytes), allowedRedirectHosts: [] },
      }],
    };
    const parsed = registry.validateSignedPackageRegistry({ ...unsigned, signature: { algorithm: 'ed25519', keyId: 'k', value: Buffer.alloc(64).toString('base64url') } });
    return { ...unsigned, signature: { algorithm: 'ed25519', keyId: 'k', value: crypto.sign(null, registry.packageRegistrySigningPayload(parsed), privateKey).toString('base64url') } };
  };
  let signed = sign(sha(manifestBytes));
  let archiveRequests = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(registryUrl)) return new Response(JSON.stringify(signed), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url === archiveUrl) { archiveRequests += 1; return new Response(new Uint8Array(archiveBytes), { status: 200, headers: { 'Content-Length': String(archiveBytes.length) } }); }
    throw new Error(`unexpected fetch ${url}`);
  };
  const archivesDir = path.join(registryCache, 'archives');
  const archiveName = `${appId}-${sha(archiveBytes)}.tar.gz`;
  const leftovers = () => fs.existsSync(archivesDir) ? fs.readdirSync(archivesDir) : [];

  // Failure first: a package whose manifest does not match the signed hash keeps
  // its (verified-by-hash) archive so a retry does not re-download it.
  signed = sign('0'.repeat(64));
  await assert.rejects(registry.resolveRegistryPackage(appId, { fetchImpl }), (e: { code?: string }) => e.code === 'registry_manifest_hash_mismatch');
  assert.deepEqual(leftovers(), [archiveName], 'a failed install keeps its archive for the retry');
  assert.equal(archiveRequests, 1);
  pass('failed install keeps the verified archive (resumable), no lease/marker left behind');

  signed = sign(sha(manifestBytes));
  const first = await registry.resolveRegistryPackage(appId, { fetchImpl });
  assert.equal(archiveRequests, 1, 'the retry reused the kept archive');
  assert.deepEqual(leftovers(), [], 'archive and every marker are gone after a successful install');
  assert(fs.existsSync(path.join(first.packageDir, 'cortex-app.json')), 'extracted package is in place');
  pass('archive removed after success; retry consumed the kept archive without re-downloading');

  const hit = await registry.resolveRegistryPackage(appId, {
    fetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === archiveUrl) throw new Error('the archive must not be downloaded on a cache hit');
      return fetchImpl(input, init);
    },
  });
  assert.equal(hit.packageDir, first.packageDir);
  assert.deepEqual(leftovers(), []);
  pass('cache hit works from the extracted package without the tarball or the network');

  // ---- 2. Lease semantics: kept while in flight, never deleted while locked -
  const dl = path.join(root, 'locked', 'downloads');
  const held = put(path.join(dl, `thing-${hex20('a')}.tar.gz`));
  const holder = await lease.acquireDirLease(dl);
  const other = await lease.acquireDirLease(dl);
  other.discard([held]);
  assert(fs.existsSync(held), 'a finishing install does not delete a file while another install is live in the directory');
  other.release();
  assert(fs.existsSync(held), 'still kept while the first install is live');
  const locked = sweeper.sweepArchives({ minAgeMs: 0, appsRoots: [path.join(root, 'locked-apps')], downloadDirs: [dl], registryRoot: path.join(root, 'none') });
  assert.equal(locked.removedFiles, 0);
  assert(locked.skipped.some((s) => s.reason === 'install in progress'));
  holder.release();
  assert(!fs.existsSync(held), 'the last install out removes what the earlier one marked');
  assert.deepEqual(fs.readdirSync(dl), [], 'no lease, sweep or .done marker remains');
  pass('kept during an in-flight install, never removed while locked, last one out cleans up');

  // A crashed holder (dead pid) must not wedge the directory.
  const crashed = put(path.join(dl, `crash-${hex20('b')}.tar.gz`));
  fs.writeFileSync(path.join(dl, '.lease-999999-00000000-0000-0000-0000-000000000000'), '{}');
  const afterCrash = sweeper.sweepArchives({ appsRoots: [], downloadDirs: [dl], registryRoot: path.join(root, 'none') });
  assert.equal(afterCrash.removedFiles, 1);
  assert(!fs.existsSync(crashed));
  pass('a dead holder pid does not block the sweeper');

  // ---- 3. Sweeper selectivity and safety -----------------------------------
  const apps = path.join(root, 'sweep-data', 'apps');
  const dirA = path.join(apps, 'capforge', 'downloads');
  const dirB = path.join(apps, 'cua-driver', 'downloads');
  const oldA = put(path.join(dirA, `python-runtime-${hex20('1')}.tar.gz`), 1000);
  const oldB = put(path.join(dirA, `asr-model-bin-${hex20('2')}.artifact`), 2000);
  const oldC = put(path.join(dirB, `cua-driver-darwin-arm64-${hex20('3')}.tar.gz`), 3000);
  const recent = put(path.join(dirA, `recent-${hex20('4')}.tar.gz`), 10, 1000);
  const unrelated = [
    put(path.join(dirA, 'notes.txt')),
    put(path.join(dirA, 'model.bin')),
    put(path.join(dirA, 'foo.tar.gz')),
    put(path.join(dirA, `short-${'a'.repeat(19)}.tar.gz`)),
    put(path.join(dirA, `UPPER-${hex20('5')}.tar.gz`)),
  ];
  // symlink escape: a matching name pointing outside the root, a symlinked
  // downloads dir, and a symlinked app dir
  const outside = path.join(root, 'outside');
  const outsideFile = put(path.join(outside, 'precious.bin'), 500);
  const outsideMatching = put(path.join(outside, `victim-${hex20('6')}.tar.gz`), 500);
  fs.symlinkSync(outsideFile, path.join(dirA, `link-${hex20('7')}.tar.gz`));
  fs.symlinkSync(outside, path.join(apps, 'evil-dl-app'));
  fs.mkdirSync(path.join(apps, 'dl-link-app'), { recursive: true });
  fs.symlinkSync(outside, path.join(apps, 'dl-link-app', 'downloads'));
  const sweepOpts = { appsRoots: [apps], downloadDirs: [] as string[], registryRoot: path.join(root, 'none') };

  const dry = sweeper.sweepArchives({ ...sweepOpts, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.removedFiles, 3);
  assert.equal(dry.bytesFreed, 6000);
  assert([oldA, oldB, oldC].every((f) => fs.existsSync(f)), 'dry run deletes nothing');
  pass('dry run reports exactly the matching old files and deletes nothing');

  const real = sweeper.sweepArchives(sweepOpts);
  assert.equal(real.removedFiles, 3);
  assert.equal(real.bytesFreed, 6000);
  assert([oldA, oldB, oldC].every((f) => !fs.existsSync(f)));
  assert(fs.existsSync(recent), 'recent file (possible resume) is kept');
  assert(unrelated.every((f) => fs.existsSync(f)), 'names outside the content-addressed patterns are never touched');
  pass('sweeper removes only matching old files (recent and unrelated names survive)');

  assert(fs.existsSync(outsideFile) && fs.existsSync(outsideMatching), 'nothing outside the managed roots is touched');
  assert(fs.lstatSync(path.join(dirA, `link-${hex20('7')}.tar.gz`)).isSymbolicLink(), 'the symlink itself is left alone');
  pass('symlinks (file, downloads dir, app dir) are never followed or removed');

  const again = sweeper.sweepArchives(sweepOpts);
  assert.equal(again.removedFiles, 0);
  assert.equal(again.bytesFreed, 0);
  pass('sweeper is idempotent');

  // stale staging and registry-cache archives
  const regArchive = put(path.join(registryCache, 'archives', `meetily-${sha(Buffer.from('m'))}.tar.gz`), 4000);
  const regOddName = put(path.join(registryCache, 'archives', `meetily-${hex20('m')}.tar.gz`), 4000);
  const deadStage = path.join(registryCache, 'staging', `meetily-999999-${crypto.randomUUID()}`);
  fs.mkdirSync(deadStage, { recursive: true });
  fs.writeFileSync(path.join(deadStage, 'x'), Buffer.alloc(100));
  const liveStage = path.join(registryCache, 'staging', `meetily-${process.pid}-${crypto.randomUUID()}`);
  fs.mkdirSync(liveStage, { recursive: true });
  const regRun = sweeper.sweepArchives({ appsRoots: [], downloadDirs: [], registryRoot: registryCache });
  assert(!fs.existsSync(regArchive) && !fs.existsSync(deadStage));
  assert(fs.existsSync(regOddName), 'a registry archive must be named <id>-<sha256>.tar.gz');
  assert(fs.existsSync(liveStage), 'a staging dir of a live pid is kept');
  assert.equal(regRun.removedFiles, 2);
  pass('registry archives and dead-owner staging dirs are swept; live staging and odd names kept');

  // ---- 4. An artifact clone survives deleting its source --------------------
  const dlFile = path.join(root, 'clone', 'downloads', `asr-model-bin-${hex20('c')}.artifact`);
  fs.mkdirSync(path.dirname(dlFile), { recursive: true });
  const big = crypto.randomBytes(9 * 1024 * 1024);
  fs.writeFileSync(dlFile, big);
  const installed = path.join(root, 'clone', 'installs', 'model.bin');
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  cloneOrCopyFileExclusive(dlFile, installed);
  assert.equal(sha(fs.readFileSync(installed)), sha(big));
  assert.equal(fs.statSync(installed).nlink, 1, 'a clone is not a hard link');
  fs.chmodSync(installed, 0o600);
  const cloneLease = await lease.acquireDirLease(path.dirname(dlFile));
  cloneLease.discard([dlFile]);
  cloneLease.release();
  assert(!fs.existsSync(dlFile));
  assert.equal(sha(fs.readFileSync(installed)), sha(big), 'the installed file is intact after its source is deleted');
  pass('artifact clone is independent: deleting the download leaves a byte-identical install');

  // ---- 5. Real concurrent processes ----------------------------------------
  const shared = path.join(root, 'proc', 'sweep-apps', 'shared', 'downloads');
  fs.mkdirSync(shared, { recursive: true });
  const payload = crypto.randomBytes(200_000);
  const payloadFile = path.join(root, 'proc', 'payload.bin');
  fs.writeFileSync(payloadFile, payload);
  const name = `shared-${hex20('p')}.tar.gz`;
  // 8 installers staggered over the life of a hostile sweeper that is allowed
  // to delete anything matching (minAge 0): any unprotected window shows up as a
  // failed read by name.
  const sweepers = [run('sweep', path.join(root, 'proc', 'sweep-apps'), '150'), run('sweep', path.join(root, 'proc', 'sweep-apps'), '150')];
  const installers: Array<Promise<{ ok: boolean; failure?: string | null }>> = [];
  for (let i = 0; i < 8; i += 1) {
    installers.push(new Promise((resolve) => setTimeout(resolve, i * 60)).then(() => run('install', shared, name, payloadFile, '400')));
  }
  const results = await Promise.all(installers);
  const sweeps = await Promise.all(sweepers);
  assert(results.every((r) => r.ok), `an installer lost its archive: ${JSON.stringify(results.filter((r) => !r.ok))}`);
  assert(sweeps.some((s) => (s.removedFiles ?? 0) >= 0));
  // After everything settles the directory holds no archive and no marker.
  const final = sweeper.sweepArchives({ minAgeMs: 0, appsRoots: [path.join(root, 'proc', 'sweep-apps')], downloadDirs: [], registryRoot: path.join(root, 'none') });
  assert(!fs.existsSync(path.join(shared, name)), `archive left behind (final sweep removed ${final.removedFiles})`);
  assert.deepEqual(fs.readdirSync(shared).filter((n) => n.startsWith('.lease-') || n.startsWith('.sweep-')), [], 'no lease or sweep markers leak');
  pass('8 concurrent installer processes + 2 hostile sweeper processes: no archive pulled from under an extraction');

  const many = path.join(root, 'proc2', 'apps', 'many', 'downloads');
  const names = Array.from({ length: 40 }, (_, i) => put(path.join(many, `item${i}-${hex20(`m${i}`)}.tar.gz`), 100));
  const twin = await Promise.all([
    run('sweep', path.join(root, 'proc2', 'apps'), '3'),
    run('sweep', path.join(root, 'proc2', 'apps'), '3'),
    run('sweep', path.join(root, 'proc2', 'apps'), '3'),
  ]);
  // >= rather than ==: under Bun on macOS a racing unlinkSync can report success
  // in two processes for one file (Node reports ENOENT to the loser; measured),
  // which only inflates the counter. What matters is that nothing is left.
  assert(twin.reduce((sum, r) => sum + (r.removedFiles ?? 0), 0) >= names.length);
  assert(names.every((f) => !fs.existsSync(f)));
  pass('3 concurrent sweeper processes clear the directory without errors');

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n${checks.length} checks passed`);
}

main().catch((error) => { console.error(error); console.error(`kept ${root}`); process.exit(1); });

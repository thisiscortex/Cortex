// Verifier for a mini app's Cortex App Store submission
// (lib/builder/miniapps/store/*): the source a sync writes, the package a release
// builds, the preflight that installs it the way the store does, the submission
// and the routes that only the studio's click may drive. Hermetic: GitHub, the
// signed registry and thisiscortex are fetch stubs; the built app is a real,
// ad-hoc signed bundle made from a system binary. macOS only.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin') {
  console.log('verify:builder-miniapp-store skipped (macOS only)');
  process.exit(0);
}

const temp = (name: string) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `cortex-miniapp-store-${name}-`)));
const stateDir = temp('state');
const stubDir = temp('stub');
const dataDir = temp('data');
const project = temp('project');
const workspace = temp('workspace');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = dataDir;
process.env.CORTEX_INSTALLED_APPS_DIR = path.join(stateDir, 'installed-apps');
process.env.CORTEX_APP_SUBMISSIONS_URL = 'https://hosted.test/api/app-submissions';
process.env.APP_STORE_PACKAGE_REGISTRY_URL = 'https://registry.test/appstore-registry.json';
process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON = JSON.stringify({ 'test-key': publicKey.export({ type: 'spki', format: 'pem' }) });
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ installedProducts: { 'cortex-builder': true } }));
fs.writeFileSync(path.join(stubDir, 'bun'), '#!/bin/sh\nmkdir -p node_modules && echo \'{"lockfileVersion":1}\' > bun.lock\n', { mode: 0o755 });
process.env.PATH = `${stubDir}:${process.env.PATH}`;

const REPO = 'octocat/tally';
const TAG = 'v1.0.0';
const VERSION = '1.0.0';

async function main() {
  const { miniAppKitIdentity } = await import('../lib/builder/miniapps/kit');
  const { storeSourceFiles, STORE_SOURCE_DIR } = await import('../lib/builder/miniapps/store/layout');
  const { buildStorePackage } = await import('../lib/builder/miniapps/store/package');
  const { runStorePreflight } = await import('../lib/builder/miniapps/store/preflight');
  const { miniAppStoreState, submitMiniAppStore } = await import('../lib/builder/miniapps/store/submission');
  const { miniAppContext } = await import('../lib/builder/miniapps/sync');
  const { prepareMiniAppSource } = await import('../lib/builder/miniapps/source');
  const { parseCortexAppManifestBytes } = await import('../lib/appstore/manifest');
  const { packageRegistrySigningPayload, validateSignedPackageRegistry } = await import('../lib/appstore/registry');
  const { builderState, targetRecord } = await import('../lib/builder/store');
  const route = await import('../app/api/builder/miniapps/store/route');

  // ── A mini app whose name has accents and characters an installer cannot take ──
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>Café "menu"</title><p>1</p>');
  builderState();
  fs.writeFileSync(path.join(stateDir, 'miniapps.json'), JSON.stringify({ version: 1, apps: [{ id: 'dem-aaaaaa', name: 'Dem', template: 'blank', idea: 'x', path: project, createdAt: new Date().toISOString() }] }));
  const key = 'gen:dem-aaaaaa';
  const context = miniAppContext(key);
  const identity = miniAppKitIdentity(context.kit);
  const slug = context.slug;
  const id = `mini-${slug}`;

  // ── Sync writes the App Store source into the app's folder ──
  const source = await prepareMiniAppSource(project, context.kit);
  for (const [file, content] of Object.entries(storeSourceFiles(identity))) {
    assert.equal(fs.readFileSync(path.join(project, file), 'utf8'), content, file);
  }
  const manifest = parseCortexAppManifestBytes(fs.readFileSync(path.join(project, STORE_SOURCE_DIR, 'cortex-app.json')));
  assert.equal(manifest.id, id);

  // ── A release packages the built app ──
  const bundle = path.join(workspace, 'dist-electron', process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${identity.productName.normalize('NFD')}.app`);
  const executable = path.basename(bundle, '.app');
  fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(bundle, 'Contents', 'Resources'));
  fs.copyFileSync('/usr/bin/true', path.join(bundle, 'Contents', 'MacOS', executable));
  fs.writeFileSync(path.join(bundle, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>app.cortex.miniapp.${slug}</string><key>CFBundleExecutable</key><string>${executable}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
  const packed = temp('asar');
  fs.mkdirSync(path.join(packed, 'dist'));
  fs.writeFileSync(path.join(packed, 'dist', 'index.html'), '<p>1</p>');
  const asar = await import('@electron/asar');
  await asar.createPackage(packed, path.join(bundle, 'Contents', 'Resources', 'app.asar'));
  fs.symlinkSync('app.asar', path.join(bundle, 'Contents', 'Resources', 'current.asar'));
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', bundle], { stdio: 'ignore' });
  fs.copyFileSync(path.join(project, 'cortex-icon.png'), path.join(workspace, 'cortex-icon.png'));
  const built = await buildStorePackage({ workspace, slug, productName: identity.productName, repo: REPO, tag: TAG, version: VERSION, commit: source.commit, arches: [process.arch as 'arm64' | 'x64'] });
  assert.equal(built.release.signing, 'adhoc');
  assert.deepEqual(built.artifacts.map((artifact) => artifact.key).sort(), [`storeApp-${process.arch}`, 'storeIcon', 'storeManifest', 'storePackage', 'storeRelease']);

  // ── Stubs: the release's assets, the signed registry and thisiscortex ──
  const assets = new Map(built.artifacts.map((artifact) => [`https://github.com/${REPO}/releases/download/${TAG}/${artifact.uploadName}`, artifact.path]));
  let listed: { id: string; repository: string }[] = [];
  const registry = () => {
    const packages = listed.map((entry) => ({ ...entry, version: '1.0.0', manifestUrl: `${entry.repository}/releases/download/v1/m.json`, manifestSha256: 'a'.repeat(64), archive: { url: `${entry.repository}/releases/download/v1/a.tar.gz`, bytes: 1, sha256: 'b'.repeat(64), allowedRedirectHosts: ['objects.githubusercontent.com'] } }));
    const unsigned = validateSignedPackageRegistry({ schemaVersion: 1, generatedAt: new Date().toISOString(), packages, signature: { algorithm: 'ed25519', keyId: 'test-key', value: Buffer.alloc(64).toString('base64url') } });
    return { ...unsigned, signature: { ...unsigned.signature, value: crypto.sign(null, packageRegistrySigningPayload(unsigned), privateKey).toString('base64url') } };
  };
  const sent: any[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === process.env.APP_STORE_PACKAGE_REGISTRY_URL) return Response.json(registry());
    if (url.startsWith(process.env.CORTEX_APP_SUBMISSIONS_URL!)) {
      if (init?.method !== 'POST') return Response.json({ ok: true, status: 'pending', notes: '' });
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true, id: 'sub_20261204_abcd1234' });
    }
    const file = assets.get(url);
    if (!file) return new Response('missing', { status: 404 });
    const bytes = fs.readFileSync(file);
    return new Response(new Uint8Array(bytes), { headers: { 'content-length': String(bytes.length) } });
  }) as typeof fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith('http://127.0.0.1') ? realFetch(input, init) : fetchImpl(input, init)) as typeof fetch;
  const preflight = () => runStorePreflight(key, { fetchImpl, launch: false });
  const listing = { tagline: 'Counts down', shortDescription: 'A countdown.', category: 'Productivity', description: 'Counts down to the dates you care about.', free: true, priceUsd: null, contactEmail: 'dev@example.com' };
  const failedNames = (result: Awaited<ReturnType<typeof preflight>>) => result.checks.filter((check) => !check.ok && !check.advisory).map((check) => check.name);

  // ── Preflight and submission need a published release ──
  assert.deepEqual(failedNames(await preflight()), ['Published release']);
  await assert.rejects(submitMiniAppStore(key, listing), /Store preflight/);
  targetRecord(context.targetId).lastPublished = { repo: REPO, tag: TAG } as never;

  const passed = await preflight();
  assert.deepEqual(failedNames(passed), [], JSON.stringify(passed.checks));
  assert.equal(passed.ok, true);
  assert.ok(passed.checks.some((check) => check.name === 'Publisher' && check.advisory && !check.ok), 'ad-hoc is allowed and said');
  assert.equal((await miniAppStoreState(key)).preflight?.ok, true);

  await assert.rejects(submitMiniAppStore(key, { ...listing, shortDescription: 'x'.repeat(49) }), /too long/);
  assert.equal(sent.length, 0);
  const submission = await submitMiniAppStore(key, listing);
  assert.equal(submission.status, 'pending');
  assert.equal(sent[0].store.appId, id);
  assert.equal(sent[0].store.signing, 'adhoc');
  assert.equal(sent[0].store.packageSha256, built.release.archive.sha256);
  assert.equal(sent[0].appName, identity.productName);
  assert.match(sent[0].macDownloadUrl, new RegExp(`/releases/download/${TAG}/.*\\.dmg$`), 'the link is pinned to the verified version');

  // ── What must fail ──
  listed = [{ id, repository: 'https://github.com/someone/else' }];
  assert.deepEqual(failedNames(await preflight()), ['App id is available']);
  assert.equal((await miniAppStoreState(key)).preflight?.ok, false);
  await assert.rejects(submitMiniAppStore(key, listing), /Store preflight/);
  assert.equal((await miniAppStoreState(key)).preflight?.checks.at(-1)?.fix, 'code', 'a taken id is the app\u2019s to change');
  listed = [];
  const signedRegistry = process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON;
  delete process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON;
  assert.equal((await preflight()).checks.at(-1)?.fix, undefined, 'an unread registry is nobody\u2019s to fix');
  process.env.APP_STORE_REGISTRY_TRUSTED_KEYS_JSON = signedRegistry;

  const releaseUrl = [...assets.keys()].find((url) => url.endsWith('.release.json'))!;
  const releaseFile = assets.get(releaseUrl)!;
  assets.delete(releaseUrl);
  assert.deepEqual(failedNames(await preflight()), ['App Store package is public']);
  assets.set(releaseUrl, releaseFile);

  const appUrl = [...assets.keys()].find((url) => url.endsWith('.app.tar.gz'))!;
  const appFile = assets.get(appUrl)!;
  const tampered = path.join(stateDir, 'tampered.tar.gz');
  const bytes = fs.readFileSync(appFile);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(tampered, bytes);
  assets.set(appUrl, tampered);
  assert.deepEqual(failedNames(await preflight()), ['Installs and starts']);
  assets.set(appUrl, appFile);

  // The released commit must carry Builder's own source.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
  fs.appendFileSync(path.join(project, STORE_SOURCE_DIR, 'cortex', 'adapter.mjs'), '// edited\n');
  git('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qam', 'edit');
  const releaseText = fs.readFileSync(releaseFile, 'utf8');
  fs.writeFileSync(releaseFile, releaseText.replace(source.commit, git('rev-parse', 'HEAD')));
  const edited = await preflight();
  assert.deepEqual(failedNames(edited), ['App source has the App Store structure']);
  assert.equal(edited.checks[0].fix, 'options', 'a new sync and release repairs the source');
  fs.writeFileSync(releaseFile, releaseText);

  // ── Only the studio's click may run the app or send anything ──
  const call = async (headers: Record<string, string>, body: unknown) => {
    const response = await route.POST(new Request('http://127.0.0.1:3000/api/builder/miniapps/store', { method: 'POST', headers: { host: '127.0.0.1:3000', ...headers }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const refused = await call({}, { action: 'submit', key, listing });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /mini app studio/);
  assert.equal(sent.length, 1);
  const clicked = { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin' };
  assert.match((await call(clicked, { action: 'submit', key, listing: { ...listing, macDownloadUrl: 'https://x' } })).body.error, /Unexpected request field/);

  console.log('verify:builder-miniapp-store ok');
}

const realFetch = globalThis.fetch;

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  for (const dir of [stateDir, stubDir, dataDir, project, workspace]) fs.rmSync(dir, { recursive: true, force: true });
});

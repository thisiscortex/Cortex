import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
// @ts-expect-error Bun provides this test-only module at runtime.
import { mock } from 'bun:test';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'callbot-updates-'));
process.env.CORTEX_PROJECT_DIR = scratch;
const appPath = path.join(scratch, process.platform === 'win32' ? 'CallBot/CallBot.exe' : 'CallBot.app');
const packageFile = process.platform === 'win32'
  ? path.join(path.dirname(appPath), 'resources/app/package.json')
  : path.join(appPath, 'Contents/Resources/app/package.json');
let installed = true;
const configExports = await import('../lib/callbot-config');
mock.module('../lib/callbot-config', () => ({
  ...configExports,
  installedCallbotApp: () => installed ? { path: appPath, name: 'CallBot', ownBuild: false } : null,
  selectedCallbotApp: () => ({ path: appPath, name: 'CallBot', ownBuild: false }),
}));
let ownBuild = false;
const channelExports = await import('../lib/builder/product-channel');
mock.module('../lib/builder/product-channel', () => ({
  ...channelExports,
  ownBuildOptIn: () => ownBuild,
  builderPublishChannel: () => null,
}));
const { checkCallbotUpdate, callbotUpdateChannel, callbotVersionIsNewer, readCallbotVersion, pickCallbotUpdateRelease, validateCallbotUpdateManifest } = await import('../lib/callbot-updates');
const originalFetch = globalThis.fetch;
try {
  fs.mkdirSync(path.dirname(packageFile), { recursive: true });
  if (process.platform === 'win32') fs.writeFileSync(appPath, 'fixture');
  fs.writeFileSync(packageFile, JSON.stringify({ version: '1.3.15' }));
  fs.writeFileSync(path.join(scratch, '.env'), 'SECRET=preserve\n');
  assert.equal(readCallbotVersion(appPath), '1.3.15');
  assert.equal(callbotVersionIsNewer('1.3.18', '1.3.15'), true);
  assert.equal(callbotVersionIsNewer('1.3.9', '1.3.18'), false);
  assert.equal(callbotVersionIsNewer('1.3.18', '1.3.18'), false);
  assert.equal(callbotVersionIsNewer('1.3.18-beta', '1.3.15'), false);
  const channel = callbotUpdateChannel();
  const release = (tag: string, assets = [channel.artifact, channel.manifest]) => ({ tag_name: tag, assets: assets.map(name => ({ name })), draft: false, prerelease: false });
  const releases = [release('callbot-v1.3.15'), release('callbot-v1.3.19', ['other-platform.zip']), release('callbot-v1.3.18'), { ...release('callbot-v9.0.0'), prerelease: true }];
  assert.equal(pickCallbotUpdateRelease(releases, channel), 'callbot-v1.3.18');
  const windows = { ...channel, target: 'win32-x64', artifact: 'CallBot-Setup.exe', manifest: 'callbot-release-windows-x64.json' };
  assert.equal(pickCallbotUpdateRelease([release('callbot-v1.3.19', ['CallBot-arm64.zip', 'callbot-release.json']), release('callbot-v1.3.18', [windows.artifact, windows.manifest])], windows), 'callbot-v1.3.18');
  const manifest = { schemaVersion: 1, productId: 'callbot', target: channel.target, distributionRepo: channel.repo, releaseTag: 'callbot-v1.3.18', qualification: channel.qualification, sourceCommit: 'a'.repeat(40), app: { artifact: channel.artifact, bytes: 2048, sha256: 'b'.repeat(64), bundleName: channel.appName, bundleId: channel.bundleId } };
  validateCallbotUpdateManifest(manifest, channel, 'callbot-v1.3.18');
  for (const change of [{ target: channel.target === 'win32-x64' ? 'darwin-arm64' : 'win32-x64' }, { distributionRepo: 'foreign/repo' }, { qualification: 'development' }, { releaseTag: 'callbot-v1.3.17' }, { app: { ...manifest.app, sha256: 'bad' } }]) {
    assert.throws(() => validateCallbotUpdateManifest({ ...manifest, ...change }, channel, 'callbot-v1.3.18'));
  }
  let calls = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    calls++;
    return Response.json(String(url).includes('api.github.com') ? releases : manifest);
  }) as typeof fetch;
  assert.equal((await checkCallbotUpdate()).availableVersion, null);
  assert.equal(calls, 0, 'unforced reads never reach the network');
  const update = await checkCallbotUpdate(true);
  assert.equal(update.updateAvailable, true);
  assert.equal(update.availableVersion, '1.3.18');
  assert.equal(calls, 2);
  assert.equal((await checkCallbotUpdate()).fromCache, true);
  assert.equal(calls, 2);
  fs.writeFileSync(packageFile, JSON.stringify({ version: '1.3.18' }));
  assert.equal((await checkCallbotUpdate()).updateAvailable, false, 'readback clears the Update button');
  installed = false;
  assert.equal((await checkCallbotUpdate()).updateAvailable, false);
  installed = true;
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  await assert.rejects(() => checkCallbotUpdate(true), /offline/);
  assert.equal((await checkCallbotUpdate()).availableVersion, '1.3.18', 'failed checks retain cached evidence');
  ownBuild = true;
  await assert.rejects(() => checkCallbotUpdate(true), /selected CallBot Builder release is unavailable/);
  ownBuild = false;
  assert.equal(fs.readFileSync(path.join(scratch, '.env'), 'utf8'), 'SECRET=preserve\n');

  globalThis.fetch = (async (url: string | URL | Request) => Response.json(String(url).includes('api.github.com') ? releases : manifest)) as typeof fetch;
  const manager = await import('../lib/callbot-installer');
  const current = await manager.startCallbotInstall('update');
  assert.equal(current.state, 'success', 'already-current updates settle successfully for UI polling');
  assert.equal(manager.getCallbotOpStatus().op, 'update');
  assert.equal(manager.getCallbotOpStatus().state, 'success');
  assert.equal(manager.getCallbotOpStatus().phase, 'Updated');

  const { GET } = await import('../app/api/appstore/apps/[id]/update/route');
  const params = { params: Promise.resolve({ id: 'callbot' }) };
  const response = await GET(new Request('http://localhost/api/appstore/apps/callbot/update'), params);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).installedVersion, '1.3.18');
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  const unavailable = await GET(new Request('http://localhost/api/appstore/apps/callbot/update?check=1'), params);
  assert.equal(unavailable.status, 503);

  // The update POST must dispatch before the signed registry fallback and retain
  // the subscription gate, without launching any actual installer in this test.
  let dispatched: string | undefined;
  mock.module('../lib/callbot-installer', () => ({
    getCallbotOpStatus: () => ({ op: 'update', state: 'running' }),
    startCallbotInstall: async (op: string) => { dispatched = op; return { ok: true, state: 'running' }; },
    startCallbotUninstall: () => { throw new Error('update must never uninstall'); },
  }));
  let allowed = true;
  mock.module('../lib/appstore-subscription', () => ({
    requireActiveAppStoreSubscription: async () => { if (!allowed) throw new Error('Subscription required'); },
  }));
  const { POST } = await import('../app/api/appstore/install/route');
  const request = () => new Request('http://localhost/api/appstore/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 'callbot', action: 'update' }) });
  const started = await POST(request());
  assert.equal(started.status, 200);
  assert.equal(dispatched, 'update');
  dispatched = undefined;
  allowed = false;
  assert.equal((await POST(request())).status, 402);
  assert.equal(dispatched, undefined);

  // Execute the actual macOS swap/rollback block against disposable folders.
  // The injected failure occurs after the app moved but before driver replacement.
  const installer = fs.readFileSync('callbot-install.sh', 'utf8');
  let block = installer.slice(installer.indexOf('# Everything that needs root'), installer.indexOf('step "CallBot installation complete"'));
  block = block.replace(/^\/usr\/bin\/osascript .*$/m, 'true');
  const scenarios = [
    { name: 'success', failure: false, sameDriver: false, cancel: false },
    { name: 'rollback', failure: true, sameDriver: false, cancel: false },
    { name: 'same-driver', failure: false, sameDriver: true, cancel: false },
    { name: 'cancelled', failure: false, sameDriver: false, cancel: true },
  ];
  for (const { name, failure, sameDriver, cancel } of process.platform === 'win32' ? [] : scenarios) {
    const root = path.join(scratch, name);
    fs.mkdirSync(root);
    for (const [dir, value] of [['installed', 'old-app'], ['driver', 'old-driver'], ['source', 'new-app'], ['source-driver', sameDriver ? 'old-driver' : 'new-driver']] as const) {
      fs.mkdirSync(path.join(root, dir)); fs.writeFileSync(path.join(root, dir, 'proof'), value);
    }
    // Stand-ins for the root-only commands, loaded ahead of the privileged block.
    fs.writeFileSync(path.join(root, 'root-stubs.sh'), [
      'chown() { :; }',
      `killall() { echo restart >> '${root}/audio.log'; echo restarted > '${root}/audio.pid'; }`,
      `mv() { if [[ '${failure}' == true && "$1" == "$DRIVER_STAGE" ]]; then return 1; fi; command mv "$@"; }`,
    ].join('\n'));
    const preamble = [
      'set -e',
      `APP_PATH='${root}/installed'; DRIVER_DEST='${root}/driver'; SOURCE_APP='${root}/source'; DRIVER_SOURCE='${root}/source-driver'`,
      `APP_NAME=CallBotFixture; LOG_FILE='${root}/install.log'; WORK='${root}/work'; mkdir -p "$WORK"`,
      'step() { echo "$*"; }; ok() { echo "$*"; }; die() { echo "$*" >&2; exit 1; }',
      'sleep() { :; }',
      'system_profiler() { echo "WA Bot Mic 2ch:"; }',
      `pgrep() { cat '${root}/audio.pid' 2>/dev/null || echo original; }`,
      `pkill() { if [[ "$*" == *AudioService* ]]; then echo refresh >> '${root}/audio.log'; fi; }`,
      '',
    ].join('\n');
    const elevate = cancel
      ? 'run_as_admin() { echo "execution error: User canceled. (-128)" >&2; return 1; }'
      : `run_as_admin() { /bin/bash -c "source '${root}/root-stubs.sh'; $1"; }`;
    const script = block.replace('DRIVER_CURRENT=false\nif driver_is_current', `${elevate}\nDRIVER_CURRENT=false\nif driver_is_current`);
    assert.notEqual(script, block, 'the administrator prompt must be replaced before the block runs');
    const result = spawnSync('/bin/bash', ['-c', preamble + script], { encoding: 'utf8' });
    assert.equal(result.status, cancel ? 87 : failure ? 1 : 0, result.stderr);
    const unchanged = failure || cancel;
    assert.equal(fs.readFileSync(path.join(root, 'installed/proof'), 'utf8'), unchanged ? 'old-app' : 'new-app');
    assert.equal(fs.readFileSync(path.join(root, 'driver/proof'), 'utf8'), unchanged || sameDriver ? 'old-driver' : 'new-driver');
    // Only a driver that was actually swapped may interrupt the Mac's audio.
    const audioLog = path.join(root, 'audio.log');
    assert.equal(fs.existsSync(audioLog) ? fs.readFileSync(audioLog, 'utf8') : '', unchanged || sameDriver ? '' : 'restart\nrefresh\n');
    assert.equal(fs.readdirSync(root).some(entry => entry.includes('cortex-')), false);
  }
  console.log('CallBot update checks, platform selection, cache, readback and lifecycle routes verified.');
  console.log(process.platform === 'win32'
    ? 'macOS shell rollback skipped on Windows; a physical NSIS upgrade requires separate runtime proof.'
    : 'macOS app/driver swap and rollback verified against disposable folders.');
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(scratch, { recursive: true, force: true });
}

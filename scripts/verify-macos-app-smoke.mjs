// Starts only its own isolated app process, then reaps that process group.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const [appPath, arch] = process.argv.slice(2).filter((arg) => arg !== '--');
assert.ok(appPath && ['arm64', 'x64'].includes(arch), 'Usage: verify-macos-app-smoke.mjs <App.app> arm64|x64');
const app = path.resolve(appPath);
const executable = path.join(app, 'Contents', 'MacOS', fs.readdirSync(path.join(app, 'Contents', 'MacOS'))[0]);
const appStoreNodeRoot = path.join(app, 'Contents', 'Resources', 'appstore-node');
const appStoreNodeManifest = JSON.parse(fs.readFileSync(path.join(appStoreNodeRoot, 'cortex-appstore-node.json'), 'utf8'));
assert.equal(appStoreNodeManifest.version, '24.22.2', 'Packaged App Store Node version mismatch');
assert.equal(appStoreNodeManifest.target, `darwin-${arch}`, 'Packaged App Store Node target mismatch');
const appStoreNode = path.join(appStoreNodeRoot, ...appStoreNodeManifest.files.node.split('/'));
const appStoreNpm = path.join(appStoreNodeRoot, ...appStoreNodeManifest.files.npmCli.split('/'));
// The first managed Node/npm launch under Rosetta can exceed ten seconds on a
// busy machine; this checks that the bundled runtime executes, not its latency.
const appStoreRuntimeTimeout = arch === 'x64' ? 180_000 : 10_000;
const nodeVersion = spawnSync(appStoreNode, ['--version'], { encoding: 'utf8', timeout: appStoreRuntimeTimeout });
assert.equal(nodeVersion.status, 0, nodeVersion.stderr);
assert.equal(nodeVersion.stdout.trim(), 'v24.22.2');
const npmVersion = spawnSync(appStoreNode, [appStoreNpm, '--version'], { encoding: 'utf8', timeout: appStoreRuntimeTimeout });
assert.equal(npmVersion.status, 0, npmVersion.stderr);
assert.match(npmVersion.stdout.trim(), /^11\./, 'Packaged App Store npm version mismatch');
const appStoreBunManifest = JSON.parse(fs.readFileSync(path.join(appStoreNodeRoot, 'cortex-appstore-bun.json'), 'utf8'));
assert.equal(appStoreBunManifest.target, `darwin-${arch}`, 'Packaged App Store bun target mismatch');
const bunVersion = spawnSync(path.join(appStoreNodeRoot, ...appStoreBunManifest.file.split('/')), ['--version'], { encoding: 'utf8', timeout: appStoreRuntimeTimeout });
assert.equal(bunVersion.status, 0, bunVersion.stderr);
assert.equal(bunVersion.stdout.trim(), appStoreBunManifest.version, 'Packaged App Store bun version mismatch');
const systemEnv = Object.fromEntries(['PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SHELL', 'TERM', '__CF_USER_TEXT_ENCODING']
  .filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
const native = spawnSync(executable, [path.resolve('scripts/verify-packaged-native-smoke.mjs'), app, arch], {
  env: { ...systemEnv, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 30_000,
});
assert.equal(native.status, 0, native.stdout + native.stderr);
console.log(native.stdout.trim());
console.log(`Packaged ${arch}: App Store Node ${nodeVersion.stdout.trim()} + npm ${npmVersion.stdout.trim()} PASS`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-macos-smoke-'));
fs.chmodSync(root, 0o700);
fs.writeFileSync(path.join(root, '.cortex-release-smoke.json'), JSON.stringify({ pid: process.pid }), { mode: 0o600 });
const server = net.createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const log = fs.openSync(path.join(root, 'app.log'), 'w');
const env = { ...systemEnv, PORT: String(port), CORTEX_PROJECT_DIR: path.join(root, 'state'), CORTEX_DATA_DIR: path.join(root, 'state'), CORTEX_MACOS_RELEASE_SMOKE_DIR: root, HOME: root, ELECTRON_RUN_AS_NODE: undefined };
fs.mkdirSync(env.CORTEX_PROJECT_DIR);
const child = spawn(executable, [], { env, detached: true, stdio: ['ignore', log, log] });
let spawnError;
child.on('error', (error) => { spawnError = error; });
let about;
try {
  // For its first half-minute under Rosetta on a busy machine, the x64 server
  // answered /api/about in 9-25s and the workspace page in over 15s; a short
  // per-request abort never let one complete. This checks launch, not latency.
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    assert.equal(child.exitCode, null, 'App exited before its server was ready');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/about`, { signal: AbortSignal.timeout(30_000) });
      if (response.ok) { about = await response.json(); break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.equal(about?.runtime?.arch, arch, 'Packaged /api/about did not report target architecture');
  // Electron 45 under Rosetta can finish /api/about before the first workspace
  // render; keep this launch-only check within the same three-minute budget.
  const page = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(180_000) });
  assert.equal(page.status, 200, 'Packaged workspace page did not render');
  assert.match(await page.text(), /<html/);
  console.log(`Packaged ${arch}: launch + /api/about PASS`);
} catch (error) {
  console.error(fs.readFileSync(path.join(root, 'app.log'), 'utf8').slice(-12_000));
  throw error;
} finally {
  if (child.pid) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  }
  fs.closeSync(log);
  fs.rmSync(root, { recursive: true, force: true });
}

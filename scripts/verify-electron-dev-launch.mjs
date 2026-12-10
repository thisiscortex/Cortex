import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { removeVerifierTempDir } from './lib/verification-platform.mjs';

const root = process.cwd();
const fastRenderer = process.argv.includes('--fast');
if (process.argv.slice(2).some((argument) => argument !== '--fast')) throw new Error('Usage: verify-electron-dev-launch.mjs [--fast]');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex electron dev '));
const stateRoot = path.join(temporary, 'shared-project-state');
fs.mkdirSync(stateRoot);
// This is intentionally a shared/project-owned parent, not a Cortex-private
// directory. The monitor snapshot created during actual Electron startup must
// be private without changing this parent's security metadata.
if (process.platform !== 'win32') fs.chmodSync(stateRoot, 0o755);
const stateRootSecurityBefore = captureStateRootSecurityMetadata(stateRoot);
const reportFile = path.join(temporary, 'electron-dev-smoke.json');
const monitorSnapshotFile = path.join(stateRoot, 'ai-trader-monitor-snapshot.json');
const port = await availablePort();
let output = '';
const child = spawn(process.execPath, [path.join(root, 'scripts', fastRenderer ? 'electron-fast-dev.js' : 'electron-dev.js')], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    CORTEX_PROJECT_DIR: stateRoot,
    CORTEX_DATA_DIR: path.join(temporary, 'data'),
    CORTEX_INTERNAL_BROWSER_DIR: path.join(temporary, 'browser'),
    CORTEX_CHAT_HUD: '0',
    CORTEX_ELECTRON_DEV_SMOKE_FILE: reportFile,
    NEXT_TELEMETRY_DISABLED: '1',
    // Reproduce a development launch started from a packaged Turbopack host.
    // The launcher must scrub both selectors before Next sees them.
    TURBOPACK: '1',
    IS_TURBOPACK_TEST: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
child.stdout.on('data', (chunk) => { output = appendBounded(output, chunk); });
child.stderr.on('data', (chunk) => { output = appendBounded(output, chunk); });

try {
  const subscriberStatus = await waitForHttpStatus(`http://127.0.0.1:${port}/api/subscriber`, child, 120_000);
  assert.equal(subscriberStatus, 200, `Turbopack development subscriber route returned ${subscriberStatus}: ${output}`);
  const report = await waitForReport(child, reportFile, 120_000);
  const exit = await waitForExit(child, 30_000);
  assert.equal(report.ok, true, `Electron development window did not load the coordinated renderer: ${JSON.stringify(report)}`);
  assert.equal(report.appUrl, `http://localhost:${port}`);
  assert.equal(new URL(report.loadedUrl).origin, new URL(report.appUrl).origin);
  assert.equal(exit.code, 0, `electron:dev exited ${exit.code}: ${output}`);
  assert.match(output, /Next\.js ready/);
  if (fastRenderer) assert.match(output, /prebuilt production renderer \(no HMR\)/);
  else assert.match(output, /Next\.js [^\n]*\(Turbopack\)/, 'electron:dev did not start Next with Turbopack');
  assert.doesNotMatch(output, /subscriber\/index\.js[^\n]*Module not found|Module not found[^\n]*subscriber\/index\.js/i);
  assert.doesNotMatch(output, /spawn EINVAL/i);
  assert.ok(fs.existsSync(monitorSnapshotFile), 'Electron startup did not create the AI Trader monitor snapshot in the shared project state root.');
  assert.deepEqual(
    captureStateRootSecurityMetadata(stateRoot),
    stateRootSecurityBefore,
    'Electron startup changed security metadata on the shared CORTEX_PROJECT_DIR parent.',
  );
  console.log(`Electron ${fastRenderer ? 'fast ' : ''}development launch passed on ${report.platform} with Electron ${report.electron}.`);
} finally {
  if (child.exitCode === null && child.pid) stopTree(child.pid);
  await removeVerifierTempDir(temporary);
}

async function waitForHttpStatus(url, processHandle, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (processHandle.exitCode !== null) throw new Error(`electron:dev exited before ${url} was ready: ${output}`);
    try {
      const response = await fetch(url, { cache: 'no-store' });
      return response.status;
    } catch { /* Next is still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`electron:dev did not serve ${url} within ${timeoutMs}ms: ${output}`);
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitForReport(processHandle, file, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    if (processHandle.exitCode !== null) throw new Error(`electron:dev exited before reporting readiness: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`electron:dev did not report a loaded window within ${timeoutMs}ms: ${output}`);
}

function waitForExit(processHandle, timeoutMs) {
  if (processHandle.exitCode !== null) return Promise.resolve({ code: processHandle.exitCode, signal: processHandle.signalCode });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`electron:dev did not exit within ${timeoutMs}ms: ${output}`)), timeoutMs);
    processHandle.once('error', (error) => { clearTimeout(timer); reject(error); });
    processHandle.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
}

function stopTree(pid) {
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
  } else {
    try { process.kill(-pid, 'SIGTERM'); } catch { /* already gone */ }
  }
}

function appendBounded(current, chunk) {
  return `${current}${String(chunk)}`.slice(-256_000);
}

function captureStateRootSecurityMetadata(directory) {
  if (process.platform === 'win32') {
    const result = spawnSync('icacls.exe', [directory], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    if (result.error || result.status !== 0) {
      throw new Error(`Could not inspect shared project state ACL: ${result.error?.message || result.stderr || result.stdout || `exit ${result.status}`}`);
    }
    return { acl: String(result.stdout || '').replace(/\r\n/g, '\n').trim() };
  }

  const stat = fs.statSync(directory);
  return {
    mode: stat.mode & 0o777,
    uid: stat.uid,
    gid: stat.gid,
  };
}

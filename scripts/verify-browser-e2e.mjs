import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
/*
 * A throwaway OpenBot state root for the server these checks drive.
 *
 * Without it the onboarding check would read and write the developer's own
 * install — changing which OpenBot their machine is set to, as a side effect
 * of running the tests. The owned settings flag and compose file are both
 * staged because runtime installed-state requires both.
 */
const openbotStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-openbot-e2e-'));
fs.writeFileSync(path.join(openbotStateDir, 'docker-compose.yml'), '# e2e fixture\n');
fs.writeFileSync(path.join(openbotStateDir, 'settings.json'), JSON.stringify({
  installedProducts: { openbot: true },
}));
const port = await availablePort();
const baseUrl = `http://127.0.0.1:${port}`;
let output = '';
const server = spawn(process.execPath, [
  path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next'),
  'dev',
  '-H',
  '127.0.0.1',
  '-p',
  String(port),
], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    NEXT_TELEMETRY_DISABLED: '1',
    CORTEX_DATA_DIR: openbotStateDir,
    CORTEX_OPENBOT_DIR: openbotStateDir,
    CORTEX_PROJECT_DIR: openbotStateDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32',
  windowsHide: true,
});
server.stdout.on('data', (chunk) => { output = appendBounded(output, chunk); });
server.stderr.on('data', (chunk) => { output = appendBounded(output, chunk); });

try {
  await waitReady(server, baseUrl, 60_000);
  for (const script of [
    'verify-error-fix-e2e.mjs',
    'verify-web-conversation-popup-e2e.mjs',
    'verify-openbot-onboarding-e2e.mjs',
  ]) {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', script)], {
      cwd: root,
      env: { ...process.env, CORTEX_E2E_URL: baseUrl },
      stdio: 'inherit',
      windowsHide: true,
      timeout: 180_000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = result.status ?? 1;
    if (process.exitCode) break;
  }
} finally {
  stopTree(server);
  fs.rmSync(openbotStateDir, { recursive: true, force: true });
}

if (!process.exitCode) console.log(`Browser E2E aggregate passed against owned server ${baseUrl}.`);

function availablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitReady(child, url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next dev exited ${child.exitCode}: ${output}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Next dev did not become ready: ${output}`);
}

function stopTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
  }
}

function appendBounded(current, chunk) {
  return `${current}${String(chunk)}`.slice(-20_000);
}

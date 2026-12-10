import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

async function main(): Promise<void> {
if (process.platform !== 'win32') {
  console.log('Windows service shutdown proof requires Windows.');
  process.exit(0);
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-win-stop-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
const { appPaths } = await import('../lib/appstore/paths');
const { stopService } = await import('../lib/appstore/engine/process-supervisor');
const paths = appPaths('stop-probe');
fs.mkdirSync(paths.current, { recursive: true });
fs.mkdirSync(paths.runtime, { recursive: true });
const worker = path.join(paths.current, 'owned-stop-worker.cjs');
const script = path.join(paths.current, 'owned-stop-probe.cjs');
fs.writeFileSync(worker, 'setInterval(()=>{},1000);');
fs.writeFileSync(script, [
  "const { spawn } = require('node:child_process');",
  `const worker = ${JSON.stringify(worker)};`,
  "const helper = spawn(process.execPath, [worker], { cwd: process.cwd(), detached: true, stdio: 'ignore' });",
  'helper.unref();',
  "process.stdout.write(`ready:${helper.pid}\\n`);",
  'setInterval(()=>{},1000);',
].join('\n'));
const child = spawn(process.execPath, [script], { cwd: paths.current, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
const record = path.join(paths.runtime, 'control.json');
let workerPid = 0;
try {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Service fixture did not become ready.')), 10_000);
    child.once('error', reject);
    child.stdout.once('data', (chunk) => {
      clearTimeout(timer);
      workerPid = Number(String(chunk).trim().split(':')[1]);
      resolve();
    });
  });
  assert.ok(Number.isInteger(workerPid) && workerPid > 0);
  fs.writeFileSync(record, JSON.stringify({ pid: child.pid, marker: script, startedAt: new Date().toISOString() }));
  const originalPath = process.env.PATH;
  try {
    // A live PID with an unavailable Windows identity probe must be retained.
    process.env.PATH = root;
    await assert.rejects(stopService('stop-probe', 'control'), (error: any) => error.code === 'service_identity_unverified');
    assert.ok(fs.existsSync(record));
    assert.doesNotThrow(() => process.kill(child.pid!, 0));
  } finally { process.env.PATH = originalPath; }
  await stopService('stop-probe', 'control');
  await closed;
  assert.throws(() => process.kill(child.pid!, 0));
  assert.throws(() => process.kill(workerPid, 0));
  assert.ok(!fs.existsSync(record));
  fs.rmSync(paths.current, { recursive: true, force: true });
  console.log('PASS: unreadable live identity preserves the service; verified shutdown reaps it before Windows directory removal.');
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await closed;
  if (workerPid) {
    try { process.kill(workerPid, 'SIGTERM'); } catch {}
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

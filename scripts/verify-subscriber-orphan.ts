// A leftover Cortex Reflex worker holds the account lock and makes every new
// worker exit at once. Prove the reaper stops exactly that process and nothing else.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reapSidecarByPid } from '../lib/sidecar-process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-orphan-'));
const workerScript = path.join(root, 'subscriber', 'index.js');
const otherScript = path.join(root, 'unrelated.js');
fs.mkdirSync(path.dirname(workerScript));
for (const file of [workerScript, otherScript]) fs.writeFileSync(file, 'setInterval(() => {}, 1000);\n');

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid: number, ms = 6000) => {
  const deadline = Date.now() + ms;
  while (alive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  return !alive(pid);
};
const start = (script: string) => spawn('node', [script], { stdio: 'ignore', detached: true });

const worker = start(workerScript);
const bystander = start(otherScript);
try {
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(alive(worker.pid!) && alive(bystander.pid!), 'fixtures must be running');

  // A pid that is not running our script is never signalled, even when a lock names it.
  assert.equal(reapSidecarByPid(bystander.pid!, workerScript, 'test'), false, 'an unrelated process must not be reaped');
  assert.equal(alive(bystander.pid!), true);
  assert.equal(reapSidecarByPid(0, workerScript, 'test'), false);
  assert.equal(reapSidecarByPid(process.pid, workerScript, 'test'), false, 'never reaps itself');
  assert.equal(reapSidecarByPid(2 ** 22 + 12345, workerScript, 'test'), false, 'a dead pid is ignored');

  // The worker itself is stopped.
  assert.equal(reapSidecarByPid(worker.pid!, workerScript, 'test'), true);
  assert.equal(await gone(worker.pid!), true, 'the stale worker must exit');
  assert.equal(alive(bystander.pid!), true, 'the bystander must survive the reap');
  console.log('subscriber orphan reaper verification passed');
} finally {
  for (const child of [worker, bystander]) { try { process.kill(-child.pid!, 'SIGKILL'); } catch { try { process.kill(child.pid!, 'SIGKILL'); } catch { /* gone */ } } }
  fs.rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { singleFlight } from '../lib/appstore/runtime-singleflight';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-singleflight-'));
const lockDir = path.join(root, '.locks');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1. five parallel callers, one run, shared result
  let runs = 0; let shared = 0;
  const results = await Promise.all(Array.from({ length: 5 }, () => singleFlight('python', async () => {
    runs += 1; await sleep(80); return 'ok';
  }, { lockDir, onShared: () => { shared += 1; } })));
  assert.equal(runs, 1); assert.deepEqual(results, ['ok', 'ok', 'ok', 'ok', 'ok']); assert.equal(shared, 4);
  assert.equal(fs.readdirSync(lockDir).length, 0, 'lock released');

  // 2. failure is shared, then a later call retries
  let tries = 0;
  const failing = () => singleFlight('docker', async () => { tries += 1; await sleep(20); throw new Error('boom'); });
  const settled = await Promise.allSettled([failing(), failing()]);
  assert.equal(tries, 1); assert(settled.every((s) => s.status === 'rejected'));
  assert.equal(await singleFlight('docker', async () => 'retry'), 'retry');

  // 3. dead holder's lock is taken over
  fs.writeFileSync(path.join(lockDir, 'dead.lock'), JSON.stringify({ pid: 999999, at: Date.now() }));
  assert.equal(await singleFlight('dead', async () => 'took-over', { lockDir }), 'took-over');

  // 4. two processes, same lock: the work runs once
  const marker = path.join(root, 'ran.log');
  const child = path.join(root, 'child.ts');
  fs.writeFileSync(child, `
    import fs from 'node:fs';
    import { singleFlight } from ${JSON.stringify(path.resolve('lib/appstore/runtime-singleflight'))};
    const marker = ${JSON.stringify(marker)};
    await singleFlight('python', async () => {
      if (!fs.existsSync(marker)) { fs.appendFileSync(marker, 'x'); await new Promise((r) => setTimeout(r, 400)); }
    }, { lockDir: ${JSON.stringify(lockDir)}, isReady: () => fs.existsSync(marker), pollMs: 50 });
  `);
  const exits = await Promise.all([0, 1].map(() => new Promise<number>((resolve) => {
    spawn(process.execPath, [child], { stdio: 'inherit' }).on('exit', (c) => resolve(c ?? 1));
  })));
  assert.deepEqual(exits, [0, 0]);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'x', 'work ran exactly once across processes');
  console.log('App Store runtime single-flight (in-process, failure sharing, stale lock, cross-process) passed.');
}
main().finally(() => fs.rmSync(root, { recursive: true, force: true }));

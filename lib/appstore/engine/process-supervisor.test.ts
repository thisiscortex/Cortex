// @ts-expect-error Bun provides this module in the test runner.
import { afterAll, expect, test } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-'));
process.env.CORTEX_APPS_ROOT = root;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const wait = () => new Promise((resolve) => setTimeout(resolve, 800));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('keeps track of a renamed server and replaces a stray one on its port', async () => {
  const { startService, serviceRunning, stopService } = await import('./process-supervisor');
  const current = path.join(root, 'demo', 'current');
  fs.mkdirSync(current, { recursive: true });
  fs.writeFileSync(path.join(current, 'server.js'),
    "process.title='next-server'; require('net').createServer().listen(+process.argv[2],'127.0.0.1');");
  const port = 45000 + Math.floor(Math.random() * 1000);
  const service = { id: 'control', start: { cmd: 'node', args: ['server.js', '${PORT}'] } } as never;

  const first = startService('demo', service, port, {});
  await wait();
  expect(serviceRunning('demo', 'control')).toBe(true);
  expect(startService('demo', service, port, {})).toBe(first);

  // Lose the record, as an older Cortex did: the old server must not keep the port.
  for (const file of fs.readdirSync(path.join(root, 'demo'), { recursive: true }) as string[]) {
    if (file.endsWith('control.json')) fs.rmSync(path.join(root, 'demo', file));
  }
  const second = startService('demo', service, port, {});
  await wait();
  expect(second).not.toBe(first);
  expect(alive(first)).toBe(false);
  expect(serviceRunning('demo', 'control')).toBe(true);

  await stopService('demo', 'control');
  expect(alive(second)).toBe(false);
}, 30_000);

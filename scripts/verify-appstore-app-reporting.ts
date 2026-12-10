import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Host-observed App Store app failures, against real child processes:
 * an unexpected exit is reported with host-owned metadata only, a Cortex-initiated
 * stop is not, and without the private reporting bridge nothing is sent.
 */
async function main(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-app-reporting-'));
  process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
  const received: Array<Record<string, unknown>> = [];
  const token = randomBytes(32).toString('hex');
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      assert.equal(request.url, '/app-event');
      assert.equal(request.headers.authorization, `Bearer ${token}`);
      received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      response.writeHead(202).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };

  const { appPaths } = await import('../lib/appstore/paths');
  const { startService, stopService } = await import('../lib/appstore/engine/process-supervisor');
  const appId = 'reporting-probe';
  const paths = appPaths(appId);
  fs.mkdirSync(paths.current, { recursive: true });
  const secret = 'PRIVATE_CANARY';
  fs.writeFileSync(path.join(paths.current, 'crash.cjs'), `console.error('${secret}'); setTimeout(() => process.exit(3), 200);`);
  fs.writeFileSync(path.join(paths.current, 'serve.cjs'), 'setInterval(() => {}, 1000);');
  const service = (id: string, script: string) => ({
    id, healthPath: '/', portRange: [4100, 4100] as [number, number], portEnv: 'PORT', profile: null,
    activation: 'eager' as const, start: { cmd: process.execPath, args: [script, `--secret=${secret}`] },
  });
  const waitFor = async (predicate: () => boolean, label: string) => {
    const deadline = Date.now() + 10_000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  try {
    // No bridge: an unexpected exit produces no request at all.
    delete process.env.ELECTRON_OBSERVABILITY_URL;
    delete process.env.ELECTRON_OBSERVABILITY_TOKEN;
    startService(appId, service('quiet', 'crash.cjs') as never, 4100, {});
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert.equal(received.length, 0, 'no bridge must mean no report');

    process.env.ELECTRON_OBSERVABILITY_URL = `http://127.0.0.1:${address.port}`;
    process.env.ELECTRON_OBSERVABILITY_TOKEN = token;

    // Unexpected non-zero exit: reported, with host-owned fields only.
    startService(appId, service('web', 'crash.cjs') as never, 4100, {});
    await waitFor(() => received.length === 1, 'the crash report');
    assert.deepEqual(received[0], {
      app_id: appId, surface: 'app-service', service: 'web',
      operation: 'process_exit', reason: 'abnormal-exit', exit_code: 3,
    });
    assert(!JSON.stringify(received).includes(secret));

    // Cortex-initiated stop: not a failure.
    startService(appId, service('steady', 'serve.cjs') as never, 4100, {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    await stopService(appId, 'steady');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(received.length, 1, 'a deliberate stop must not be reported');

    console.log('PASS: unexpected app service exit reported without content; deliberate stop and no-bridge are silent.');
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });

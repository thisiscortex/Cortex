import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionTranscriptWorkerClient } from '../lib/session-transcripts/worker-probe';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-control-under-parse-'));
const fixture = path.join(root, 'large.jsonl');
const turnIds: string[] = [];

function percentile95(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] || 0;
}

async function waitForBarrier(view: Int32Array): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Atomics.load(view, 0) !== 1) {
    if (Date.now() >= deadline) throw new Error('The transcript worker did not enter its parse barrier.');
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}

async function startInterruptFixtureServer(): Promise<{ readonly origin: string; readonly close: () => Promise<void> }> {
  const { POST } = await import('../app/api/session/new/interrupt/route');
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    request.on('error', () => response.destroy());
    request.on('end', () => {
      void (async () => {
        const result = await POST(new Request('http://127.0.0.1/api/session/new/interrupt', {
          method: request.method || 'POST',
          headers: { 'content-type': request.headers['content-type'] || 'application/json' },
          body: Buffer.concat(chunks).toString('utf8'),
        }));
        response.statusCode = result.status;
        result.headers.forEach((value, key) => response.setHeader(key, value));
        response.end(Buffer.from(await result.arrayBuffer()));
      })().catch(() => response.destroy());
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The interrupt fixture server did not bind a TCP port.');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

try {
  const recordBody = 'x'.repeat(64 * 1024);
  fs.writeFileSync(fixture, Array.from({ length: 400 }, (_, index) => JSON.stringify({
    type: 'response_item',
    payload: { id: `control-${index}`, role: index % 2 ? 'assistant' : 'user', content: recordBody },
  })).join('\n') + '\n');

  const client = new SessionTranscriptWorkerClient();
  const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const view = new Int32Array(barrier);
  const parsing = client.readPage({
    filePath: fixture,
    allowedRoots: [root],
    maxBytes: 70 * 1024 * 1024,
    page: { provider: 'codex', homeIdentity: 'control-fixture', sessionId: 'control-fixture', limit: 1, maxResponseBytes: 2 * 1024 * 1024 },
    testOnly: { duringFirstPassBarrier: barrier },
  });
  const server = await startInterruptFixtureServer();
  try {
    try {
      await waitForBarrier(view);
      const latencies: number[] = [];
      for (let index = 0; index < 20; index += 1) {
        const turnId = `control-under-parse-${index}`;
        const controller = new AbortController();
        registerActiveTurn({ turnId, provider: 'codex' }).beginRun(controller, 'control-fixture');
        turnIds.push(turnId);
        const startedAt = performance.now();
        const response = await fetch(`${server.origin}/api/session/new/interrupt`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ turnId }),
        });
        latencies.push(performance.now() - startedAt);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { ok: true });
        assert.equal(controller.signal.aborted, true, 'the control route must abort its exact registered turn while parsing continues');
      }
      assert.ok(percentile95(latencies) <= 100, `control HTTP p95 was ${percentile95(latencies).toFixed(1)} ms while a parse worker was busy`);
    } finally {
      Atomics.store(view, 0, 2);
      Atomics.notify(view, 0);
    }
    const result = await parsing;
    assert.equal(result.type, 'page_result');
  } finally {
    await server.close();
    for (const turnId of turnIds) unregisterActiveTurn(turnId);
    await client.close();
  }
  console.log('Session transcript control-under-parse verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

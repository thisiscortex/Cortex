import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SessionTranscriptWorkerClient,
  SessionTranscriptWorkerError,
} from '../lib/session-transcripts/worker-probe';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './session-transcripts/line-reader.mjs';

const TARGET_BYTES = 65 * 1024 * 1024;
const MAX_BYTES = 70 * 1024 * 1024;
const VISIBLE_FILL_BYTES = 105 * 1024;
const GIANT_TEXT_BYTES = Math.floor(2.5 * 1024 * 1024);
const GIANT_TOOL_BYTES = 384 * 1024;
const GIANT_IMAGE_BYTES = 256 * 1024;
const FROZEN_FIXTURES = {
  a: {
    sha256: '3290399c61ee5840a9caaba630bb9016fe85c2a9586452acc6563b6a43059548',
    completeLineCount: 966,
    normalizedDigest: '995e83b101d23ce3742c0ad65ebf9fde96f004142c2a8db1fa5e7a6fbbf5cb81',
  },
  b: {
    sha256: '5cb191bad5307724c4900428515945ee926ac02d563218fa108d9972827a285e',
    completeLineCount: 966,
    normalizedDigest: 'd295d4ba3bd0f2c106b1423d1692ccd02bf4221389375464e069c58f797c51f6',
  },
} as const;
const FROZEN_MESSAGE_COUNT = 800;
const FROZEN_NORMALIZED_BYTES = 57_647_715;

interface ResourceFixture {
  readonly filePath: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly completeLineCount: number;
}

function writeResourceFixture(root: string, variant: 'a' | 'b'): ResourceFixture {
  const filePath = path.join(root, `resource-${variant}.jsonl`);
  const fd = fs.openSync(filePath, 'w', 0o600);
  const hash = createHash('sha256');
  let bytes = 0;
  let completeLineCount = 0;
  const write = (entry: unknown) => {
    const line = `${JSON.stringify(entry)}\n`;
    const buffer = Buffer.from(line, 'utf8');
    fs.writeSync(fd, buffer);
    hash.update(buffer);
    bytes += buffer.byteLength;
    completeLineCount += 1;
  };
  const event = (type: string, payload: Record<string, unknown>, ordinal: number) => ({
    type,
    timestamp: `2026-09-15T00:${String(Math.floor(ordinal / 60)).padStart(2, '0')}:${String(ordinal % 60).padStart(2, '0')}.000Z`,
    payload,
  });
  try {
    let ordinal = 0;
    const sessionId = `c2c-resource-${variant}`;
    write(event('turn_context', { session_id: sessionId, cwd: `/fixture/c2c/${variant}`, model: 'fixture-c2c' }, ordinal++));
    write(event('event_msg', { type: 'task_started', turn_id: `turn-${variant}` }, ordinal++));

    for (let index = 0; index < 250; index += 1) {
      write(event('response_item', {
        role: 'user',
        content: `resource-${variant}-user-${index}:${'u'.repeat(VISIBLE_FILL_BYTES)}`,
      }, ordinal++));
    }
    for (let index = 0; index < 150; index += 1) {
      write(event('event_msg', {
        type: 'agent_reasoning',
        turn_id: `turn-${variant}`,
        text: `resource-${variant}-reasoning-${index}:${'r'.repeat(1024)}`,
      }, ordinal++));
    }
    for (let index = 0; index < 250; index += 1) {
      const giant = index === 0 ? 'g'.repeat(GIANT_TEXT_BYTES) : '';
      write(event('response_item', {
        role: 'assistant',
        phase: 'final_answer',
        content: `resource-${variant}-assistant-${index}:${'a'.repeat(VISIBLE_FILL_BYTES)}${giant}`,
      }, ordinal++));
    }
    for (let index = 0; index < 100; index += 1) {
      write(event('response_item', {
        type: 'custom_tool_call',
        name: 'fixture_resource_tool',
        input: { index, payload: `${variant}:${'t'.repeat(index === 0 ? GIANT_TOOL_BYTES : 1024)}` },
      }, ordinal++));
    }
    for (let index = 0; index < 50; index += 1) {
      write(event('response_item', {
        role: 'assistant',
        content: [{
          type: 'output_image',
          name: `resource-${variant}-${index}.png`,
          url: `https://fixture.invalid/${variant}/${index}/${'i'.repeat(index === 0 ? GIANT_IMAGE_BYTES : 1024)}`,
        }],
      }, ordinal++));
    }
    write(event('event_msg', { type: 'task_complete', turn_id: `turn-${variant}` }, ordinal++));

    let noiseIndex = 0;
    while (bytes < TARGET_BYTES) {
      const remaining = TARGET_BYTES - bytes;
      const payloadBytes = Math.max(1, Math.min(64 * 1024, remaining));
      write(event('event_msg', {
        type: 'fixture_noise',
        index: noiseIndex,
        payload: `${variant}:${'n'.repeat(payloadBytes)}`,
      }, ordinal++));
      noiseIndex += 1;
    }
  } finally {
    fs.closeSync(fd);
  }
  assert(bytes >= TARGET_BYTES && bytes <= MAX_BYTES, `resource fixture ${variant} must be 65--70 MiB, got ${bytes}`);
  return { filePath, bytes, sha256: hash.digest('hex'), completeLineCount };
}

function input(root: string, fixture: ResourceFixture, overrides: Record<string, unknown> = {}) {
  return { filePath: fixture.filePath, allowedRoots: [root], maxBytes: MAX_BYTES, ...overrides };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

async function expectCode(action: () => Promise<unknown>, code: SessionTranscriptWorkerError['code']): Promise<void> {
  await assert.rejects(action, (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === code);
}

async function waitForBarrier(view: Int32Array, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Atomics.load(view, 0) !== 1 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(Atomics.load(view, 0), 1, `Timed out waiting for ${label} barrier.`);
}

export async function runSessionTranscriptWorkerResourceVerification(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-worker-resource-'));
  try {
  const fixtureA = writeResourceFixture(root, 'a');
  const fixtureB = writeResourceFixture(root, 'b');
  assert.equal(fixtureA.sha256, FROZEN_FIXTURES.a.sha256);
  assert.equal(fixtureA.completeLineCount, FROZEN_FIXTURES.a.completeLineCount);
  assert.equal(fixtureB.sha256, FROZEN_FIXTURES.b.sha256);
  assert.equal(fixtureB.completeLineCount, FROZEN_FIXTURES.b.completeLineCount);
  const client = new SessionTranscriptWorkerClient();
  let report: Record<string, unknown>;
  try {
    const [firstA, joinedA] = await Promise.all([
      client.parseDigest(input(root, fixtureA)),
      client.parseDigest(input(root, fixtureA)),
    ]);
    assert.equal(firstA.cacheState, 'miss');
    assert.equal(firstA.jobId, joinedA.jobId, 'two same-revision large requests must coalesce before descriptor open');
    assert.equal(firstA.sourcePasses, 2);
    assert.equal(firstA.sourceBytesRead, fixtureA.bytes * 2);
    assert.equal(firstA.completeLineCount, fixtureA.completeLineCount);
    assert.equal(firstA.normalizedDigest, FROZEN_FIXTURES.a.normalizedDigest);
    assert.equal(firstA.messageCount, FROZEN_MESSAGE_COUNT);
    assert.equal(firstA.metrics.rawBytes, 0);
    assert.equal(firstA.metrics.queueBytes, 0);
    assert(firstA.metrics.lineBytes >= GIANT_TEXT_BYTES && firstA.metrics.lineBytes <= MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
    assert(firstA.metrics.normalizedBytes > 45 * 1024 * 1024, 'fixture must retain substantial visible normalized data');
    assert(firstA.metrics.normalizedBytes < 64 * 1024 * 1024, 'two visible cache entries must fit the 128 MiB logical budget');
    assert.equal(firstA.metrics.normalizedBytes, FROZEN_NORMALIZED_BYTES);

    const [firstB, joinedB] = await Promise.all([
      client.parseDigest(input(root, fixtureB)),
      client.parseDigest(input(root, fixtureB)),
    ]);
    assert.equal(firstB.cacheState, 'miss');
    assert.equal(firstB.jobId, joinedB.jobId);
    assert.equal(firstB.parserInvocationCount, 2);
    assert.equal(firstB.cacheEntryCount, 2);
    assert.equal(firstB.normalizedDigest, FROZEN_FIXTURES.b.normalizedDigest);
    assert.equal(firstB.messageCount, FROZEN_MESSAGE_COUNT);
    assert.equal(firstB.metrics.normalizedBytes, FROZEN_NORMALIZED_BYTES);
    assert(firstB.cacheBytes <= 128 * 1024 * 1024);

    const warmA = await client.parseDigest(input(root, fixtureA));
    assert.equal(warmA.cacheState, 'hit');
    assert.equal(warmA.sourcePasses, 0);
    assert.equal(warmA.parserInvocationCount, 2);

    const rssSamples: number[] = [];
    for (let index = 0; index < 20; index += 1) {
      const warm = await client.parseDigest(input(root, index % 2 === 0 ? fixtureA : fixtureB));
      assert.equal(warm.cacheState, 'hit');
      rssSamples.push(warm.metrics.rssBytes);
    }
    const firstMedian = median(rssSamples.slice(0, 5));
    const lastMedian = median(rssSamples.slice(-5));
    assert(lastMedian <= firstMedian + Math.max(20 * 1024 * 1024, firstMedian * 0.1), `worker RSS did not plateau: first ${firstMedian}, last ${lastMedian}`);

    report = {
      fixtures: [fixtureA, fixtureB].map(({ bytes, sha256, completeLineCount }) => ({ bytes, sha256, completeLineCount })),
      firstA: {
        normalizedDigest: firstA.normalizedDigest,
        messageCount: firstA.messageCount,
        metrics: firstA.metrics,
      },
      firstB: {
        normalizedDigest: firstB.normalizedDigest,
        messageCount: firstB.messageCount,
        metrics: firstB.metrics,
      },
      warm: { cacheBytes: warmA.cacheBytes, cacheEntryCount: warmA.cacheEntryCount, parserInvocationCount: warmA.parserInvocationCount },
      rss: { firstMedian, lastMedian },
    };
  } finally {
    await client.close();
  }

  const rewriteClient = new SessionTranscriptWorkerClient();
  try {
    const barrier = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const stale = rewriteClient.parseDigest(input(root, fixtureA, { testOnly: { betweenPassesBarrier: barrier.buffer } }));
    await waitForBarrier(barrier, 'large rewrite');
    fs.appendFileSync(fixtureA.filePath, '\n');
    Atomics.store(barrier, 0, 2);
    Atomics.notify(barrier, 0);
    await expectCode(() => stale, 'worker_file_changed');
  } finally {
    await rewriteClient.close();
  }

  const cancellationClient = new SessionTranscriptWorkerClient();
  try {
    const barrier = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const controller = new AbortController();
    const cancelled = cancellationClient.parseDigest(input(root, fixtureB, {
      signal: controller.signal,
      testOnly: { betweenPassesBarrier: barrier.buffer },
    }));
    await waitForBarrier(barrier, 'large cancellation');
    controller.abort();
    await expectCode(() => cancelled, 'worker_cancelled');
  } finally {
    await cancellationClient.close();
  }

  for (const [phase, fixture] of [['first', fixtureA], ['second', fixtureB]] as const) {
    const passCancellationClient = new SessionTranscriptWorkerClient();
    try {
      const barrier = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
      const controller = new AbortController();
      const testOnly = phase === 'first'
        ? { duringFirstPassBarrier: barrier.buffer }
        : { duringSecondPassBarrier: barrier.buffer };
      const cancelled = passCancellationClient.parseDigest(input(root, fixture, {
        signal: controller.signal,
        testOnly,
      }));
      await waitForBarrier(barrier, `large ${phase} pass cancellation`);
      controller.abort();
      await expectCode(() => cancelled, 'worker_cancelled');
    } finally {
      await passCancellationClient.close();
    }
  }

  const crashClient = new SessionTranscriptWorkerClient();
  try {
    await expectCode(() => crashClient.parseDigest(input(root, fixtureB, { testOnly: { simulateCrash: true } })), 'worker_unavailable');
    const recovered = await crashClient.parseDigest(input(root, fixtureB));
    assert.equal(recovered.cacheState, 'miss', 'a replacement worker must rebuild, not retain, the crashed worker cache');
    assert.equal(recovered.normalizedDigest, FROZEN_FIXTURES.b.normalizedDigest);
  } finally {
    await crashClient.close();
  }
  console.log(JSON.stringify({ type: 'session-transcript-worker-resource', ...report }));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv.includes('--run')) {
  await runSessionTranscriptWorkerResourceVerification();
}

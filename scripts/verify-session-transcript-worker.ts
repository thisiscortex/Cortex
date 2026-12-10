import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SessionTranscriptWorkerClient,
  SessionTranscriptWorkerError,
  shutdownSessionTranscriptWorkersForTests,
} from '../lib/session-transcripts/worker-probe';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './session-transcripts/line-reader.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-worker-'));
const fixture = path.join(root, 'fixture.jsonl');

function boundaryRecord(targetBytes: number): string {
  const record = {
    type: 'event_msg',
    payload: {
      type: 'custom_tool_call_output',
      output: [{ type: 'input_image', image_url: 'data:image/png;base64,' }],
    },
  };
  const fillBytes = targetBytes - Buffer.byteLength(JSON.stringify(record));
  assert(fillBytes >= 0);
  record.payload.output[0].image_url += 'A'.repeat(fillBytes);
  const line = JSON.stringify(record);
  assert.equal(Buffer.byteLength(line), targetBytes);
  return line;
}
const text = ['first fixture row', 'second fixture row', 'third fixture row'].join('\n') + '\n';

function input(overrides: Partial<Parameters<SessionTranscriptWorkerClient['run']>[0]> = {}) {
  return { filePath: fixture, allowedRoots: [root], ...overrides };
}

async function expectCode(action: () => Promise<unknown>, code: SessionTranscriptWorkerError['code']): Promise<void> {
  await assert.rejects(action, (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === code);
}

function writeWorker(name: string, source: string): string {
  const entry = path.join(root, name);
  fs.writeFileSync(entry, source, 'utf8');
  return entry;
}

async function waitFor(predicate: () => boolean, description: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
  assert(predicate(), `Timed out waiting for ${description}`);
}

try {
  fs.writeFileSync(fixture, text, 'utf8');
  const expectedHash = createHash('sha256').update(text).digest('hex');

  const client = new SessionTranscriptWorkerClient();
  try {
    const result = await client.run(input());
    assert.deepEqual({
      protocolVersion: result.protocolVersion,
      type: result.type,
      bytes: result.bytes,
      sha256: result.sha256,
      lineCount: result.lineCount,
    }, {
      protocolVersion: 6,
      type: 'result',
      bytes: Buffer.byteLength(text, 'utf8'),
      sha256: expectedHash,
      lineCount: 3,
    });
    assert.match(result.fileRevision, /^\d+:\d+:\d+:/);
    assert(!JSON.stringify(result).includes('first fixture row'), 'Worker response must not expose transcript content.');

    await expectCode(() => client.run(input({ filePath: path.join(root, 'missing.jsonl') })), 'invalid_input');
    const outside = path.join(os.tmpdir(), `cortex-session-worker-outside-${process.pid}.jsonl`);
    fs.writeFileSync(outside, 'outside', 'utf8');
    try {
      await expectCode(() => client.run(input({ filePath: outside })), 'invalid_input');
    } finally {
      fs.rmSync(outside, { force: true });
    }
    const link = path.join(root, 'fixture-link.jsonl');
    try {
      fs.symlinkSync(fixture, link);
    } catch (error) {
      if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
      // A directory junction exercises rejection without Windows symlink privilege.
      fs.symlinkSync(root, link, 'junction');
    }
    await expectCode(() => client.run(input({ filePath: link })), 'invalid_input');
    await expectCode(() => client.run(input({ maxBytes: 0 })), 'invalid_input');
    await expectCode(() => client.run(input({ testOnly: { simulateCrash: true } })), 'worker_unavailable');
    // Separate the cold restart deadline from the active-job timeout assertion.
    await client.run(input());
    await expectCode(() => client.run(input({ timeoutMs: 20, testOnly: { simulateDelayMs: 200 } })), 'worker_timeout');

    const controller = new AbortController();
    const cancelled = client.run(input({ timeoutMs: 1_000, signal: controller.signal, testOnly: { simulateDelayMs: 200 } }));
    setTimeout(() => controller.abort(), 20);
    await expectCode(() => cancelled, 'worker_cancelled');
  } finally {
    await client.close();
  }

  const boundaryFixture = path.join(root, 'record-boundary.jsonl');
  const boundaryClient = new SessionTranscriptWorkerClient();
  try {
    fs.writeFileSync(boundaryFixture, `${boundaryRecord(MAX_SESSION_TRANSCRIPT_RECORD_BYTES)}\n`);
    const accepted = await boundaryClient.parseDigest({
      filePath: boundaryFixture,
      allowedRoots: [root],
      maxBytes: MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1,
    });
    assert.equal(accepted.metrics.lineBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
    assert.equal(accepted.completeLineCount, 1);

    fs.writeFileSync(boundaryFixture, `${boundaryRecord(MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1)}\n`);
    await assert.rejects(
      () => boundaryClient.parseDigest({
        filePath: boundaryFixture,
        allowedRoots: [root],
        maxBytes: MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 2,
      }),
      (error: unknown) => error instanceof SessionTranscriptWorkerError
        && error.code === 'worker_failed'
        && error.message === 'A transcript record exceeds the configured byte limit.',
    );
  } finally {
    await boundaryClient.close();
  }

  const queueClient = new SessionTranscriptWorkerClient({ maxQueuedJobs: 1 });
  try {
    const active = queueClient.run(input({ testOnly: { simulateDelayMs: 120 } }));
    const queued = queueClient.run(input({ timeoutMs: 20 }));
    await expectCode(() => queued, 'worker_timeout');
    const completed = await active;
    assert.equal(completed.sha256, expectedHash, 'a queued timeout must not interrupt active work');
    const next = await queueClient.run(input());
    assert.equal(next.sha256, expectedHash, 'the worker remains usable after a queued timeout');
  } finally {
    await queueClient.close();
  }

  // Hard links share a legacy revision, but distinct approved paths must retain
  // their own authority rather than following a leader with another capability.
  const hardLink = path.join(root, 'hard-link.jsonl');
  fs.linkSync(fixture, hardLink);
  const identityClient = new SessionTranscriptWorkerClient();
  try {
    const [first, second] = await Promise.all([
      identityClient.parseDigest(input({ testOnly: { simulateDelayMs: 120 } })),
      identityClient.parseDigest(input({ filePath: hardLink })),
    ]);
    assert.equal(first.fileRevision, second.fileRevision);
    assert.equal(second.parserInvocationCount, first.parserInvocationCount + 1, 'Distinct file capabilities must not coalesce');
  } finally {
    await identityClient.close();
  }

  const cancellationQueueClient = new SessionTranscriptWorkerClient({ maxQueuedJobs: 1 });
  try {
    const active = cancellationQueueClient.run(input({ testOnly: { simulateDelayMs: 120 } }));
    const controller = new AbortController();
    const queued = cancellationQueueClient.run(input({ signal: controller.signal }));
    controller.abort();
    await expectCode(() => queued, 'worker_cancelled');
    assert.equal((await active).sha256, expectedHash, 'cancelling queued work must not unref or terminate active work');
  } finally {
    await cancellationQueueClient.close();
  }

  const allowed = path.join(root, 'allowed');
  const inside = path.join(allowed, 'folder');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(inside, { recursive: true });
  fs.mkdirSync(outside);
  const approved = path.join(inside, 'target.jsonl');
  fs.writeFileSync(approved, 'approved fixture\n');
  fs.writeFileSync(path.join(outside, 'target.jsonl'), 'outside fixture\n');
  const pathRaceClient = new SessionTranscriptWorkerClient();
  try {
    const active = pathRaceClient.run(input({ testOnly: { simulateDelayMs: 120 } }));
    const queued = pathRaceClient.run({ filePath: approved, allowedRoots: [allowed] });
    fs.renameSync(inside, path.join(allowed, 'original'));
    fs.symlinkSync(outside, inside, process.platform === 'win32' ? 'junction' : 'dir');
    await expectCode(() => queued, 'worker_file_changed');
    await active;
  } finally {
    await pathRaceClient.close();
  }

  const crashMarker = path.join(root, 'retry-marker');
  const retryEntry = writeWorker('retry-then-wait.mjs', `
import fs from 'node:fs';
import { parentPort } from 'node:worker_threads';
const marker = ${JSON.stringify(crashMarker)};
const boot = fs.existsSync(marker) ? 2 : 1;
fs.writeFileSync(marker, String(boot));
parentPort.postMessage({ protocolVersion: 6, type: 'ready' });
parentPort.on('message', () => {
  if (boot === 1) process.exit(1);
  setInterval(() => {}, 1_000);
});
`);
  const retryClient = new SessionTranscriptWorkerClient({ entryPath: retryEntry });
  try {
    const controller = new AbortController();
    const retried = retryClient.run(input({ signal: controller.signal, timeoutMs: 500 }));
    await waitFor(() => fs.existsSync(crashMarker) && fs.readFileSync(crashMarker, 'utf8') === '2', 'the retry worker');
    controller.abort();
    await expectCode(() => retried, 'worker_cancelled');
  } finally {
    await retryClient.close();
  }

  const slowStartupMarker = path.join(root, 'slow-startup-marker');
  const slowStartupEntry = writeWorker('slow-startup-then-ready.mjs', `
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parentPort } from 'node:worker_threads';
const marker = ${JSON.stringify(slowStartupMarker)};
const boot = fs.existsSync(marker) ? Number(fs.readFileSync(marker, 'utf8')) + 1 : 1;
fs.writeFileSync(marker, String(boot));
const ready = () => parentPort.postMessage({ protocolVersion: 6, type: 'ready' });
if (boot === 1) setTimeout(ready, 200); else ready();
parentPort.on('message', (job) => {
  const value = fs.readFileSync(job.capability.file.realPath);
  parentPort.postMessage({
    protocolVersion: 6, type: 'result', jobId: job.jobId, attempt: job.attempt,
    bytes: value.byteLength, sha256: crypto.createHash('sha256').update(value).digest('hex'),
    lineCount: value.toString('utf8').split('\\n').filter(Boolean).length,
    fileRevision: job.capability.file.revision,
  });
});
`);
  const slowStartupClient = new SessionTranscriptWorkerClient({ entryPath: slowStartupEntry, startupTimeoutMs: 40 });
  try {
    const recovered = await slowStartupClient.run(input({ timeoutMs: 1_000 }));
    assert.equal(recovered.sha256, expectedHash, 'a transient cold-start timeout did not recover');
    assert.equal(fs.readFileSync(slowStartupMarker, 'utf8'), '2', 'cold-start recovery used the wrong retry count');
  } finally {
    await slowStartupClient.close();
  }

  const neverReadyMarker = path.join(root, 'never-ready-marker');
  const neverReadyEntry = writeWorker('never-ready.mjs', `
import fs from 'node:fs';
const marker = ${JSON.stringify(neverReadyMarker)};
const boot = fs.existsSync(marker) ? Number(fs.readFileSync(marker, 'utf8')) + 1 : 1;
fs.writeFileSync(marker, String(boot));
setInterval(() => {}, 1_000);
`);
  const neverReadyClient = new SessionTranscriptWorkerClient({ entryPath: neverReadyEntry, startupTimeoutMs: 40 });
  try {
    await expectCode(() => neverReadyClient.run(input({ timeoutMs: 1_000 })), 'worker_startup_timeout');
    assert.equal(fs.readFileSync(neverReadyMarker, 'utf8'), '2', 'permanently unavailable startup retried more than once');
  } finally {
    await neverReadyClient.close();
  }

  const invalidEntry = writeWorker('invalid-response.mjs', `
import { parentPort } from 'node:worker_threads';
parentPort.postMessage({ protocolVersion: 6, type: 'ready' });
parentPort.on('message', (job) => parentPort.postMessage({
  protocolVersion: 6, type: 'result', jobId: job.jobId, attempt: job.attempt,
  bytes: -1, lineCount: -2, sha256: '${'0'.repeat(64)}', fileRevision: job.capability.file.revision,
}));
`);
  const invalidClient = new SessionTranscriptWorkerClient({ entryPath: invalidEntry });
  try {
    await expectCode(() => invalidClient.run(input()), 'worker_protocol');
  } finally {
    await invalidClient.close();
  }

  const duplicateEntry = writeWorker('duplicate-response.mjs', `
import { parentPort } from 'node:worker_threads';
parentPort.postMessage({ protocolVersion: 6, type: 'ready' });
parentPort.on('message', (job) => {
  const result = { protocolVersion: 6, type: 'result', jobId: job.jobId, attempt: job.attempt, bytes: 1, sha256: '${'0'.repeat(64)}', lineCount: 0, fileRevision: job.capability.file.revision };
  parentPort.postMessage(result);
  parentPort.postMessage(result);
});
`);
  const duplicateClient = new SessionTranscriptWorkerClient({ entryPath: duplicateEntry });
  try {
    await expectCode(() => duplicateClient.run(input()), 'worker_protocol');
  } finally {
    await duplicateClient.close();
  }

  const closeClient = new SessionTranscriptWorkerClient();
  const closePromise = closeClient.close();
  await Promise.all([closePromise, closeClient.close()]);
  await expectCode(() => closeClient.run(input()), 'worker_unavailable');

  console.log('Session transcript worker verification passed.');
} finally {
  await shutdownSessionTranscriptWorkersForTests();
  fs.rmSync(root, { recursive: true, force: true });
}

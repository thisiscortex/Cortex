import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeCodexTranscriptLines } from '../lib/session-transcripts/codex-parser';
import {
  SessionTranscriptWorkerClient,
  SessionTranscriptWorkerError,
} from '../lib/session-transcripts/worker-probe';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-worker-parser-'));
const fixture = path.join(root, 'fixture.jsonl');
const parserArtifact = path.join(process.cwd(), 'scripts', 'session-transcripts', 'generated', 'codex-parser.mjs');
const parserArtifactSha256 = createHash('sha256').update(fs.readFileSync(parserArtifact)).digest('hex');
const bodyCanary = 'C2A body canary must never cross the worker boundary';

function event(type: string, payload: Record<string, unknown>, timestamp: string): string {
  return JSON.stringify({ type, timestamp, payload });
}

const completeLines = [
  event('turn_context', { session_id: 'c2a-session', cwd: '/fixture/c2a', model: 'gpt-c2a' }, '2026-09-15T00:00:00.001Z'),
  event('response_item', { role: 'user', content: bodyCanary }, '2026-09-15T00:00:00.002Z'),
  event('event_msg', { type: 'task_started', turn_id: 'c2a-turn' }, '2026-09-15T00:00:00.003Z'),
  event('event_msg', { type: 'agent_reasoning', turn_id: 'c2a-turn', text: 'C2A reasoning' }, '2026-09-15T00:00:00.004Z'),
  event('response_item', { type: 'reasoning', turn_id: 'c2a-turn', summary: [{ text: 'C2A reasoning' }] }, '2026-09-15T00:00:00.005Z'),
  event('response_item', { role: 'assistant', phase: 'final_answer', content: 'C2A complete response' }, '2026-09-15T00:00:00.006Z'),
  event('event_msg', { type: 'task_complete', turn_id: 'c2a-turn' }, '2026-09-15T00:00:00.007Z'),
  '{malformed-jsonl}',
];
const incompleteTail = JSON.stringify({ type: 'response_item', role: 'assistant', content: 'partial C2A must not parse' }).slice(0, -8);
const fixtureText = `${completeLines.join('\r\n')}\r\n${incompleteTail}`;

function updateCanonicalHash(hash: ReturnType<typeof createHash>, value: unknown): void {
  if (value === null) {
    hash.update('null;');
    return;
  }
  if (value === undefined) {
    hash.update('undefined;');
    return;
  }
  if (typeof value === 'boolean') {
    hash.update(value ? 'true;' : 'false;');
    return;
  }
  if (typeof value === 'number') {
    hash.update(`number:${Number.isFinite(value) ? String(value) : 'null'};`);
    return;
  }
  if (typeof value === 'string') {
    hash.update(`string:${Buffer.byteLength(value, 'utf8')}:`);
    hash.update(value, 'utf8');
    return;
  }
  if (Array.isArray(value)) {
    hash.update(`array:${value.length}:[`);
    for (const child of value) updateCanonicalHash(hash, child);
    hash.update(']');
    return;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    hash.update(`object:${entries.length}:{`);
    for (const [key, child] of entries) {
      updateCanonicalHash(hash, key);
      updateCanonicalHash(hash, child);
    }
    hash.update('}');
    return;
  }
  throw new Error('The pure parser returned an unsupported semantic-digest value.');
}

function digestFor(lines: readonly string[]): { digest: string; messageCount: number; openTurnCount: number } {
  const parsed = normalizeCodexTranscriptLines(lines);
  const hash = createHash('sha256');
  updateCanonicalHash(hash, {
    sessionId: parsed.sessionId,
    cwd: parsed.cwd,
    derivedTitle: parsed.derivedTitle,
    messages: parsed.messages,
    contextUsage: parsed.contextUsage,
    activeTurn: parsed.activeTurn,
    openTurnIds: parsed.openTurnIds,
    project: parsed.project,
  });
  return { digest: hash.digest('hex'), messageCount: parsed.messages.length, openTurnCount: parsed.openTurnIds.length };
}

async function waitForBarrier(view: Int32Array, label: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Atomics.load(view, 0) !== 1 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(Atomics.load(view, 0), 1, `Timed out waiting for ${label} barrier.`);
}

async function expectCode(action: () => Promise<unknown>, code: SessionTranscriptWorkerError['code']): Promise<void> {
  await assert.rejects(action, (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === code);
}

function restoreFixture(): void {
  fs.writeFileSync(fixture, fixtureText, 'utf8');
}

try {
  restoreFixture();
  assert.match(fs.readFileSync(path.join(process.cwd(), 'scripts', 'session-transcripts', 'worker.mjs'), 'utf8'), /from '\.\/generated\/codex-parser\.mjs'/);
  const expected = digestFor(completeLines);
  const client = new SessionTranscriptWorkerClient();
  try {
    const result = await client.parseDigest({ filePath: fixture, allowedRoots: [root] });
    assert.equal(result.protocolVersion, 6);
    assert.equal(result.type, 'parse_digest_result');
    assert.equal(result.parserArtifactSha256, parserArtifactSha256);
    assert.equal(result.normalizedDigest, expected.digest, 'worker artifact digest must equal the pure parser oracle');
    assert.equal(result.messageCount, expected.messageCount);
    assert.equal(result.openTurnCount, expected.openTurnCount);
    assert.equal(result.sourcePasses, 2);
    assert.equal(result.sourceBytesRead, Buffer.byteLength(fixtureText, 'utf8') * 2);
    assert.equal(result.completeLineCount, completeLines.length);
    assert.equal(result.cacheState, 'miss');
    assert.equal(result.cacheEntryCount, 1);
    assert.equal(result.parserInvocationCount, 1);
    assert(result.cacheBytes > 0, 'a normalized cache entry must have accounted bytes');
    assert.doesNotMatch(JSON.stringify(result), new RegExp(bodyCanary), 'worker parse-digest response must not expose transcript content');

    const warm = await client.parseDigest({ filePath: fixture, allowedRoots: [root] });
    assert.equal(warm.cacheState, 'hit');
    assert.equal(warm.sourcePasses, 0);
    assert.equal(warm.sourceBytesRead, 0);
    assert.equal(warm.parserInvocationCount, result.parserInvocationCount, 'a warm revision must not parse again');
    assert.equal(warm.normalizedDigest, result.normalizedDigest);

    const appendRecord = event('response_item', { role: 'assistant', content: 'append probe response' }, '2026-09-15T00:00:00.008Z');
    const beforeAppendBytes = fs.statSync(fixture).size;
    fs.appendFileSync(fixture, `\r\n${appendRecord}\r\n`);
    const appended = await client.parseDigest({ filePath: fixture, allowedRoots: [root] });
    assert.equal(appended.cacheState, 'miss');
    assert.equal(appended.sourcePasses, 1, 'a stable append must advance the worker-owned incremental parser state');
    assert.equal(appended.metrics.parseMode, 'incremental');
    assert.equal(appended.metrics.fallbackReason, null);
    assert.equal(appended.normalizedDigest, digestFor([...completeLines, incompleteTail, appendRecord]).digest);
    assert(appended.sourceBytesRead <= fs.statSync(fixture).size - beforeAppendBytes + 256 * 1024, 'append bytes must stay within delta + 256 KiB');
    assert.equal(appended.parserInvocationCount, result.parserInvocationCount + 1);

    restoreFixture();
    const betweenPasses = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const staleBetweenPasses = client.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      maxBytes: 5 * 1024 * 1024,
      testOnly: { betweenPassesBarrier: betweenPasses.buffer },
    });
    await waitForBarrier(betweenPasses, 'between-passes');
    fs.appendFileSync(fixture, '\n');
    Atomics.store(betweenPasses, 0, 2);
    Atomics.notify(betweenPasses, 0);
    await expectCode(() => staleBetweenPasses, 'worker_file_changed');

    restoreFixture();
    const beforeResult = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const staleBeforeResult = client.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      maxBytes: 6 * 1024 * 1024,
      testOnly: { beforeResultBarrier: beforeResult.buffer },
    });
    await waitForBarrier(beforeResult, 'before-result');
    fs.appendFileSync(fixture, '\n');
    Atomics.store(beforeResult, 0, 2);
    Atomics.notify(beforeResult, 0);
    await expectCode(() => staleBeforeResult, 'worker_file_changed');

    restoreFixture();
    const rewritten = await client.parseDigest({ filePath: fixture, allowedRoots: [root] });
    assert.equal(rewritten.cacheState, 'miss', 'a restored path with a new file revision must not reuse an old cache entry');
    assert.equal(rewritten.sourcePasses, 2);
    assert.equal(rewritten.metrics.parseMode, 'full');
    assert.equal(rewritten.metrics.fallbackReason, 'truncation');
    assert.equal(rewritten.metrics.fullFallbackCounts.truncation, 1);
    assert.equal(rewritten.parserInvocationCount, result.parserInvocationCount + 2, 'stable append and later truncation each require one parser invocation');

    const controller = new AbortController();
    const cancelled = client.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      signal: controller.signal,
      timeoutMs: 1_000,
      testOnly: { simulateDelayMs: 200 },
    });
    setTimeout(() => controller.abort(), 20);
    await expectCode(() => cancelled, 'worker_cancelled');
  } finally {
    await client.close();
  }

  restoreFixture();
  const coalescedClient = new SessionTranscriptWorkerClient();
  try {
    const leader = coalescedClient.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      testOnly: { simulateDelayMs: 100 },
    });
    const follower = coalescedClient.parseDigest({ filePath: fixture, allowedRoots: [root] });
    const [leaderResult, followerResult] = await Promise.all([leader, follower]);
    assert.equal(leaderResult.cacheState, 'miss');
    assert.equal(leaderResult.parserInvocationCount, 1);
    assert.equal(followerResult.jobId, leaderResult.jobId, 'same revision must join the leader before the worker opens the descriptor');

    const followerAbort = new AbortController();
    const nextLeader = coalescedClient.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      maxBytes: 5 * 1024 * 1024,
      testOnly: { simulateDelayMs: 100 },
    });
    const cancelledFollower = coalescedClient.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      maxBytes: 5 * 1024 * 1024,
      signal: followerAbort.signal,
    });
    followerAbort.abort();
    await expectCode(() => cancelledFollower, 'worker_cancelled');
    assert.equal((await nextLeader).cacheState, 'miss', 'a cancelled follower must not cancel its parse leader');

    const leaderAbort = new AbortController();
    const cancelledLeader = coalescedClient.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      maxBytes: 6 * 1024 * 1024,
      signal: leaderAbort.signal,
      testOnly: { simulateDelayMs: 200 },
    });
    const leaderFollower = coalescedClient.parseDigest({
      filePath: fixture,
      allowedRoots: [root],
      maxBytes: 6 * 1024 * 1024,
    });
    setTimeout(() => leaderAbort.abort(), 20);
    await expectCode(() => cancelledLeader, 'worker_cancelled');
    await expectCode(() => leaderFollower, 'worker_cancelled');
  } finally {
    await coalescedClient.close();
  }
  console.log('Session transcript worker parser verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionTranscriptWorkerClient, SessionTranscriptWorkerError } from '../lib/session-transcripts/worker-probe';
import { runSessionTranscriptWorkerResourceVerification } from './verify-session-transcript-worker-resource';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-worker-host-'));
const previousParserOracle = process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE;
process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE = '1';
const fixture = path.join(root, 'fixture.jsonl');
const bodyCanary = 'packaged parser body must not cross the worker boundary';
const text = [
  JSON.stringify({ type: 'turn_context', payload: { session_id: 'packaged-parser', cwd: '/fixture/packaged' } }),
  JSON.stringify({ type: 'response_item', payload: { role: 'user', content: bodyCanary } }),
  JSON.stringify({ type: 'response_item', payload: { role: 'assistant', content: 'packaged parser response' } }),
].join('\n') + '\n';

try {
  fs.writeFileSync(fixture, text);
  const client = new SessionTranscriptWorkerClient();
  try {
    const result = await client.run({ filePath: fixture, allowedRoots: [root] });
    assert.equal(result.protocolVersion, 6);
    assert.equal(result.bytes, Buffer.byteLength(text));
    assert.equal(result.sha256, createHash('sha256').update(text).digest('hex'));
    assert.equal(result.lineCount, 3);

    const parsed = await client.parseDigest({ filePath: fixture, allowedRoots: [root] });
    const artifact = path.join(process.cwd(), 'scripts', 'session-transcripts', 'generated', 'codex-parser.mjs');
    assert.equal(parsed.parserArtifactSha256, createHash('sha256').update(fs.readFileSync(artifact)).digest('hex'));
    assert.equal(parsed.messageCount, 2);
    assert.equal(parsed.openTurnCount, 0);
    assert.equal(parsed.sourcePasses, 2);
    assert.equal(parsed.cacheState, 'miss');
    assert.equal(parsed.parserInvocationCount, 1);
    assert.doesNotMatch(JSON.stringify(parsed), new RegExp(bodyCanary));
    const warmParsed = await client.parseDigest({ filePath: fixture, allowedRoots: [root] });
    assert.equal(warmParsed.cacheState, 'hit');
    assert.equal(warmParsed.sourcePasses, 0);
    assert.equal(warmParsed.parserInvocationCount, parsed.parserInvocationCount);
    const page = await client.readPage({
      filePath: fixture,
      allowedRoots: [root],
      page: { provider: 'codex', homeIdentity: 'packaged-home', sessionId: 'packaged-parser', start: 0, limit: 2 },
    });
    assert.equal(page.type, 'page_result');
    assert.equal(page.page.items.length, 2);
    assert.equal(page.page.nextStart, null);
    const pageItem = page.page.items[0] as { itemId?: string } | undefined;
    assert.ok(pageItem?.itemId);
    const field = await client.readPageField({
      filePath: fixture,
      allowedRoots: [root],
      page: { provider: 'codex', homeIdentity: 'packaged-home', sessionId: 'packaged-parser', start: 0, limit: 2 },
      field: { itemId: pageItem.itemId!, field: 'text' },
    });
    assert.equal(field.type, 'page_field_result');
    assert.equal(field.fieldFact?.type, 'field');
    assert.equal(field.fieldFact?.type === 'field' ? field.fieldFact.value : null, bodyCanary);
    assert.equal(field.cacheState, 'hit', 'field facts must use the existing normalized cache rather than rereading the descriptor');

    const giantFixture = path.join(root, 'giant.jsonl');
    fs.writeFileSync(giantFixture, `${JSON.stringify({ type: 'response_item', payload: { role: 'assistant', content: '😀'.repeat(700_000) } })}\n`);
    const giantPage = await client.readPage({
      filePath: giantFixture,
      allowedRoots: [root],
      page: { provider: 'codex', homeIdentity: 'packaged-home', sessionId: 'giant-parser', start: 0, limit: 500, maxResponseBytes: 2 * 1024 * 1024 },
    });
    assert.equal(giantPage.type, 'page_result');
    assert.ok(giantPage.page.fragments.length > 1, 'a giant field must be emitted as multiple DTO fragments');
    assert.notEqual(giantPage.page.nextStart, null, 'a giant field must continue onto a later page without duplicating its envelope');
    assert.ok(Buffer.byteLength(JSON.stringify(giantPage), 'utf8') <= 2 * 1024 * 1024, 'the complete worker result must stay below the requested cap');

    const controller = new AbortController();
    const cancelled = client.run({
      filePath: fixture,
      allowedRoots: [root],
      signal: controller.signal,
      timeoutMs: 1_000,
      testOnly: { simulateDelayMs: 200 },
    });
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(
      () => cancelled,
      (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === 'worker_cancelled',
    );
  } finally {
    await client.close();
  }

  const queueClient = new SessionTranscriptWorkerClient({ maxQueuedJobs: 1 });
  try {
    const active = queueClient.run({ filePath: fixture, allowedRoots: [root], testOnly: { simulateDelayMs: 120 } });
    const timeout = queueClient.run({ filePath: fixture, allowedRoots: [root], timeoutMs: 20 });
    await assert.rejects(
      () => timeout,
      (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === 'worker_timeout',
    );
    assert.equal((await active).sha256, createHash('sha256').update(text).digest('hex'));

    const queuedController = new AbortController();
    const nextActive = queueClient.run({ filePath: fixture, allowedRoots: [root], testOnly: { simulateDelayMs: 120 } });
    const queued = queueClient.run({ filePath: fixture, allowedRoots: [root], signal: queuedController.signal });
    queuedController.abort();
    await assert.rejects(
      () => queued,
      (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === 'worker_cancelled',
    );
    assert.equal((await nextActive).sha256, createHash('sha256').update(text).digest('hex'));
  } finally {
    await queueClient.close();
  }

  const idleClient = new SessionTranscriptWorkerClient({ idleTimeoutMs: 50 });
  try {
    const input = { filePath: fixture, allowedRoots: [root] };
    const first = await idleClient.parseDigest(input);
    const slow = idleClient.run({ ...input, testOnly: { simulateDelayMs: 150 } });
    const queued = idleClient.parseDigest(input);
    await slow;
    assert.equal((await queued).normalizedDigest, first.normalizedDigest, 'Idle retirement must not interrupt active/queued jobs');
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(idleClient.run({ ...input, signal: abort.signal }));
    await new Promise(resolve => setTimeout(resolve, 200));
    const restarted = await idleClient.parseDigest(input);
    assert.equal(restarted.cacheState, 'miss', 'Aborted navigation must not cancel idle reclamation');
    assert.equal(restarted.normalizedDigest, first.normalizedDigest);
  } finally { await idleClient.close(); }

  const allowed = path.join(root, 'allowed');
  const inside = path.join(allowed, 'folder');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(inside, { recursive: true });
  fs.mkdirSync(outside);
  const approved = path.join(inside, 'target.jsonl');
  fs.writeFileSync(approved, 'approved fixture\n');
  fs.writeFileSync(path.join(outside, 'target.jsonl'), 'outside fixture\n');
  const raceClient = new SessionTranscriptWorkerClient();
  try {
    const active = raceClient.run({ filePath: fixture, allowedRoots: [root], testOnly: { simulateDelayMs: 120 } });
    const queued = raceClient.run({ filePath: approved, allowedRoots: [allowed] });
    fs.renameSync(inside, path.join(allowed, 'original'));
    fs.symlinkSync(outside, inside, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(
      () => queued,
      (error: unknown) => error instanceof SessionTranscriptWorkerError && error.code === 'worker_file_changed',
    );
    await active;
  } finally {
    await raceClient.close();
  }
  console.log(`Session transcript worker host verification passed from ${process.cwd()} (Node ${process.version}; Electron ${process.versions.electron || 'not-present'}).`);
  if (process.env.CORTEX_SESSION_TRANSCRIPT_RESOURCE_TEST === '1') {
    await runSessionTranscriptWorkerResourceVerification();
  }
} finally {
  if (previousParserOracle === undefined) delete process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE;
  else process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE = previousParserOracle;
  fs.rmSync(root, { recursive: true, force: true });
}

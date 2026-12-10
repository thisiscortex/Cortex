import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __setReceiptDirectoryForTest } from '../lib/child-turn/receipts';
import { DELEGATION_LIMITS } from '../lib/session-delegation/limits';
import { __resetDelegationSlotsForTest, acquireDelegationSlot, delegationSlotStats, SlotAbortedError } from '../lib/session-delegation/slots';
import {
  __resetSessionDelegationForTest,
  __simulateSessionDelegationRestartForTest,
  __setSessionDelegationRunnerForTest,
  cancelDelegation,
  readDelegation,
  SessionDelegationError,
  startDelegation,
  waitDelegation,
  type SessionDelegationAuthority,
} from '../lib/session-delegation/service';
import type { DelegationTaskInput } from '../lib/session-delegation/types';
import { sessionTurnOwner, tryAcquireSessionTurn } from '../lib/session-turn-gate';

const receiptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-delegation-receipts-'));
__setReceiptDirectoryForTest(receiptDir);
let active = true;
let approvals: string[] = [];
const authority: SessionDelegationAuthority = {
  sessionId: 'parent-session', turnId: 'parent-turn', origin: 'http://127.0.0.1:3101', cwd: '/tmp/delegation-project',
  permissionMode: 'default', isActive: () => active,
  approve: async (request) => { approvals.push(request.command || ''); return 'allow'; },
};
const task = (id: string, provider: DelegationTaskInput['provider'], access: DelegationTaskInput['access'] = 'read'): DelegationTaskInput => ({
  id, provider, access, prompt: `Complete ${id}`,
});
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('cancelled')); }, { once: true });
});

async function complete(batchId: string) {
  for (let i = 0; i < 20; i += 1) {
    const current = await waitDelegation(authority, batchId, 100);
    if (['succeeded', 'partial', 'failed', 'cancelled'].includes(current.batch.state)) return current.batch;
  }
  throw new Error('Delegation verifier timed out.');
}

__resetSessionDelegationForTest();
const delegatedLease = tryAcquireSessionTurn('claude', 'draft:delegation:fixture', 'delegated-owner');
assert.ok(delegatedLease);
assert.equal(delegatedLease.moveTo('delegated-canonical'), true);
assert.equal(sessionTurnOwner('claude', 'draft:delegation:fixture'), null);
assert.equal(sessionTurnOwner('claude', 'delegated-canonical')?.ownerId, 'delegated-owner');
const occupiedLease = tryAcquireSessionTurn('claude', 'occupied-canonical', 'occupied-owner');
assert.ok(occupiedLease);
assert.equal(delegatedLease.moveTo('occupied-canonical'), false, 'canonical collision fails closed');
delegatedLease.release(); occupiedLease.release();

let activeReads = 0; let maxReads = 0; let readsDone = 0; let writeStartedAfterReads = false;
__setSessionDelegationRunnerForTest(async (input, { signal }) => {
  if (input.access === 'read') {
    activeReads += 1; maxReads = Math.max(maxReads, activeReads);
    await sleep(25, signal); activeReads -= 1; readsDone += 1;
  } else {
    writeStartedAfterReads = readsDone === 2;
    await sleep(5, signal);
  }
  return { slug: 'project', sessionId: `child-${input.id}`, reply: `answer-${input.id}` };
});
const started = startDelegation(authority, 'batch-parallel-001', [task('read-a', 'claude'), task('read-b', 'antigravity'), task('write-c', 'codex', 'write')]);
assert.equal(started.batch.state, 'awaiting_approval');
const done = await complete(started.batch.id);
assert.equal(done.state, 'succeeded');
assert.equal(maxReads, 2, 'read tasks run concurrently');
assert.equal(writeStartedAfterReads, true, 'write lane starts after reads and is serialized');
assert.equal(approvals.length, 1, 'one mandatory approval covers the batch');
const read = readDelegation(authority, started.batch.id).batch;
assert.deepEqual(read.tasks.map((item) => item.answer), ['answer-read-a', 'answer-read-b', 'answer-write-c']);
assert.deepEqual(read.tasks.map((item) => item.session?.sessionId), ['child-read-a', 'child-read-b', 'child-write-c']);

const replay = startDelegation(authority, 'batch-parallel-001', [task('read-a', 'claude'), task('read-b', 'antigravity'), task('write-c', 'codex', 'write')]);
assert.equal(replay.reused, true);
assert.equal(replay.batch.id, started.batch.id);
assert.throws(() => startDelegation(authority, 'batch-parallel-001', [task('changed', 'claude')]),
  (error: unknown) => error instanceof SessionDelegationError && error.code === 'idempotency_conflict');

__setSessionDelegationRunnerForTest(async (input) => {
  if (input.id === 'bad') throw Object.assign(new Error('bounded failure'), { code: 'fixture_failed' });
  return { slug: 'project', sessionId: `child-${input.id}`, reply: 'x'.repeat(20_000) };
});
const partial = startDelegation(authority, 'batch-partial-001', [task('good', 'claude'), task('bad', 'codex')]);
assert.equal((await complete(partial.batch.id)).state, 'partial');
const partialRead = readDelegation(authority, partial.batch.id).batch;
assert.equal(partialRead.tasks[0].answer?.length, 16_000, 'answers are bounded');
assert.equal(partialRead.tasks[1].code, 'fixture_failed');

__setSessionDelegationRunnerForTest(async (input, { signal }) => {
  await sleep(2_000, signal);
  return { slug: 'project', sessionId: `child-${input.id}`, reply: 'late' };
});
const cancelling = startDelegation(authority, 'batch-cancel-001', [task('slow-a', 'claude'), task('slow-b', 'codex')]);
await sleep(10);
cancelDelegation(authority, cancelling.batch.id, 'slow-a');
for (let i = 0; i < 20 && readDelegation(authority, cancelling.batch.id).batch.tasks[0].state !== 'cancelled'; i += 1) await sleep(10);
assert.equal(readDelegation(authority, cancelling.batch.id).batch.tasks[0].state, 'cancelled');
cancelDelegation(authority, cancelling.batch.id);
assert.equal((await complete(cancelling.batch.id)).state, 'cancelled');

let allowPending!: () => void;
const pendingApproval = new Promise<void>((resolve) => { allowPending = resolve; });
const delayedAuthority: SessionDelegationAuthority = {
  ...authority,
  sessionId: 'delayed-parent',
  approve: async () => { await pendingApproval; return 'allow'; },
};
__setSessionDelegationRunnerForTest(async (input) => ({ slug: 'project', sessionId: `child-${input.id}`, reply: 'done' }));
const pending = startDelegation(delayedAuthority, 'batch-pending-001', [task('cancel-before-allow', 'claude'), task('still-run', 'codex')]);
const pendingCancelled = cancelDelegation(delayedAuthority, pending.batch.id, 'cancel-before-allow').batch;
assert.equal(pendingCancelled.state, 'awaiting_approval');
allowPending();
for (let i = 0; i < 20; i += 1) {
  const state = readDelegation(delayedAuthority, pending.batch.id).batch.state;
  if (['partial', 'failed', 'succeeded', 'cancelled'].includes(state)) break;
  await sleep(10);
}
assert.equal(readDelegation(delayedAuthority, pending.batch.id).batch.state, 'partial');

const other = { ...authority, sessionId: 'other-session' };
assert.throws(() => readDelegation(other, started.batch.id),
  (error: unknown) => error instanceof SessionDelegationError && error.code === 'operation_unavailable');
active = false;
assert.throws(() => startDelegation(authority, 'batch-inactive-001', [task('x', 'claude')]),
  (error: unknown) => error instanceof SessionDelegationError && error.code === 'turn_ended');


active = true; // the earlier section ended with an inactive parent turn

// ---- Limits: up to ten tasks, three provider processes at a time.
{
  // Each start gets its own parent turn so the per-tree task budget (tested separately) is not shared.
  let turnCounter = 0;
  const freshTurn = (): SessionDelegationAuthority => ({ ...authority, turnId: `turn-limits-${turnCounter += 1}` });
  assert.equal(DELEGATION_LIMITS.maxTasksPerBatch, 10);
  assert.equal(DELEGATION_LIMITS.maxConcurrentPerLevel, 3);
  const schema = fs.readFileSync(new URL('../scripts/cortex-mcp/session-delegation-tools.mjs', import.meta.url), 'utf8');
  assert.equal(Number(/tasks: \{ type: 'array', minItems: 1, maxItems: (\d+)/.exec(schema)?.[1]), DELEGATION_LIMITS.maxTasksPerBatch, 'MCP schema matches the task limit');
  const many = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => task(`${prefix}-${index}`, index % 2 ? 'codex' : 'antigravity'));
  assert.throws(() => startDelegation(freshTurn(), 'limit-eleven-001', many(11, 'e')),
    (error: unknown) => error instanceof SessionDelegationError && error.code === 'invalid_arguments');

  let running = 0; let peak = 0; const startedOrder: string[] = [];
  __setSessionDelegationRunnerForTest(async (input, { signal }) => {
    running += 1; peak = Math.max(peak, running); startedOrder.push(input.id);
    try { await sleep(30, signal); } finally { running -= 1; }
    return { slug: 'project', sessionId: `child-${input.id}`, reply: `answer-${input.id}` };
  });
  const ten = startDelegation(freshTurn(), 'limit-ten-0001', many(10, 'ten'));
  assert.equal(ten.batch.tasks.length, 10, 'ten tasks are accepted');
  const tenDone = await (async () => { for (let i = 0; i < 100; i += 1) { const b = (await waitDelegation(authority, ten.batch.id, 100)).batch; if (b.state === 'succeeded') return b; } throw new Error('ten-task batch timed out'); })();
  assert.equal(tenDone.tasks.length, 10);
  assert.equal(peak, 3, 'never more than three provider processes at once, and three are used');
  assert.deepEqual(startedOrder, many(10, 'ten').map((item) => item.id), 'queued tasks start in order');
  assert.deepEqual(delegationSlotStats(1), { active: 0, waiting: 0, limit: 3 }, 'all slots are released');

  // A queued task can be cancelled and never runs.
  const ran: string[] = [];
  __setSessionDelegationRunnerForTest(async (input, { signal }) => { ran.push(input.id); await sleep(150, signal); return { slug: 'project', sessionId: `child-${input.id}`, reply: 'ok' }; });
  const queued = startDelegation(freshTurn(), 'limit-queue-0001', many(5, 'q'));
  await sleep(40);
  const view = readDelegation(authority, queued.batch.id).batch;
  assert.deepEqual(view.tasks.map((item) => item.state), ['running', 'running', 'running', 'queued', 'queued']);
  cancelDelegation(authority, queued.batch.id, 'q-4');
  await sleep(300);
  const after = readDelegation(authority, queued.batch.id).batch;
  assert.equal(after.tasks[4].state, 'cancelled');
  assert.equal(ran.includes('q-4'), false, 'a cancelled queued task never starts');
  assert.equal(after.tasks[3].state, 'succeeded', 'the other queued task still runs');
  assert.equal(after.state, 'partial');

  // Cancelling the whole batch frees queued tasks too.
  const whole = startDelegation(freshTurn(), 'limit-cancel-all-001', many(6, 'w'));
  await sleep(30);
  cancelDelegation(authority, whole.batch.id);
  await sleep(250);
  const wholeView = readDelegation(authority, whole.batch.id).batch;
  assert.equal(wholeView.state, 'cancelled');
  assert.deepEqual(delegationSlotStats(1), { active: 0, waiting: 0, limit: 3 });

  // Answers: a whole read stays inside one response; one task can be read whole.
  const accented = 'Étéàèôûîç Ünïcödé '.repeat(900).slice(0, 16_000);
  __setSessionDelegationRunnerForTest(async (input) => ({ slug: 'project', sessionId: `child-${input.id}`, reply: input.id === 'big-0' ? accented : 'x'.repeat(20_000) }));
  const big = startDelegation(freshTurn(), 'limit-big-0001', many(10, 'big'));
  for (let i = 0; i < 100 && readDelegation(authority, big.batch.id).batch.state !== 'succeeded'; i += 1) await sleep(10);
  const bigRead = readDelegation(authority, big.batch.id);
  assert.ok(Buffer.byteLength(JSON.stringify({ ok: true, ...bigRead })) < DELEGATION_LIMITS.maxResponseBytes, 'ten full answers fit one MCP response');
  assert.ok(bigRead.batch.tasks.every((item) => item.answerTruncated === true), 'every answer was cut to its share');
  assert.ok(!bigRead.batch.tasks[0].answer!.includes('\uFFFD'), 'cutting never splits a multi-byte character');
  const whole0 = readDelegation(authority, big.batch.id, 'big-0').batch;
  assert.equal(whole0.tasks[0].answer, accented, 'one task reads whole');
  assert.equal(whole0.tasks[0].answerTruncated, undefined);
  assert.equal(whole0.tasks[1].answer, undefined, 'other tasks carry no answer in a single-task read');
  assert.throws(() => readDelegation(authority, big.batch.id, 'missing'), (error: unknown) => error instanceof SessionDelegationError && error.code === 'task_not_found');
  const fewRead = readDelegation(authority, partial.batch.id).batch;
  assert.equal(fewRead.tasks[0].answerTruncated, undefined, 'a small batch is not truncated');
}

// A task whose parent turn ended while it waited for a slot says so instead of claiming it was cancelled.
{
  let parentActive = true;
  const fading: SessionDelegationAuthority = { ...authority, sessionId: 'fading-parent', turnId: 'turn-fading', isActive: () => parentActive };
  __setSessionDelegationRunnerForTest(async (input, { signal }) => { await sleep(60, signal); return { slug: 'project', sessionId: `child-${input.id}`, reply: 'ok' }; });
  const queuedBehind = startDelegation(fading, 'fading-request-0001', [task('f1', 'codex'), task('f2', 'codex'), task('f3', 'codex'), task('f4', 'codex')]);
  await sleep(20);
  parentActive = false;
  await sleep(200);
  const view = readDelegation(fading, queuedBehind.batch.id).batch;
  const last = view.tasks[3];
  assert.equal(last.state, 'cancelled');
  assert.equal(last.code === 'parent_turn_inactive' || last.code === 'delegation_cancelled', true, 'the cause is recorded');
  assert.equal(view.tasks.some((item) => item.state === 'succeeded' && item.id === 'f4'), false, 'a task never starts for an ended parent');
  parentActive = true;
}

// ---- Slots: per-level pools, FIFO, abort while waiting.
{
  __resetDelegationSlotsForTest();
  const controller = new AbortController();
  const held = await Promise.all([1, 2, 3].map(() => acquireDelegationSlot(1, controller.signal)));
  assert.deepEqual(delegationSlotStats(1), { active: 3, waiting: 0, limit: 3 });
  const order: number[] = [];
  const waiting = [4, 5].map((n) => acquireDelegationSlot(1, controller.signal).then((release) => { order.push(n); return release; }));
  assert.equal(delegationSlotStats(1).waiting, 2);
  const otherLevel = await acquireDelegationSlot(2, controller.signal);
  assert.equal(delegationSlotStats(2).active, 1, 'level 2 has its own pool, so a level-1 task waiting on level-2 work cannot deadlock');
  otherLevel();
  const aborter = new AbortController();
  const aborted = acquireDelegationSlot(1, aborter.signal);
  aborter.abort();
  await assert.rejects(aborted, (error: unknown) => error instanceof SlotAbortedError);
  assert.equal(delegationSlotStats(1).waiting, 2, 'an aborted waiter leaves the queue');
  held[0](); held[0]();
  const released = await waiting[0];
  assert.deepEqual(order, [4], 'a double release frees one slot only; waiters go first-in first-out');
  held[1](); held[2]();
  (await waiting[1])(); released();
  assert.deepEqual(delegationSlotStats(1), { active: 0, waiting: 0, limit: 3 });
  __resetDelegationSlotsForTest();
}

// ---- Depth and tree budget.
{
  __setSessionDelegationRunnerForTest(async (input) => ({ slug: 'project', sessionId: `child-${input.id}`, reply: 'ok' }));
  const level = (depth: number, sessionId: string): SessionDelegationAuthority => ({ ...authority, sessionId, turnId: `turn-${sessionId}`, rootTurnId: 'tree-root', depth });
  assert.throws(() => startDelegation(level(DELEGATION_LIMITS.maxDepth, 'deep'), 'depth-deep-0001', [task('d', 'codex')]),
    (error: unknown) => error instanceof SessionDelegationError && error.code === 'delegation_depth_exceeded');
  const sub = startDelegation(level(1, 'sub-agent'), 'depth-sub-00001', [task('s', 'codex')]);
  assert.equal(sub.batch.tasks.length, 1, 'a level-1 subagent may delegate once more');
  let started = 1; let index = 0;
  while (started + 10 <= DELEGATION_LIMITS.maxTasksPerTree) {
    startDelegation(level(0, 'tree-parent'), `depth-fill-${index += 1}-pad`, Array.from({ length: 10 }, (_, n) => task(`f${index}-${n}`, 'codex'))); started += 10;
  }
  assert.throws(() => startDelegation(level(1, 'tree-child'), 'depth-over-00001', Array.from({ length: DELEGATION_LIMITS.maxTasksPerTree - started + 1 }, (_, n) => task(`o${n}`, 'codex'))),
    (error: unknown) => error instanceof SessionDelegationError && error.code === 'delegation_tree_budget_exceeded');
  startDelegation(level(0, 'other-tree'), 'depth-other-0001', [task('t', 'codex')]); // another parent turn is unaffected
  await sleep(100);
}

// ---- Receipts survive a restart; in-flight work does not pretend to have finished.
{
  __resetSessionDelegationForTest();
  __resetDelegationSlotsForTest();
  __setSessionDelegationRunnerForTest(async (input) => ({ slug: 'project', sessionId: `child-${input.id}`, reply: `durable-${input.id}` }));
  const marker = 'SECRET-PROMPT-MARKER-4711';
  const stored = startDelegation({ ...authority, turnId: 'turn-durable-1' }, 'durable-request-01', [{ ...task('keep-a', 'claude'), prompt: marker }, task('keep-b', 'codex')]);
  const finished = await complete(stored.batch.id);
  assert.equal(finished.state, 'succeeded');

  let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
  __setSessionDelegationRunnerForTest(async (input) => { await gate; return { slug: 'project', sessionId: `child-${input.id}`, reply: 'late' }; });
  const inflight = startDelegation(authority, 'durable-inflight-01', [task('hang-a', 'claude'), task('hang-b', 'codex')]);
  await sleep(40);
  assert.equal(readDelegation(authority, inflight.batch.id).batch.state, 'running');

  __simulateSessionDelegationRestartForTest();
  const file = path.join(receiptDir, 'delegation-batches.json');
  assert.ok(fs.existsSync(file), 'receipts are written to disk');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'receipts are private');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(marker), 'prompts are never stored');

  const restored = readDelegation(authority, stored.batch.id).batch;
  assert.equal(restored.state, 'succeeded');
  assert.deepEqual(restored.tasks.map((item) => item.answer), ['durable-keep-a', 'durable-keep-b'], 'a finished receipt reads back after restart');
  assert.deepEqual(restored.tasks.map((item) => item.session?.sessionId), ['child-keep-a', 'child-keep-b']);

  const interrupted = readDelegation(authority, inflight.batch.id).batch;
  assert.equal(interrupted.state, 'failed', 'a batch that was running is never revived as running or succeeded');
  assert.ok(interrupted.tasks.every((item) => item.state === 'failed' && item.code === 'host_restarted'));
  assert.equal(interrupted.code, 'host_restarted');

  const replay = startDelegation(authority, 'durable-request-01', [{ ...task('keep-a', 'claude'), prompt: marker }, task('keep-b', 'codex')]);
  assert.equal(replay.reused, true, 'the same request id is still answered from the receipt, not run again');
  assert.equal(replay.batch.id, stored.batch.id);
  assert.throws(() => startDelegation(authority, 'durable-request-01', [task('different', 'claude')]),
    (error: unknown) => error instanceof SessionDelegationError && error.code === 'idempotency_conflict');
  const replayInterrupted = startDelegation(authority, 'durable-inflight-01', [task('hang-a', 'claude'), task('hang-b', 'codex')]);
  assert.equal(replayInterrupted.reused, true, 'an interrupted request is not silently started again');
  assert.equal(replayInterrupted.batch.state, 'failed');
  assert.throws(() => readDelegation({ ...authority, sessionId: 'someone-else' }, stored.batch.id),
    (error: unknown) => error instanceof SessionDelegationError && error.code === 'operation_unavailable');
  release(); await sleep(30);

  // A corrupt file is set aside and the store starts empty.
  fs.writeFileSync(file, '{ not json');
  __resetSessionDelegationForTest(); globalThis.__cortexSessionDelegationRestored = false;
  assert.throws(() => readDelegation(authority, stored.batch.id), (error: unknown) => error instanceof SessionDelegationError && error.code === 'operation_unavailable');
  assert.ok(fs.readdirSync(receiptDir).some((name) => name.startsWith('delegation-batches.json.corrupt-')), 'a corrupt receipt file is kept aside');
}

__setReceiptDirectoryForTest(undefined);
fs.rmSync(receiptDir, { recursive: true, force: true });

__resetSessionDelegationForTest();
console.log('session delegation verification passed');

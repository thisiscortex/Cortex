#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CODEX_THREAD_WRITER_CONFLICT_CODE,
  CODEX_THREAD_WRITER_CONFLICT_MESSAGE,
  disposeAppServerPool,
  runAppServerCompaction,
  runAppServerGoalOperation,
  runAppServerThreadNameOperation,
  runAppServerTurn,
} from '../lib/engines/codex-app-server';
import { heldCodexThreadIds, setHeldCodexThreadTimingForTests, touchHeldCodexThread } from '../lib/engines/codex-held-threads';
import { CODEX_HOME_DIR } from '../lib/paths';

interface FixtureEvent {
  event: string;
  pid: number;
  threadId?: string;
  token?: string;
  codexHome?: string | null;
  codexHomeKeys?: string[];
  params?: Record<string, unknown>;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-writer-lifecycle-'));
const fakeCodex = path.join(tempDir, 'fake-codex');
const lifecycleLog = path.join(tempDir, 'lifecycle.ndjson');
const writerLock = path.join(tempDir, 'writer.lock');

fs.writeFileSync(fakeCodex, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const lifecycleLog = process.env.LIFECYCLE_LOG;
const writerLock = process.env.WRITER_LOCK;
const token = process.env.ROTATING_TOKEN || '';
const ownedLocks = new Set();
const ownedThreads = new Set();
let stopping = false;
let turnCount = 0;
// The default thread keeps the historical lock path; other threads get their own.
const lockFor = (threadId) => threadId === 'durable-thread' ? writerLock : writerLock + '.' + threadId;
const log = (event, fields = {}) => fs.appendFileSync(
  lifecycleLog,
  JSON.stringify({
    event,
    pid: process.pid,
    token,
    codexHome: process.env.CODEX_HOME ?? null,
    codexHomeKeys: Object.keys(process.env).filter((key) => key.toUpperCase() === 'CODEX_HOME'),
    ...fields,
  }) + '\\n',
);
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const conflict = (message, threadId) => {
  log('writer_conflict', { threadId });
  send({
    id: message.id,
    error: { code: -32603, message: 'thread-store conflict: thread ' + threadId + ' already has an active writer' },
  });
};
const acquireWriter = (message, threadId) => {
  if (ownedThreads.has(threadId)) {
    // Codex answers a resume of a thread this process already has loaded.
    log('thread_resume_loaded', { threadId });
    return send({ id: message.id, result: { thread: { id: threadId } } });
  }
  const lock = lockFor(threadId);
  if (fs.existsSync(lock)) return conflict(message, threadId);
  fs.writeFileSync(lock, String(process.pid));
  ownedLocks.add(lock);
  ownedThreads.add(threadId);
  log('writer_acquired', { threadId });
  send({ id: message.id, result: { thread: { id: threadId } } });
};

process.on('SIGTERM', () => {
  if (stopping) return;
  stopping = true;
  log('sigterm');
  setTimeout(() => {
    for (const lock of ownedLocks) {
      if (fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock);
    }
    log('terminated');
    process.exit(0);
  }, 75);
});

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    log('initialized');
    return send({ id: message.id, result: {} });
  }
  if (message.method === 'thread/start') {
    const threadId = process.env.THREAD_ID || 'durable-thread';
    log('thread_start', { threadId, params: message.params });
    return acquireWriter(message, threadId);
  }
  if (message.method === 'thread/backgroundTerminals/list') {
    log('terminals_listed', { threadId: message.params.threadId });
    if (process.env.LIST_MODE === 'hang') return;
    if (process.env.LIST_MODE === 'error') {
      return send({ id: message.id, error: { code: -32603, message: 'list failed' } });
    }
    const file = process.env.TERMINALS_FILE;
    const count = file && fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) || 0 : 0;
    return send({ id: message.id, result: { data: Array.from({ length: count }, (_, index) => ({
      itemId: 'exec-' + index, processId: String(1000 + index), command: 'sleep 60', cwd: process.cwd(),
    })), nextCursor: null } });
  }
  if (message.method === 'turn/interrupt') {
    log('turn_interrupted', { threadId: message.params.threadId });
    send({ id: message.id, result: {} });
    return send({ method: 'turn/completed', params: { turn: { id: message.params.turnId, status: 'interrupted' } } });
  }
  if (message.method === 'thread/goal/get') {
    log('goal_get', { threadId: message.params.threadId });
    return send({ id: message.id, result: { goal: null } });
  }
  if (message.method === 'thread/name/set') {
    log('name_set', { threadId: message.params.threadId });
    return send({ id: message.id, result: {} });
  }
  if (message.method === 'thread/compact/start') {
    const threadId = message.params.threadId;
    const turnId = 'compact-' + process.pid;
    log('compact_started', { threadId });
    send({ id: message.id, result: {} });
    send({ method: 'turn/started', params: { threadId, turn: { id: turnId } } });
    return send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
  }
  if (message.method === 'thread/resume') {
    const threadId = message.params.threadId;
    log('thread_resume', { threadId, params: message.params });
    if (process.env.FORCE_WRITER_CONFLICT === '1') return conflict(message, threadId);
    return acquireWriter(message, threadId);
  }
  if (message.method === 'thread/inject_items') {
    log('thread_items_injected', { threadId: message.params.threadId });
    return send({ id: message.id, result: {} });
  }
  if (message.method === 'turn/start') {
    turnCount += 1;
    const turnId = 'turn-' + process.pid + '-' + turnCount;
    log('turn_started', { threadId: message.params.threadId, params: message.params });
    if (process.env.REJECT_FAST_TIER === '1') {
      return send({ id: message.id, error: { code: -32602, message: 'unsupported service tier' } });
    }
    send({ id: message.id, result: { turn: { id: turnId } } });
    if (process.env.HANG_TURN === '1') return;
    const finishParent = () => {
      send({ method: 'item/completed', params: { item: {
        type: 'agentMessage', phase: 'final_answer', text: 'reply from ' + token,
      } } });
      send({ method: 'turn/completed', params: { turn: { id: turnId, status: 'completed' } } });
    };
    if (process.env.EMIT_CHILD_COMPLETION === '1') {
      setTimeout(() => {
        send({ method: 'item/started', params: { threadId: 'child-thread', turnId: 'child-turn', item: { type: 'agentMessage' } } });
        send({ method: 'item/agentMessage/delta', params: { threadId: 'child-thread', turnId: 'child-turn', delta: 'child output must stay in its drawer' } });
        send({ method: 'item/completed', params: { threadId: 'child-thread', turnId: 'child-turn', item: {
          type: 'agentMessage', phase: 'final_answer', text: 'child output must stay in its drawer',
        } } });
        send({ method: 'turn/completed', params: { turn: { id: 'child-turn', status: 'completed' } } });
        setTimeout(finishParent, 25);
      }, 5);
    } else finishParent();
  }
});
`, { mode: 0o700 });

function fixtureEvents(): FixtureEvent[] {
  if (!fs.existsSync(lifecycleLog)) return [];
  return fs.readFileSync(lifecycleLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FixtureEvent);
}

function pidAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean, message: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function writerPid(threadId: string, token?: string): number | undefined {
  return fixtureEvents().find((event) => event.event === 'writer_acquired' && event.threadId === threadId
    && (token === undefined || event.token === token))?.pid;
}

function terminated(pid: number | undefined): boolean {
  return fixtureEvents().some((event) => event.event === 'terminated' && event.pid === pid);
}

function threadLock(threadId: string): string {
  return `${writerLock}.${threadId}`;
}

function setTerminals(threadId: string, count: number): string {
  const file = path.join(tempDir, `terminals-${threadId}`);
  fs.writeFileSync(file, String(count));
  return file;
}

/** Env for a thread whose turns leave `count` background terminals running. */
function heldEnv(threadId: string, token: string, count = 1, extra: Record<string, string> = {}): Record<string, string> {
  return { ...baseEnv(token), THREAD_ID: threadId, TERMINALS_FILE: setTerminals(threadId, count), ...extra };
}

function baseEnv(token: string): Record<string, string> {
  return {
    LIFECYCLE_LOG: lifecycleLog,
    WRITER_LOCK: writerLock,
    ROTATING_TOKEN: token,
  };
}

try {
  if (process.platform === 'win32') {
    console.log('Codex app-server writer lifecycle verifier skipped on Windows.');
    process.exit(0);
  }

  let acceptedTurns = 0;
  const firstDeltas: string[] = [];
  const firstEvents: unknown[] = [];
  const first = await runAppServerTurn({
    binPath: fakeCodex,
    cwd: tempDir,
    prompt: 'first durable turn',
    fastMode: { provider: 'codex', serviceTier: 'provider-priority' },
    env: { ...baseEnv('token-a'), EMIT_CHILD_COMPLETION: '1' },
    onDelta: (text) => { firstDeltas.push(text); },
    onEvent: (event) => { firstEvents.push(event); },
    onProviderTurnStarted: () => { acceptedTurns += 1; },
  });
  assert.equal(first.sessionId, 'durable-thread');
  assert.equal(first.reply, 'reply from token-a');
  assert.equal(acceptedTurns, 1, 'a child completion must not settle or interrupt the parent turn');
  assert.deepEqual(firstDeltas, [], 'child message deltas must not leak into the parent stream');
  assert.deepEqual(firstEvents, [], 'child message boundaries must not leak into the parent stream');
  assert.equal(fs.existsSync(writerLock), false, 'a durable success must resolve only after releasing the writer');

  const second = await runAppServerTurn({
    binPath: fakeCodex,
    cwd: tempDir,
    sessionId: first.sessionId,
    prompt: 'second durable turn',
    fastMode: { provider: 'codex', serviceTier: 'default' },
    env: baseEnv('token-b'),
    onProviderTurnStarted: () => { acceptedTurns += 1; },
  });
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.reply, 'reply from token-b');
  assert.equal(acceptedTurns, 2);
  assert.equal(fs.existsSync(writerLock), false, 'a resumed success must also await writer release');

  for (const [provider, token] of [['meta', 'token-meta']] as const) {
    const isolated = await runAppServerTurn({
      provider,
      binPath: fakeCodex,
      cwd: tempDir,
      prompt: `${provider} isolation turn`,
      fastMode: { provider: 'codex', serviceTier: 'must-not-leak' },
      env: baseEnv(token),
    });
    assert.equal(isolated.reply, `reply from ${token}`);
    assert.equal(fs.existsSync(writerLock), false, `${provider} success must release its writer`);
  }

  const successEvents = fixtureEvents();
  const acquired = successEvents.filter((event) => event.event === 'writer_acquired');
  assert.equal(acquired.length, 3);
  assert.equal(new Set(acquired.map((event) => event.pid)).size, 3, 'token-varying durable turns must not share a process');
  for (const event of acquired) {
    assert.equal(
      successEvents.some((candidate) => candidate.event === 'terminated' && candidate.pid === event.pid),
      true,
      `durable process ${event.pid} must terminate before its call resolves`,
    );
  }
  const turnFor = (token: string) => successEvents.find((event) => event.event === 'turn_started' && event.token === token);
  assert.equal(turnFor('token-a')?.params?.serviceTierForTurn, 'provider-priority', 'Fast On must use exact provider tier');
  assert.equal(turnFor('token-b')?.params?.serviceTierForTurn, 'default', 'Fast Off must explicitly request Standard');
  for (const token of ['token-meta']) {
    assert.equal(Object.prototype.hasOwnProperty.call(turnFor(token)?.params || {}, 'serviceTierForTurn'), false,
      `${token} must not inherit native Codex Fast mode`);
  }
  for (const event of successEvents.filter((candidate) => candidate.event === 'thread_start' || candidate.event === 'thread_resume')) {
    assert.equal(Object.prototype.hasOwnProperty.call(event.params || {}, 'serviceTierForTurn'), false,
      'Fast tier must exist only on turn/start');
  }

  const eventsBeforeTierRejection = fixtureEvents().length;
  await assert.rejects(
    runAppServerTurn({
      binPath: fakeCodex,
      cwd: tempDir,
      prompt: 'rejected Fast tier',
      fastMode: { provider: 'codex', serviceTier: 'rejected-priority' },
      env: { ...baseEnv('token-tier-rejected'), REJECT_FAST_TIER: '1' },
    }),
    /unsupported service tier/,
  );
  const tierRejectionEvents = fixtureEvents().slice(eventsBeforeTierRejection);
  const rejectedStarts = tierRejectionEvents.filter((event) => event.event === 'turn_started');
  assert.equal(rejectedStarts.length, 1, 'tier rejection must not retry a Standard turn');
  assert.equal(rejectedStarts[0]?.params?.serviceTierForTurn, 'rejected-priority');
  assert.equal(fs.existsSync(writerLock), false, 'tier rejection must release its writer');

  let conflictTurnStarted = false;
  const eventsBeforeConflict = fixtureEvents().length;
  await assert.rejects(
    runAppServerTurn({
      binPath: fakeCodex,
      cwd: tempDir,
      sessionId: first.sessionId,
      prompt: 'conflicting resume',
      env: { ...baseEnv('token-c'), FORCE_WRITER_CONFLICT: '1' },
      onProviderTurnStarted: () => { conflictTurnStarted = true; },
    }),
    (error: unknown) => {
      const typed = error as Error & { status?: number; code?: string };
      assert.equal(typed.status, 409);
      assert.equal(typed.code, CODEX_THREAD_WRITER_CONFLICT_CODE);
      assert.equal(typed.message, CODEX_THREAD_WRITER_CONFLICT_MESSAGE);
      return true;
    },
  );
  assert.equal(conflictTurnStarted, false, 'a resume conflict must not be reported as an accepted provider turn');
  const conflictEvents = fixtureEvents().slice(eventsBeforeConflict);
  assert.equal(conflictEvents.filter((event) => event.event === 'thread_resume').length, 1, 'writer conflicts must not retry');
  const conflictPid = conflictEvents.find((event) => event.event === 'writer_conflict')?.pid;
  assert.ok(conflictPid);
  assert.equal(
    conflictEvents.some((event) => event.event === 'terminated' && event.pid === conflictPid),
    true,
    'writer-conflict rejection must wait for the failed client to terminate',
  );


  // ---- Background terminals: a durable process is held while they run. ----
  // The production list timeout: a loaded machine can answer a poll after 300 ms,
  // which would release a holder as list_failed and flake the eviction case.
  setHeldCodexThreadTimingForTests({ pollMs: 50, maxHoldMs: 60_000, maxHeld: 4, listTimeoutMs: 2_000 });

  // 2. Terminals keep the process (and its writer) after the turn resolves.
  const heldA = heldEnv('held-a', 'token-held-a');
  const heldFirst = await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'start a background terminal', env: heldA });
  assert.equal(heldFirst.sessionId, 'held-a');
  const heldPid = writerPid('held-a');
  assert.ok(pidAlive(heldPid), 'a turn that leaves background terminals must keep its process');
  assert.equal(fs.existsSync(threadLock('held-a')), true, 'the held process keeps the writer');
  assert.deepEqual(heldCodexThreadIds(), ['held-a']);

  // 3. The next turn on the thread reuses the held process: no second writer.
  const heldSecond = await runAppServerTurn({
    binPath: fakeCodex, cwd: tempDir, sessionId: 'held-a', prompt: 'second turn while held', env: heldA,
  });
  assert.equal(heldSecond.reply, 'reply from token-held-a');
  const heldTurns = fixtureEvents().filter((event) => event.event === 'turn_started' && event.threadId === 'held-a');
  assert.equal(heldTurns.length, 2);
  assert.deepEqual(new Set(heldTurns.map((event) => event.pid)), new Set([heldPid]), 'a held thread must reuse its process');
  assert.equal(fixtureEvents().some((event) => event.event === 'writer_conflict' && event.threadId === 'held-a'), false);
  assert.ok(pidAlive(heldPid), 'terminals still running keep the process after the reused turn');

  // 9. Thread operations borrow the held process and do not close it.
  assert.equal(await runAppServerGoalOperation({
    binPath: fakeCodex, cwd: tempDir, operation: { kind: 'get', threadId: 'held-a' }, env: heldA,
  }), null);
  await runAppServerThreadNameOperation({ binPath: fakeCodex, cwd: tempDir, threadId: 'held-a', name: 'Renamed', env: heldA });
  const compacted = await runAppServerCompaction({ binPath: fakeCodex, cwd: tempDir, sessionId: 'held-a', env: heldA });
  assert.equal(compacted.sessionId, 'held-a');
  for (const event of ['goal_get', 'name_set', 'compact_started']) {
    const served = fixtureEvents().filter((candidate) => candidate.event === event && candidate.threadId === 'held-a');
    assert.deepEqual(served.map((candidate) => candidate.pid), [heldPid], `${event} must run on the held process`);
  }
  assert.equal(fixtureEvents().some((event) => event.token === 'token-op'), false, 'an operation on a held thread must not spawn');
  assert.ok(pidAlive(heldPid), 'a borrowed held process must survive the operation');
  assert.deepEqual(heldCodexThreadIds(), ['held-a']);

  // ...and the poll releases it once the terminals are gone.
  setTerminals('held-a', 0);
  await waitFor(() => terminated(heldPid), 'held process terminates when its terminals finish');
  assert.equal(fs.existsSync(threadLock('held-a')), false, 'release frees the writer');
  assert.deepEqual(heldCodexThreadIds(), []);

  // 4. A turn with different spawn options terminates the holder first.
  await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'hold b', env: heldEnv('held-b', 'token-b1') });
  const heldBPid = writerPid('held-b', 'token-b1');
  assert.ok(pidAlive(heldBPid));
  const rotated = await runAppServerTurn({
    binPath: fakeCodex, cwd: tempDir, sessionId: 'held-b', prompt: 'rotated token', env: heldEnv('held-b', 'token-b2', 0),
  });
  assert.equal(rotated.reply, 'reply from token-b2');
  const rotatedPid = writerPid('held-b', 'token-b2');
  assert.ok(rotatedPid && rotatedPid !== heldBPid, 'incompatible options must spawn a new process');
  assert.equal(terminated(heldBPid), true, 'the old holder is terminated before the new writer');
  assert.equal(fixtureEvents().some((event) => event.event === 'writer_conflict' && event.threadId === 'held-b'), false);
  assert.equal(fs.existsSync(threadLock('held-b')), false);

  // 5. Failed, aborted and timed-out turns never hold, even with terminals.
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex, cwd: tempDir, prompt: 'failed with terminals', env: heldEnv('held-fail', 'token-fail', 1, { REJECT_FAST_TIER: '1' }),
    fastMode: { provider: 'codex', serviceTier: 'rejected' },
  }), /unsupported service tier/);
  const aborter = new AbortController();
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex, cwd: tempDir, prompt: 'stopped with terminals', env: heldEnv('held-abort', 'token-abort', 1, { HANG_TURN: '1' }),
    signal: aborter.signal, onProviderTurnStarted: () => aborter.abort(),
  }));
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex, cwd: tempDir, prompt: 'timed out with terminals', timeoutMs: 300,
    env: heldEnv('held-timeout', 'token-timeout', 1, { HANG_TURN: '1' }),
  }), /timed out/);
  for (const threadId of ['held-fail', 'held-abort', 'held-timeout']) {
    assert.equal(terminated(writerPid(threadId)), true, `${threadId} must terminate its process`);
    assert.equal(fs.existsSync(threadLock(threadId)), false, `${threadId} must release its writer`);
  }
  assert.deepEqual(heldCodexThreadIds(), []);

  // 6. A failed or silent terminal list terminates as before.
  for (const mode of ['error', 'hang']) {
    const threadId = `held-list-${mode}`;
    await runAppServerTurn({
      binPath: fakeCodex, cwd: tempDir, prompt: `list ${mode}`, env: heldEnv(threadId, `token-list-${mode}`, 1, { LIST_MODE: mode }),
    });
    assert.equal(terminated(writerPid(threadId)), true, `list ${mode} must terminate before the turn resolves`);
    assert.equal(fs.existsSync(threadLock(threadId)), false);
  }
  assert.deepEqual(heldCodexThreadIds(), []);

  // 7. Beyond MAX_HELD_THREADS the least recently used holder is evicted.
  for (let index = 1; index <= 5; index += 1) {
    await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: `hold e${index}`, env: heldEnv(`held-e${index}`, `token-e${index}`) });
  }
  await waitFor(() => terminated(writerPid('held-e1')), 'the oldest holder is evicted');
  assert.deepEqual(heldCodexThreadIds().sort(), ['held-e2', 'held-e3', 'held-e4', 'held-e5']);
  for (let index = 2; index <= 5; index += 1) assert.ok(pidAlive(writerPid(`held-e${index}`)));

  // 8. Disposing the pool (Cortex quitting) ends every holder.
  disposeAppServerPool();
  for (let index = 2; index <= 5; index += 1) {
    await waitFor(() => terminated(writerPid(`held-e${index}`)), `holder e${index} terminates on dispose`);
  }
  assert.deepEqual(heldCodexThreadIds(), []);

  // ---- Idle hold: a leased caller keeps its process warm with no terminals. ----
  setHeldCodexThreadTimingForTests({ pollMs: 50, inactiveTtlMs: 600, maxHoldMs: 60_000, maxHeld: 4, listTimeoutMs: 2_000 });
  // 10. No terminals, idleHold: the process and its writer stay; the next turn reuses it.
  const warm = heldEnv('warm-a', 'token-warm', 0);
  await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'warm turn', env: warm, idleHold: true });
  const warmPid = writerPid('warm-a');
  assert.ok(pidAlive(warmPid), 'an idle-hold turn keeps its process with no terminals');
  assert.equal(fs.existsSync(threadLock('warm-a')), true);
  await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, sessionId: 'warm-a', prompt: 'warm again', env: warm, idleHold: true });
  assert.deepEqual(
    new Set(fixtureEvents().filter((event) => event.event === 'turn_started' && event.threadId === 'warm-a').map((event) => event.pid)),
    new Set([warmPid]),
    'the warm process serves the next turn',
  );
  // 11. Opening the chat (touch) keeps it past the inactive TTL...
  for (let touched = 0; touched < 12; touched += 1) {
    touchHeldCodexThread('warm-a');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(pidAlive(warmPid), 'a touched warm process outlives the inactive TTL');
  // ...and with no activity it is released as inactive, freeing the writer.
  await waitFor(() => terminated(warmPid), 'an inactive warm process is released', 5_000);
  assert.equal(fs.existsSync(threadLock('warm-a')), false);
  assert.deepEqual(heldCodexThreadIds(), []);
  // 11b. Compaction with other spawn options ends the warm process first instead of
  // colliding with its writer (the chat's own turn is not "another Codex app").
  const compactWarm = heldEnv('warm-compact', 'token-warm-compact', 0);
  await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'warm turn', env: compactWarm, idleHold: true });
  const compactWarmPid = writerPid('warm-compact');
  assert.ok(pidAlive(compactWarmPid));
  const compactedWarm = await runAppServerCompaction({
    binPath: fakeCodex, cwd: tempDir, sessionId: 'warm-compact', env: heldEnv('warm-compact', 'token-compactor', 0),
  });
  assert.equal(compactedWarm.sessionId, 'warm-compact');
  assert.equal(terminated(compactWarmPid), true, 'the warm process is released before compaction');
  assert.equal(fixtureEvents().some((event) => event.event === 'writer_conflict' && event.threadId === 'warm-compact'), false);

  // 12. Without idleHold (Meta, any caller without leases) a turn with no terminals never holds.
  await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'cold turn', env: heldEnv('cold-a', 'token-cold', 0) });
  assert.equal(terminated(writerPid('cold-a')), true);
  assert.deepEqual(heldCodexThreadIds(), []);
  setHeldCodexThreadTimingForTests(null);

  // 13. An absent or inherited CODEX_HOME is pinned to the home Cortex reads.
  const inheritedHome = process.env.CODEX_HOME;
  try {
    delete process.env.CODEX_HOME;
    await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'default home', env: baseEnv('token-default-home') });
    const defaultHomeTurn = fixtureEvents().find((event) => event.event === 'turn_started' && event.token === 'token-default-home');
    assert.equal(defaultHomeTurn?.codexHome, CODEX_HOME_DIR, 'an unset CODEX_HOME is pinned to the home Cortex reads');
    process.env.CODEX_HOME = path.join(tempDir, 'inherited-codex-home');
    await runAppServerTurn({ binPath: fakeCodex, cwd: tempDir, prompt: 'home check', env: baseEnv('token-home') });
    const homeTurn = fixtureEvents().find((event) => event.event === 'turn_started' && event.token === 'token-home');
    assert.equal(homeTurn?.codexHome, CODEX_HOME_DIR, 'the app-server runs in the Codex home Cortex reads');
    await runAppServerTurn({
      binPath: fakeCodex,
      cwd: tempDir,
      prompt: 'generic env home',
      env: { ...baseEnv('token-generic-home'), CODEX_HOME: process.env.CODEX_HOME, Codex_Home: path.join(tempDir, 'mixed-case-home') },
    });
    const genericTurn = fixtureEvents().find((event) => event.event === 'turn_started' && event.token === 'token-generic-home');
    assert.equal(genericTurn?.codexHome, CODEX_HOME_DIR, 'generic env values cannot redirect Cortex-owned Codex state');
    assert.deepEqual(genericTurn?.codexHomeKeys, ['CODEX_HOME'], 'mixed-case CODEX_HOME variants do not reach the child');
    await runAppServerTurn({
      binPath: fakeCodex,
      cwd: tempDir,
      prompt: 'explicit home',
      codexHome: process.env.CODEX_HOME,
      env: { ...baseEnv('token-explicit-home'), CODEX_HOME: path.join(tempDir, 'ignored-env-home') },
    });
    const explicitTurn = fixtureEvents().find((event) => event.event === 'turn_started' && event.token === 'token-explicit-home');
    assert.equal(explicitTurn?.codexHome, process.env.CODEX_HOME, 'an explicit codexHome option is kept');
    assert.deepEqual(explicitTurn?.codexHomeKeys, ['CODEX_HOME'], 'explicit codexHome remains the only child key');
  } finally {
    if (inheritedHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = inheritedHome;
  }

  const codexSource = fs.readFileSync(path.join(process.cwd(), 'lib/engines/codex.ts'), 'utf8');
  const metaSource = fs.readFileSync(path.join(process.cwd(), 'lib/engines/meta.ts'), 'utf8');
  assert.match(codexSource, /claimedSessionId\s*&&\s*providerTurnStarted/);
  assert.match(metaSource, /claimedSessionId\s*&&\s*providerTurnStarted/);
} finally {
  disposeAppServerPool({ emergency: true });
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log('Codex app-server writer lifecycle verification passed.');

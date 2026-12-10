import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ClaudeTurnProcess,
  configureHeldClaudeTiming,
  discardHeldClaudeSessionSync,
  heldClaudeSessionIds,
  holdClaudeProcess,
  releaseAllHeldClaudeSessions,
  releaseHeldClaudeSession,
  stopRunningClaudeTask,
  takeHeldClaudeProcess,
} from '../lib/engines/claude-held-sessions';
import { runClaudeTurn } from '../lib/engines/claude';
import { isSteerInterruptError, isStopInterruptError } from '../lib/interrupt-registry';
import { withChatLock } from '../lib/chat-lock/engine-policy';
import type { Engine, RunTurnInput } from '../lib/engines/types';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

process.env.CORTEX_CLAUDE_HELD_SESSIONS = '1';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-held-'));
const spawnLog = path.join(root, 'spawns.jsonl');

// One process per spawn: it answers every stdin line, and a prompt word picks the behavior.
const fixture = createNodeCliFixture(root, 'claude-held', String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
const args = process.argv.slice(2);
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
if (args[0] === 'auth') { emit({ loggedIn: true }); process.exit(0); }
fs.appendFileSync(${JSON.stringify(spawnLog)}, JSON.stringify({ pid: process.pid, args }) + '\n');
const at = args.indexOf('--resume');
const id = at < 0 ? 'fixture-held-' + process.pid : args[at + 1];
const held = args.includes('--input-format');
const init = () => emit({ type: 'system', subtype: 'init', session_id: id });
const result = (text, extra = {}) => emit({ type: 'result', session_id: id, result: text, ...extra });
const tasks = (list) => emit({ type: 'system', subtype: 'background_tasks_changed', tasks: list });
const later = (ms, run) => setTimeout(run, ms);
let mode = '';
const control = (message) => {
  const reply = (extra = {}) => emit({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: {}, ...extra } });
  if (message.request.subtype === 'interrupt' && mode === 'interruptible') {
    reply();
    result('', { is_error: true, subtype: 'error_during_execution' });
  } else if (message.request.subtype === 'stop_task' && message.request.task_id === 't-long') {
    tasks([]);
    reply();
  } else if (message.request.subtype === 'stop_task') {
    emit({ type: 'control_response', response: { subtype: 'error', request_id: message.request_id, error: 'unknown task' } });
  }
};
const answer = (prompt, uuid) => {
  // A resumed CLI first runs a turn queued in the transcript, then echoes ours.
  if (prompt === 'after-queued') { init(); result(''); }
  if (uuid) emit({ type: 'user', isReplay: true, uuid, message: { role: 'user', content: [{ type: 'text', text: prompt }] } });
  if (prompt === 'die-before-init') process.exit(3);
  init();
  if (prompt === 'die-after-init') process.exit(4);
  if (prompt === 'hang') { mode = 'interruptible'; return; }
  if (prompt === 'ignore-interrupt') { mode = 'deaf'; return; }
  if (prompt === 'background-long') { mode = 'task'; tasks([{ task_id: 't-long' }]); result('started'); return; }
  if (prompt === 'task-then-hang') { mode = 'interruptible'; tasks([{ task_id: 't-kept' }]); return; }
  if (prompt === 'error') { result('', { is_error: true, subtype: 'error_during_execution', errors: ['fixture failure'] }); return; }
  if (prompt === 'mcp-transport-closed') {
    emit({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'mcp-fixture-1', name: 'mcp__google_cloud__google_cloud_status', input: {} } } });
    emit({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } });
    emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'mcp-fixture-1', is_error: true, content: [{ type: 'text', text: 'Connection closed' }] }] } });
    result('pid:' + process.pid);
    return;
  }
  if (prompt === 'exit-now') { result('pid:' + process.pid); later(20, () => process.exit(0)); return; }
  if (prompt === 'background') {
    tasks([{ task_id: 't1' }]);
    result('started');
    later(150, () => { tasks([]); init(); result('background done pid:' + process.pid); });
    return;
  }
  if (prompt === 'finished-during') {
    tasks([{ task_id: 't1' }]);
    tasks([]);
    result('first');
    later(100, () => { init(); result('follow-up pid:' + process.pid); });
    return;
  }
  if (prompt === 'wander') {
    result('pid:' + process.pid);
    later(100, () => { init(); emit({ type: 'assistant', message: { content: [] } }); result('on its own'); });
    return;
  }
  result('pid:' + process.pid);
};
if (held) {
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    const message = JSON.parse(line);
    if (message.type === 'control_request') control(message);
    else answer(message.message.content[0].text, message.uuid);
  });
  lines.on('close', () => process.exit(0));
} else {
  let prompt = '';
  process.stdin.on('data', (chunk) => { prompt += chunk; });
  process.stdin.on('end', () => answer(prompt));
}
`);

const cwd = path.join(root, 'project');
fs.mkdirSync(cwd);
const cliOptions = { ...fixture, systemPromptSnapshotSupport: true };
let turnNumber = 0;
const turn = (sessionId: string | undefined, prompt: string, extra: Record<string, unknown> = {}) => runClaudeTurn({
  cwd,
  sessionId,
  prompt,
  permissionMode: 'default',
  approvalTurnId: `held-turn-${++turnNumber}`,
  approvalBaseUrl: 'http://127.0.0.1:3000',
  onApproval: async () => 'allow',
  holdProcess: true,
  ...extra,
}, cliOptions);
const spawns = () => fs.existsSync(spawnLog) ? fs.readFileSync(spawnLog, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const pidOf = (reply: string) => Number(reply.match(/pid:(\d+)/)?.[1]);
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const waitUntil = async (check: () => boolean, label: string) => {
  for (let attempt = 0; attempt < 400 && !check(); attempt += 1) await new Promise((done) => setTimeout(done, 10));
  assert.ok(check(), label);
};

// A new session's second turn replaces the process: its id was unknown at the first spawn.
const establish = async () => {
  const created = await turn(undefined, 'hello');
  return { ...await turn(created.sessionId, 'hello'), createdPid: pidOf(created.reply) };
};

const consoleInfo = console.info;
const logs: string[] = [];
console.info = (...items: unknown[]) => { logs.push(items.join(' ')); };
try {
  // Consecutive turns of a resumed session share one process and report it.
  const first = await establish();
  const pid = pidOf(first.reply);
  assert.ok(pid > 0);
  assert.equal(alive(first.createdPid), false, 'the replaced first process has exited');
  assert.deepEqual(heldClaudeSessionIds(), [first.sessionId]);
  const firstReuse = await turn(first.sessionId, 'again');
  assert.equal(
    pidOf(firstReuse.reply),
    pid,
    'the next turn reuses the process',
  );
  assert.equal(pidOf((await turn(first.sessionId, 'again')).reply), pid);
  assert.equal(spawns().length, 2);
  assert.ok(spawns()[0].args.includes('--input-format'));
  const metrics = logs.filter((line) => line.startsWith('[claude-turn-metrics]')).map((line) => JSON.parse(line.slice(line.indexOf('{'))));
  assert.deepEqual(metrics.map((entry) => entry.reusedProcess), [false, false, true, true]);

  // Changed spawn inputs replace the process, and the old one is gone before the new one starts.
  const changed = await turn(first.sessionId, 'again', { model: 'other-model' });
  assert.notEqual(pidOf(changed.reply), pid);
  assert.equal(alive(pid), false, 'the replaced process has exited');
  const resumedArgs = spawns().at(-1).args;
  assert.equal(resumedArgs[resumedArgs.indexOf('--resume') + 1], first.sessionId, 'the replacement resumes the session');
  await releaseAllHeldClaudeSessions();

  // Callers that do not ask for a hold run one-shot, and so does a turn with the switch off.
  const countBefore = spawns().length;
  const oneShot = await turn(undefined, 'hello', { holdProcess: false });
  assert.equal(spawns().at(-1).args.includes('--input-format'), false);
  assert.deepEqual(heldClaudeSessionIds(), []);
  assert.equal(alive(pidOf(oneShot.reply)), false);
  process.env.CORTEX_CLAUDE_HELD_SESSIONS = '';
  await turn(undefined, 'hello');
  assert.equal(spawns().at(-1).args.includes('--input-format'), false);
  assert.deepEqual(heldClaudeSessionIds(), []);
  process.env.CORTEX_CLAUDE_HELD_SESSIONS = '1';
  assert.equal(spawns().length, countBefore + 2);

  // A one-shot turn on the session ends its held process first, so there is one writer.
  const shared = await establish();
  const oneShotOnHeld = await turn(shared.sessionId, 'hello', { holdProcess: false });
  assert.equal(alive(pidOf(shared.reply)), false, 'the held process ended before the one-shot turn');
  assert.notEqual(pidOf(oneShotOnHeld.reply), pidOf(shared.reply));
  assert.deepEqual(heldClaudeSessionIds(), []);

  // A process that died while idle is replaced without the user noticing.
  const a = await establish();
  process.kill(pidOf(a.reply), 'SIGKILL');
  await waitUntil(() => !heldClaudeSessionIds().includes(a.sessionId), 'a dead process leaves the registry');
  const afterDeath = await turn(a.sessionId, 'again');
  assert.notEqual(pidOf(afterDeath.reply), pidOf(a.reply));
  await releaseAllHeldClaudeSessions();

  // Any MCP transport closure retires the held CLI, not only Cortex's two core MCPs.
  const mcp = await establish();
  const mcpPid = pidOf(mcp.reply);
  assert.equal(pidOf((await turn(mcp.sessionId, 'mcp-transport-closed')).reply), mcpPid);
  assert.equal(heldClaudeSessionIds().includes(mcp.sessionId), false, 'an MCP-closed process must not remain held');
  assert.equal(alive(mcpPid), false, 'an MCP-closed process must be terminated after the turn');
  assert.notEqual(pidOf((await turn(mcp.sessionId, 'again')).reply), mcpPid, 'the next turn must spawn a fresh MCP catalog');
  await releaseAllHeldClaudeSessions();

  // Stop and steering interrupt through the CLI, so the process serves the next turn.
  const b = await establish();
  const abortAfter = (controller: AbortController, reason: 'stop' | 'steer') => setTimeout(() => controller.abort({ type: 'cortex-turn-interrupt', reason, clientMessageId: 'fixture' }), 50);
  const stopController = new AbortController();
  const stopped = turn(b.sessionId, 'hang', { signal: stopController.signal });
  abortAfter(stopController, 'stop');
  await assert.rejects(stopped, (error) => isStopInterruptError(error), 'Stop rejects as a stop');
  assert.equal(alive(pidOf(b.reply)), true, 'an interrupt leaves the process running');
  assert.deepEqual(heldClaudeSessionIds(), [b.sessionId]);
  assert.equal(pidOf((await turn(b.sessionId, 'again')).reply), pidOf(b.reply), 'the next turn reuses it');
  const steerController = new AbortController();
  const steered = turn(b.sessionId, 'hang', { signal: steerController.signal });
  abortAfter(steerController, 'steer');
  await assert.rejects(steered, (error) => isSteerInterruptError(error), 'steering rejects as steering');
  assert.equal(pidOf((await turn(b.sessionId, 'again')).reply), pidOf(b.reply), 'the steered turn reuses it');

  // A turn already stopped before it started leaves the process untouched.
  const alreadyStopped = new AbortController();
  alreadyStopped.abort({ type: 'cortex-turn-interrupt', reason: 'stop' });
  await assert.rejects(turn(b.sessionId, 'again', { signal: alreadyStopped.signal }), (error) => isStopInterruptError(error));
  assert.equal(pidOf((await turn(b.sessionId, 'again')).reply), pidOf(b.reply));

  // A CLI that ignores the interrupt is stopped by signal and not held.
  configureHeldClaudeTiming({ interruptDeadlineMs: 100 });
  const deafController = new AbortController();
  const deaf = turn(b.sessionId, 'ignore-interrupt', { signal: deafController.signal });
  abortAfter(deafController, 'stop');
  await assert.rejects(deaf, (error) => isStopInterruptError(error));
  assert.equal(alive(pidOf(b.reply)), false, 'the deadline ends the process');
  assert.deepEqual(heldClaudeSessionIds(), []);
  configureHeldClaudeTiming(undefined);

  // An interrupt would leave a background task running, so Stop ends the process instead.
  const withTask = await establish();
  const taskController = new AbortController();
  const stoppedWithTask = turn(withTask.sessionId, 'task-then-hang', { signal: taskController.signal });
  abortAfter(taskController, 'stop');
  await assert.rejects(stoppedWithTask, (error) => isStopInterruptError(error));
  assert.equal(alive(pidOf(withTask.reply)), false, 'Stop ends a process with a running task');
  assert.deepEqual(heldClaudeSessionIds(), []);

  // A background task stopped through the CLI ends the waiting turn; no follow-up comes.
  const tasked = await establish();
  assert.equal(await stopRunningClaudeTask(tasked.sessionId, 't-long'), null, 'no turn is running');
  const taskTurn = turn(tasked.sessionId, 'background-long');
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await stopRunningClaudeTask(tasked.sessionId, 't-other'), false, 'the CLI refuses an unknown task');
  assert.equal(await stopRunningClaudeTask(tasked.sessionId, 't-long'), true);
  assert.equal((await taskTurn).reply, 'started');
  assert.deepEqual(heldClaudeSessionIds(), [tasked.sessionId], 'the process is held afterwards');
  await releaseAllHeldClaudeSessions();

  // A failed turn surfaces the provider's failure and ends the process.
  const c = await establish();
  await assert.rejects(turn(c.sessionId, 'error'), /fixture failure|Claude exited/);
  assert.equal(alive(pidOf(c.reply)), false);
  assert.deepEqual(heldClaudeSessionIds(), []);

  // A process that dies after taking a prompt is an error: it is not sent twice.
  const d = await establish();
  const spawnsBeforeDeath = spawns().length;
  await assert.rejects(turn(d.sessionId, 'die-before-init'), (error: any) => error.status === 500);
  assert.equal(spawns().length, spawnsBeforeDeath, 'nothing was spawned to send the prompt again');
  await assert.rejects(turn(undefined, 'die-after-init'), (error: any) => error.status === 500);
  assert.deepEqual(heldClaudeSessionIds(), []);

  // A queued turn's result before ours is not mistaken for this turn's end.
  const queued = await establish();
  const afterQueued = await turn(queued.sessionId, 'after-queued');
  assert.equal(pidOf(afterQueued.reply), pidOf(queued.reply), 'the turn ends at its own result, on the same process');
  assert.deepEqual(heldClaudeSessionIds(), [queued.sessionId], 'and the process is still held');
  await releaseAllHeldClaudeSessions();

  // A process that exits right after its result is simply not reused.
  const e = await turn(undefined, 'exit-now');
  await waitUntil(() => !heldClaudeSessionIds().includes(e.sessionId), 'an exited process leaves the registry');
  assert.notEqual(pidOf((await turn(e.sessionId, 'again')).reply), pidOf(e.reply));
  await releaseAllHeldClaudeSessions();

  // A background task keeps the turn open through the CLI's follow-up, as a one-shot turn does.
  const f = await establish();
  const background = await turn(f.sessionId, 'background');
  assert.match(background.reply, /^background done/);
  assert.equal(pidOf(background.reply), pidOf(f.reply));
  assert.deepEqual(heldClaudeSessionIds(), [f.sessionId], 'the process is held after the follow-up');
  const during = await turn(f.sessionId, 'finished-during');
  assert.match(during.reply, /^follow-up/, 'a task that finished during the turn still gets its follow-up');
  assert.equal(pidOf((await turn(f.sessionId, 'again')).reply), pidOf(f.reply), 'the next turn is not confused by those results');

  // The CLI working on its own while idle gives the process up; the next turn waits for its exit.
  configureHeldClaudeTiming({ idleActivityCloseMs: 300 });
  const wander = await turn(f.sessionId, 'wander');
  await waitUntil(() => !heldClaudeSessionIds().includes(f.sessionId), 'idle activity releases the holder');
  const afterWander = await turn(f.sessionId, 'again');
  assert.notEqual(pidOf(afterWander.reply), pidOf(wander.reply));
  assert.equal(alive(pidOf(wander.reply)), false);
  await releaseAllHeldClaudeSessions();
  configureHeldClaudeTiming(undefined);

  // The registry: transcript changes, spawn keys, the cap, the TTL and release.
  const start = () => new ClaudeTurnProcess({
    command: fixture.binPath,
    args: [...fixture.binArgsPrefix, '-p', '--input-format', 'stream-json'],
    cwd,
    env: process.env,
  });
  configureHeldClaudeTiming({ transcriptSettleMs: 20, maxHeld: 2, inactiveTtlMs: 150 });
  const stale = start();
  let transcript = 'v1';
  holdClaudeProcess('s-stale', 'key', stale, () => transcript);
  transcript = 'v2';
  await new Promise((done) => setTimeout(done, 40));
  assert.equal(await takeHeldClaudeProcess('s-stale', 'other-key', 'v2'), null, 'another key is refused');
  assert.equal(stale.isAlive(), false);

  const external = start();
  holdClaudeProcess('s-external', 'key', external, () => 'v1');
  await new Promise((done) => setTimeout(done, 40));
  assert.equal(await takeHeldClaudeProcess('s-external', 'key', 'written-by-someone-else'), null, 'a changed transcript makes the history stale');
  assert.equal(external.isAlive(), false);

  const same = start();
  holdClaudeProcess('s-same', 'key', same, () => 'v1');
  await new Promise((done) => setTimeout(done, 40));
  assert.equal(await takeHeldClaudeProcess('s-same', 'key', 'v1'), same, 'an unchanged transcript and key take the process');
  await same.close();

  const expiring = start();
  holdClaudeProcess('s-ttl', 'key', expiring, () => null);
  await waitUntil(() => !expiring.isAlive(), 'the inactive TTL ends the process');

  // Deleting a session kills its process without the normal close, which would write the transcript.
  configureHeldClaudeTiming({ maxHeld: 2 });
  const deleted = start();
  const deletedPid = deleted.pid!;
  holdClaudeProcess('s-delete', 'key', deleted, () => null);
  discardHeldClaudeSessionSync('s-delete');
  assert.deepEqual(heldClaudeSessionIds(), []);
  await waitUntil(() => !alive(deletedPid), 'the discarded process is killed');

  const [one, two, three] = [start(), start(), start()];
  holdClaudeProcess('s-1', 'key', one, () => null);
  await new Promise((done) => setTimeout(done, 5));
  holdClaudeProcess('s-2', 'key', two, () => null);
  await new Promise((done) => setTimeout(done, 5));
  holdClaudeProcess('s-3', 'key', three, () => null);
  assert.deepEqual(heldClaudeSessionIds().sort(), ['s-2', 's-3'], 'the least recently active goes first');
  await waitUntil(() => !one.isAlive(), 'the evicted process exits');
  await releaseHeldClaudeSession('s-2');
  assert.equal(two.isAlive(), false, 'release waits for the exit');
  await releaseAllHeldClaudeSessions();
  assert.equal(three.isAlive(), false);
  assert.deepEqual(heldClaudeSessionIds(), []);

  // A locked chat's turn never holds its process; an unlocked one is left as asked.
  const seen: RunTurnInput[] = [];
  const engine = withChatLock({
    kind: 'claude',
    runTurn: async (input: RunTurnInput) => { seen.push(input); return { slug: 'slug', sessionId: 'session', reply: '' }; },
  } as unknown as Engine);
  await engine.runTurn({ slug: 'unlocked-slug', sessionId: 'unlocked-session', prompt: 'x', holdProcess: true });
  assert.equal(seen[0].holdProcess, true);
} finally {
  console.info = consoleInfo;
  configureHeldClaudeTiming(undefined);
  await releaseAllHeldClaudeSessions();
  await removeVerifierTempDir(root);
}

console.log('Claude held session verification passed.');

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The service reads `~/.claude/projects`. The runtime resolves the home
// directory at startup, so rerun this script with HOME on a scratch tree
// instead of ever touching the real one.
const CHILD_FLAG = 'CORTEX_VERIFY_BACKGROUND_TASKS_CHILD';
if (!process.env[CHILD_FLAG]) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-background-tasks-')));
  const child = spawnSync(process.execPath, [import.meta.filename], {
    stdio: 'inherit',
    env: { ...process.env, [CHILD_FLAG]: scratch, HOME: path.join(scratch, 'home') },
  });
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(child.status ?? 1);
}
const tmp = process.env[CHILD_FLAG]!;
const home = path.join(tmp, 'home');
fs.mkdirSync(home, { recursive: true });
assert.equal(os.homedir(), home, 'the verifier must never read the real home directory');

const { ENGINE_KINDS } = await import('../lib/engines/types');
const { BACKGROUND_TASK_SUPPORT, isBackgroundTaskProvider } = await import('../lib/background-tasks/types');
const { parseClaudeBackgroundTasks } = await import('../lib/background-tasks/claude-transcript');
const {
  BACKGROUND_TASK_STOP_SUPPORTED,
  isTaskOutputHeld,
  readTaskOutputTail,
  safeTaskOutputFile,
  stopTaskProcesses,
} = await import('../lib/background-tasks/process');
const { listBackgroundTasks, readBackgroundTaskOutput, stopBackgroundTask, backgroundTaskTarget, BackgroundTaskError } =
  await import('../lib/background-tasks/service');
const { formatTaskDuration } = await import('../components/background-tasks/formatTaskDuration');
const { parseCodexBackgroundTasks } = await import('../lib/background-tasks/codex-rollout');
const { trackLiveCodexThread } = await import('../lib/engines/codex-live-threads');
const { codexSessionSlug } = await import('../lib/engines/codex');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const line = (record: unknown) => JSON.stringify(record);
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 27, 8, 0, seconds)).toISOString();
const notification = (id: string, status: string, summary: string, outputFile = '') =>
  `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_${id}</tool-use-id>\n`
  + (outputFile ? `<output-file>${outputFile}</output-file>\n` : '')
  + `<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>`;
const bashUse = (id: string, command: string, description: string, seconds: number) => line({
  type: 'assistant',
  timestamp: at(seconds),
  message: { content: [{ type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: { command, description, run_in_background: true } }] },
});
const bashLaunch = (id: string, outputFile: string, seconds: number) => line({
  type: 'user',
  timestamp: at(seconds),
  toolUseResult: { stdout: '', stderr: '', backgroundTaskId: id },
  message: { content: [{
    type: 'tool_result',
    tool_use_id: `toolu_${id}`,
    content: `Command running in background with ID: ${id}. Output is being written to: ${outputFile}. You will be notified when it completes.`,
  }] },
});

// ── Capability record ─────────────────────────────────────────────────────
assert.deepEqual(Object.keys(BACKGROUND_TASK_SUPPORT).sort(), [...ENGINE_KINDS].sort());
assert.deepEqual(ENGINE_KINDS.filter((kind) => BACKGROUND_TASK_SUPPORT[kind]), ['claude', 'codex']);
assert.equal(isBackgroundTaskProvider('claude'), true);
assert.equal(isBackgroundTaskProvider('codex'), true);
assert.equal(isBackgroundTaskProvider('meta'), false);
assert.equal(isBackgroundTaskProvider('__proto__'), false);

// ── Transcript parsing ────────────────────────────────────────────────────
{
  const out = '/tmp/claude-501/proj/sess/tasks/b1.output';
  const tasks = parseClaudeBackgroundTasks([
    line({ type: 'user', message: { content: 'hello' } }),
    '{not json "tool_use"',
    bashUse('b1', 'sleep 15 && echo done', 'Wait for the build', 1),
    bashLaunch('b1', out, 2),
    bashUse('b2', 'npm test', 'Run tests', 3),
    bashLaunch('b2', '/tmp/claude-501/proj/sess/tasks/b2.output', 4),
    line({ type: 'assistant', timestamp: at(5), message: { content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { description: 'Explore the repo', run_in_background: true } }] } }),
    line({ type: 'user', timestamp: at(6), toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a1', description: 'Explore the repo' }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_agent', content: 'Async agent launched' }] } }),
    // The queue copy and the user record carry the same notification.
    line({ type: 'queue-operation', operation: 'enqueue', timestamp: at(20), content: notification('b1', 'completed', 'Background command completed (exit code 0)', out) }),
    line({ type: 'user', timestamp: at(21), message: { content: notification('b1', 'completed', 'Background command completed (exit code 0)', out) } }),
    line({ type: 'user', timestamp: at(30), message: { content: notification('b2', 'killed', 'Task "Run tests" was stopped') } }),
    // A resumed session reports a task from a previous process it never saw launch.
    line({ type: 'user', timestamp: at(40), message: { content: [{ type: 'text', text: notification('old1', 'stopped', "Background shell command didn't finish before the previous session ended") }] } }),
  ]);
  assert.deepEqual(tasks.map((task) => task.id), ['b1', 'b2', 'a1', 'old1']);
  const [b1, b2, a1, old1] = tasks;
  assert.equal(b1.kind, 'shell');
  assert.equal(b1.command, 'sleep 15 && echo done');
  assert.equal(b1.description, 'Wait for the build');
  assert.equal(b1.outputFile, out);
  assert.equal(b1.finalStatus, 'completed');
  assert.equal(b1.startedAt, Date.parse(at(1)));
  assert.equal(b1.endedAt, Date.parse(at(21)));
  assert.equal(b2.finalStatus, 'killed');
  assert.equal(b2.outputFile, '/tmp/claude-501/proj/sess/tasks/b2.output');
  assert.equal(a1.kind, 'agent');
  assert.equal(a1.description, 'Explore the repo');
  assert.equal(a1.finalStatus, undefined);
  assert.equal(old1.kind, 'other');
  assert.equal(old1.finalStatus, 'stopped');
  assert.match(old1.description, /previous session ended/);
}

// ── Output file guard ─────────────────────────────────────────────────────
const sessionTmp = path.join(tmp, 'claude-501', '-proj', 'sess-1', 'tasks');
fs.mkdirSync(sessionTmp, { recursive: true });
const outputFor = (id: string) => path.join(sessionTmp, `${id}.output`);
fs.writeFileSync(outputFor('bdone'), 'line one\nBG_DONE\n');
assert.equal(safeTaskOutputFile(outputFor('bdone'), 'bdone'), outputFor('bdone'));
assert.equal(safeTaskOutputFile(outputFor('bdone'), 'other'), null, 'task id must match the file');
assert.equal(safeTaskOutputFile('relative/claude-1/x/tasks/bdone.output', 'bdone'), null);
assert.equal(safeTaskOutputFile(path.join(sessionTmp, '..', '..', '..', 'bdone.output'), 'bdone'), null);
assert.equal(safeTaskOutputFile(path.join(home, 'claude-1', 'x', 'tasks', 'bdone.output'), 'bdone'), null, 'outside temp roots');
assert.equal(safeTaskOutputFile(outputFor('missing'), 'missing'), null);
const symlinked = outputFor('blink');
fs.symlinkSync(path.join(home, '.ssh-key'), symlinked);
fs.writeFileSync(path.join(home, '.ssh-key'), 'secret');
assert.equal(safeTaskOutputFile(symlinked, 'blink'), null, 'a symlink out of the tasks dir is refused');

// ── Output tail ───────────────────────────────────────────────────────────
assert.deepEqual(readTaskOutputTail(outputFor('bdone')), { text: 'line one\nBG_DONE\n', truncated: false });
fs.writeFileSync(outputFor('bbig'), `${'x'.repeat(20_000)}\nlast line\n`);
const tail = readTaskOutputTail(outputFor('bbig'))!;
assert.equal(tail.truncated, true);
assert.equal(tail.text, 'last line\n');

// ── Duration formatting ───────────────────────────────────────────────────
assert.equal(formatTaskDuration(0, 1000), '');
assert.equal(formatTaskDuration(1000, 6_000), '5s');
assert.equal(formatTaskDuration(1000, 1000 + 192_000), '3m 12s');
assert.equal(formatTaskDuration(1000, 1000 + 3_840_000), '1h 4m');
assert.equal(formatTaskDuration(5000, 1000), '');

// ── Service: list, output, stop against a real process group ──────────────
const slug = '-proj';
const sessionId = 'sess-1';
const transcriptDir = path.join(home, '.claude', 'projects', slug);
fs.mkdirSync(transcriptDir, { recursive: true });
const transcript = path.join(transcriptDir, `${sessionId}.jsonl`);

assert.throws(() => backgroundTaskTarget('meta', slug, sessionId), (error: unknown) => error instanceof BackgroundTaskError && error.status === 400);
await assert.rejects(listBackgroundTasks('claude', slug, 'nope'), (error: unknown) => error instanceof BackgroundTaskError && error.status === 404);

if (BACKGROUND_TASK_STOP_SUPPORTED) {
  // Reproduce Claude Code's layout: a Node parent (the "CLI") starts a shell
  // that leads its own process group with stdout/stderr on the output file.
  const liveOut = outputFor('blive');
  const parent = spawn(process.execPath, ['-e', `
    const fs = require('fs');
    const { spawn } = require('child_process');
    const fd = fs.openSync(${JSON.stringify(liveOut)}, 'a');
    spawn('/bin/sh', ['-c', 'echo started; sleep 30; echo finished'], { detached: true, stdio: ['ignore', fd, fd] });
    // Like Claude Code, the parent does not keep the output file open itself.
    fs.closeSync(fd);
    setInterval(() => {}, 1000);
  `], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50 && !(await isTaskOutputHeld(liveOut)); i += 1) await sleep(100);
    assert.equal(await isTaskOutputHeld(liveOut), true, 'the shell holds its output file');

    fs.writeFileSync(transcript, [
      bashUse('bdone', 'echo BG_DONE', 'Finished task', 1),
      bashLaunch('bdone', outputFor('bdone'), 2),
      line({ type: 'user', timestamp: at(9), message: { content: notification('bdone', 'completed', 'completed (exit code 0)', outputFor('bdone')) } }),
      bashUse('bgone', 'sleep 99', 'Process already gone', 3),
      bashLaunch('bgone', outputFor('bgone'), 4),
      bashUse('blive', 'sleep 30', 'Live task', 5),
      bashLaunch('blive', liveOut, 6),
    ].join('\n') + '\n');
    fs.writeFileSync(outputFor('bgone'), 'partial\n');

    const listed = await listBackgroundTasks('claude', slug, sessionId);
    // Most recent activity first: bdone finished at 9 s, blive started at 5 s,
    // bgone (no finish record) started at 3 s.
    assert.deepEqual(listed.map((task) => [task.id, task.status, task.canStop]), [
      ['bdone', 'completed', false],
      ['blive', 'running', true],
      ['bgone', 'ended', false],
    ]);
    assert.equal(listed[1].command, 'sleep 30');
    assert.equal(JSON.stringify(listed).includes(sessionTmp), false, 'output paths never reach the renderer');

    assert.match((await readBackgroundTaskOutput('claude', slug, sessionId, 'blive')).text, /started/);
    await assert.rejects(readBackgroundTaskOutput('claude', slug, sessionId, 'unknown'), (error: unknown) => error instanceof BackgroundTaskError && error.status === 404);
    assert.deepEqual(await stopBackgroundTask('claude', slug, sessionId, 'bdone'), { stopped: false }, 'finished tasks are a no-op');

    assert.deepEqual(await stopBackgroundTask('claude', slug, sessionId, 'blive'), { stopped: true });
    for (let i = 0; i < 50 && await isTaskOutputHeld(liveOut); i += 1) await sleep(100);
    assert.equal(await isTaskOutputHeld(liveOut), false, 'the task group stopped');
    assert.equal(parent.exitCode, null, 'the parent CLI keeps running');

    // Claude Code then records the failure; Cortex reports the user's stop.
    fs.appendFileSync(transcript, line({ type: 'user', timestamp: at(50), message: { content: notification('blive', 'failed', 'failed with exit code 143', liveOut) } }) + '\n');
    const afterStop = (await listBackgroundTasks('claude', slug, sessionId)).find((task) => task.id === 'blive')!;
    assert.equal(afterStop.status, 'stopped');
    assert.equal(afterStop.stoppedByUser, true);
    assert.equal(await stopTaskProcesses(liveOut), false, 'nothing left to stop');
  } finally {
    parent.kill('SIGKILL');
  }
} else {
  console.log('Skipping process stop checks: unsupported platform.');
}

// ── Codex rollout parsing ─────────────────────────────────────────────────
const codexAt = (seconds: number) => at(seconds);
const execCall = (callId: string, script: string, seconds: number) => line({
  timestamp: codexAt(seconds), type: 'response_item',
  payload: { type: 'custom_tool_call', call_id: callId, name: 'exec', input: script },
});
const execChunk = (callId: string, chunk: Record<string, unknown>, seconds: number) => line({
  timestamp: codexAt(seconds), type: 'response_item',
  payload: { type: 'custom_tool_call_output', call_id: callId, output: [
    { type: 'input_text', text: 'Script completed\nWall time 1.0 seconds\nOutput:\n' },
    { type: 'input_text', text: JSON.stringify({ chunk_id: 'abc123', wall_time_seconds: 1, ...chunk, original_token_count: 4 }) },
  ] },
});
const commandDone = (processId: string, command: string, status: string, exitCode: number, output: string, seconds: number) => line({
  timestamp: codexAt(seconds), type: 'event_msg',
  payload: { type: 'item_completed', item: {
    type: 'CommandExecution', id: `exec-${processId}-${seconds}`, process_id: processId, command: ['/bin/zsh', '-lc', command],
    parsed_cmd: [{ type: 'unknown', cmd: command }], source: 'unified_exec_startup', status, exit_code: exitCode, aggregated_output: output,
  } },
});
const codexLines = [
  line({ timestamp: codexAt(0), type: 'session_meta', payload: { id: '', cwd: home } }),
  // Finished within its yield: never a background terminal.
  execCall('c-quick', 'const r = await tools.exec_command({cmd:"ls"}); text(r);', 1),
  execChunk('c-quick', { exit_code: 0, output: 'a\n' }, 1),
  line({ timestamp: codexAt(1), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'exec-ls', process_id: '501', command: ['/bin/zsh', '-lc', 'ls'], status: 'completed', exit_code: 0, aggregated_output: 'a\n' } } }),
  // Outlived its yield, polled, then finished.
  execCall('c-build', 'const r = await tools.exec_command({"cmd":"bun run build","yield_time_ms":1000}); text(r);', 2),
  execChunk('c-build', { session_id: 4242, output: '$ next build\n' }, 3),
  execCall('c-poll', 'const r = await tools.write_stdin({"session_id":4242,"chars":""}); text(r.output)', 4),
  execChunk('c-poll', { session_id: 4242, output: 'compiling\n' }, 5),
  commandDone('4242', 'bun run build', 'completed', 0, '$ next build\ncompiling\nBUILD_OK\n', 9),
  // Same process id reused later, and it fails.
  execCall('c-again', 'const r = await tools.exec_command({cmd:"bun test"}); text(r);', 10),
  execChunk('c-again', { session_id: 4242, output: '' }, 11),
  commandDone('4242', 'bun test', 'failed', 1, 'FAIL\n', 14),
  // Classic (non code-mode) tool call that is still running.
  line({ timestamp: codexAt(15), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'f-serve', arguments: JSON.stringify({ cmd: 'npm run dev', yield_time_ms: 1000 }) } }),
  line({ timestamp: codexAt(16), type: 'response_item', payload: { type: 'function_call_output', call_id: 'f-serve', output: 'Chunk ID: 1\nWall time: 1.0 seconds\nProcess running with session ID 7777\nOutput:\nready\n' } }),
];
{
  const tasks = parseCodexBackgroundTasks(codexLines);
  assert.deepEqual(tasks.map((task) => [task.id, task.processId, task.command, task.finalStatus]), [
    ['4242', '4242', 'bun run build', 'completed'],
    ['4242-2', '4242', 'bun test', 'failed'],
    ['7777', '7777', 'npm run dev', undefined],
  ]);
  assert.equal(tasks[0].startedAt, Date.parse(codexAt(2)));
  assert.equal(tasks[0].endedAt, Date.parse(codexAt(9)));
  assert.deepEqual(tasks[0].output, { text: '$ next build\ncompiling\nBUILD_OK\n', truncated: false });
  assert.equal(tasks[1].exitCode, 1);
}

// ── Codex service: rollout history plus the app-server's live terminals ──
{
  const threadId = '01a10000-0000-7000-8000-000000000001';
  const rolloutDir = path.join(home, '.codex', 'sessions', '2026', '10', '27');
  fs.mkdirSync(rolloutDir, { recursive: true });
  const rollout = path.join(rolloutDir, `rollout-2026-10-27T08-00-00-${threadId}.jsonl`);
  const header = line({ timestamp: codexAt(0), type: 'session_meta', payload: { id: threadId, cwd: home, timestamp: codexAt(0) } });
  fs.writeFileSync(rollout, [header, ...codexLines.slice(1)].join('\n') + '\n');
  const codexSlug = codexSessionSlug(threadId)!;
  assert.ok(codexSlug, 'the scratch rollout resolves to a Codex project');

  // No Cortex-owned app-server holds the thread: an unfinished terminal ended.
  let rows = await listBackgroundTasks('codex', codexSlug, threadId);
  assert.deepEqual(rows.map((task) => [task.id, task.status, task.canStop]), [
    ['7777', 'ended', false],
    ['4242-2', 'failed', false],
    ['4242', 'completed', false],
  ]);
  assert.equal(rows[1].summary, 'Exited with code 1.');
  assert.equal((await readBackgroundTaskOutput('codex', codexSlug, threadId, '4242')).text.includes('BUILD_OK'), true);
  await assert.rejects(readBackgroundTaskOutput('codex', codexSlug, threadId, '7777'), (error: unknown) => error instanceof BackgroundTaskError && error.status === 410);
  assert.deepEqual(await stopBackgroundTask('codex', codexSlug, threadId, '4242'), { stopped: false }, 'finished tasks are a no-op');
  await assert.rejects(listBackgroundTasks('codex', 'other-slug', threadId), (error: unknown) => error instanceof BackgroundTaskError && error.status === 404);

  // A live connection: 7777 still runs, 8888 started but is not in the rollout yet.
  const taps = new Set<(method: string, params: any) => void>();
  const terminated: string[] = [];
  let alive = true;
  let running = [
    { itemId: 'exec-7777', processId: '7777', command: 'npm run dev', cwd: home },
    { itemId: 'exec-8888', processId: '8888', command: 'tail -f log', cwd: home },
  ];
  let exited!: () => void;
  const connection = {
    isAlive: () => alive,
    whenExited: () => new Promise<void>((resolve) => { exited = resolve; }),
    addNotificationTap: (tap: (method: string, params: any) => void) => { taps.add(tap); return () => { taps.delete(tap); }; },
    request: async (method: string, params: any) => {
      assert.equal(params.threadId, threadId);
      if (method === 'thread/backgroundTerminals/list') return { data: running, nextCursor: null };
      if (method === 'thread/backgroundTerminals/terminate') {
        terminated.push(params.processId);
        running = running.filter((terminal) => terminal.processId !== params.processId);
        return { terminated: true };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  trackLiveCodexThread(threadId, connection);
  for (const tap of taps) {
    tap('item/commandExecution/outputDelta', { threadId, itemId: 'exec-7777', delta: 'ready on :3000\n' });
    tap('item/commandExecution/outputDelta', { threadId: 'another-thread', itemId: 'exec-7777', delta: 'leak\n' });
  }

  rows = await listBackgroundTasks('codex', codexSlug, threadId);
  assert.deepEqual(rows.filter((task) => task.status === 'running').map((task) => [task.id, task.canStop, task.hasOutput]), [
    ['7777', true, true],
    ['8888', true, true],
  ]);
  assert.equal((await readBackgroundTaskOutput('codex', codexSlug, threadId, '7777')).text, 'ready on :3000\n');

  assert.deepEqual(await stopBackgroundTask('codex', codexSlug, threadId, '7777'), { stopped: true });
  assert.deepEqual(terminated, ['7777']);
  // Codex then records the terminated command as failed; Cortex reports the user's stop.
  fs.appendFileSync(rollout, commandDone('7777', 'npm run dev', 'failed', 143, 'ready\n', 30) + '\n');
  const stoppedRow = (await listBackgroundTasks('codex', codexSlug, threadId)).find((task) => task.id === '7777')!;
  assert.equal(stoppedRow.status, 'stopped');
  assert.equal(stoppedRow.stoppedByUser, true);

  // The app-server exits: its terminals are gone with it.
  alive = false;
  exited();
  await sleep(0);
  rows = await listBackgroundTasks('codex', codexSlug, threadId);
  assert.equal(rows.some((task) => task.status === 'running'), false);
  assert.equal(taps.size, 0, 'the output tap is removed with the connection');

  // Closing the app-server at turn end kills a terminal with no exit status: Ended, not Failed.
  fs.appendFileSync(rollout, [
    execCall('c-tail', 'const r = await tools.exec_command({cmd:"tail -f log"}); text(r);', 31),
    execChunk('c-tail', { session_id: 8888, output: '' }, 31),
    commandDone('8888', 'tail -f log', 'failed', -1, 'line\n', 32),
  ].join('\n') + '\n');
  const killedRow = (await listBackgroundTasks('codex', codexSlug, threadId)).find((task) => task.id === '8888')!;
  assert.equal(killedRow.status, 'ended');
  assert.equal(killedRow.summary, undefined);
  assert.equal(killedRow.hasOutput, false);
}

console.log('verify:background-tasks passed');

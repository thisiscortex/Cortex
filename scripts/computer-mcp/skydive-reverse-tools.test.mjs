import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

import {
  SKYDIVE_REVERSE_TOOLS,
  SKYREVERSE_SPEED_SUFFIX,
  createSkydiveReverseToolHandler,
  resolveSkydiveReverseCapability,
  resolveSkyreverseBin,
  skyreversePromptFor,
  summarizeLog,
} from './skydive-reverse-tools.mjs';
import { writeGuardState } from './guard-state.mjs';

function testSocket() {
  if (process.platform === 'win32') return String.raw`\\.\pipe\cortex-skyreverse-${randomBytes(16).toString('hex')}`;
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-test-')), 'd.sock');
}

const DARWIN = process.platform === 'darwin';
const WINDOWS = process.platform === 'win32' && process.arch === 'x64';

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-'));
  return path.join(dir, name);
}

function makeBin() {
  const bin = tmpFile(WINDOWS ? 'fake-skyreverse.exe' : 'fake-skyreverse');
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n');
  fs.chmodSync(bin, 0o755);
  return bin;
}

const baseEnv = (overrides = {}) => ({
  CC_SKYREVERSE_ENABLED: '1',
  SKYREVERSE_BIN: makeBin(),
  // No daemon in unit tests by default: point at a dead socket (never the
  // real default one, a stray live daemon would hijack the run) and fail
  // the autostart wait fast so the CLI path is taken. Tests that need a
  // daemon set their own socket + longer wait.
  SKYREVERSE_SOCKET: testSocket(),
  SKYREVERSE_DAEMON_WAIT_MS: '300',
  CC_STOP_FILE: tmpFile('stop-missing.json'),
  CC_LOG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'srv-log-')),
  CC_SESSION_ID: 'test-session',
  ...overrides,
});

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.pid = 424242; // almost surely no such process: group kill falls back to .kill()
    this.killed = [];
  }
  kill(signal) {
    this.killed.push(signal);
    return true;
  }
}

test('tool shape: one text-only tool, no mic or audio surface', () => {
  assert.deepEqual(SKYDIVE_REVERSE_TOOLS.map((t) => t.name), ['run_screen_task']);
  const schema = SKYDIVE_REVERSE_TOOLS[0].inputSchema;
  assert.deepEqual(Object.keys(schema.properties).sort(), ['prompt', 'wait_secs']);
  assert.ok(!('mic' in schema.properties), 'voice/audio must not be routable through this tool');
  assert.match(SKYDIVE_REVERSE_TOOLS[0].description, /Never pass voice, audio/);
});

test('capability: off without opt-in, on with an executable binary on supported hosts', () => {
  assert.equal(resolveSkyreverseBin({ SKYREVERSE_BIN: '/x/bin' }), '/x/bin');
  assert.ok(resolveSkyreverseBin({}).endsWith(path.join('skyreverse', 'target', 'release', WINDOWS ? 'skyreverse.exe' : 'skyreverse')));
  assert.equal(resolveSkydiveReverseCapability({ CC_SKYREVERSE_ENABLED: '0' }), false);
  assert.equal(resolveSkydiveReverseCapability({}), false);
  const env = baseEnv();
  assert.equal(resolveSkydiveReverseCapability(env), DARWIN || WINDOWS);
});

const handlerWithFake = (env, onSpawn) => {
  let child = null;
  const spawnImpl = (bin, args, opts) => {
    child = new FakeChild();
    child.bin = bin;
    child.args = args;
    child.opts = opts;
    if (onSpawn) onSpawn(child);
    return child;
  };
  const handle = createSkydiveReverseToolHandler({ env, spawnImpl, appendAudit: () => {} });
  return { handle, getChild: () => child };
};

test('validation: unknown tool, empty prompt, out-of-range wait', async () => {
  const { handle } = handlerWithFake(baseEnv());
  for (const args of [{}, { prompt: '' }, { prompt: '   ' }]) {
    const res = await handle('run_screen_task', args);
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /non-empty `prompt`/);
  }
  const badWait = await handle('run_screen_task', { prompt: 'hi', wait_secs: 4 });
  assert.equal(badWait.isError, true);
  assert.match(badWait.content[0].text, /wait_secs/);
  const unknown = await handle('nope', {});
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /only exposes run_screen_task/);
});

test('run: text-only args, bounded log, JSON summary', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const { handle, getChild } = handlerWithFake(baseEnv(), (child) => {
    queueMicrotask(() => {
      child.stdout.emit('data', 'session.created: s1\nCOMMAND batch=1 op=ready id=c1\n');
      child.emit('close', 0);
    });
  });
  const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
  const child = getChild();
  assert.deepEqual(child.args.slice(0, 2).concat([child.args[2].split('\n\n')[0]]).concat(child.args.slice(3)), ['--screen', '--prompt', 'open calculator', '--wait', '5', '--i-accept-risk']);
  assert.ok(child.args[2].includes('as few batches as possible'), 'binary gets the hurry-up suffix');
  assert.ok(!child.args.includes('--mic'), 'never routes voice/audio');
  assert.equal(child.opts.detached, true);
  // The child's output must be captured (and kept off the MCP transport).
  assert.deepEqual(child.opts.stdio, ['ignore', 'pipe', 'pipe']);
  assert.equal(res.isError, false);
  const summary = JSON.parse(res.content[0].text);
  assert.equal(summary.ok, true);
  assert.equal(summary.exit_code, 0);
  assert.match(summary.log, /session\.created/);
});

test('daemon socket: preferred over CLI spawn, same JSON shape', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  // Fake daemon: answers status, then streams one batch and done.
  const socketPath = testSocket();
  const server = net.createServer((socket) => {
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const cmd = JSON.parse(line);
        const send = (obj) => socket.write(`${JSON.stringify(obj)}\n`);
        if (cmd.cmd === 'status') send({ event: 'status', busy: false, task: null });
        else if (cmd.cmd === 'run_task') {
          send({ event: 'started', id: cmd.id, session_id: 'rtc_test', computer: '{}' });
          send({ event: 'command', id: cmd.id, batch: '1', op: 'ready', command_id: 'c1', command: '{"type":"computer.press"}' });
          send({ event: 'results_sent', id: cmd.id, batch: '1' });
          send({ event: 'done', id: cmd.id, reason: 'stop/hangup -> dong session', tail: [] });
        }
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  try {
    let spawned = false;
    const { handle } = handlerWithFake(baseEnv({ SKYREVERSE_SOCKET: socketPath }), () => {
      spawned = true;
      throw new Error('CLI must not spawn when the daemon answers');
    });
    const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
    assert.equal(spawned, false, 'daemon answers: no CLI spawn');
    assert.equal(res.isError, false);
    // The MCP client rejects the whole call when a content block has no type.
    assert.doesNotThrow(() => CallToolResultSchema.parse(res));
    assert.equal(res.content[0].type, 'text');
    const summary = JSON.parse(res.content[0].text);
    assert.equal(summary.ok, true);
    assert.equal(summary.exit_code, 0);
    assert.match(summary.log, /session\.created/);
    assert.match(summary.log, /COMMAND batch=1/);
  } finally {
    server.close();
  }
});

test('Windows Jarvis: only ready text1 reports confirm a typing task', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  const socketPath = testSocket();
  let confirmed = false;
  const server = net.createServer((socket) => {
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      if (!pending.includes('\n')) return;
      const cmd = JSON.parse(pending.trim());
      pending = '';
      const send = (event) => socket.write(JSON.stringify({ id: cmd.id, ...event }) + '\n');
      if (cmd.cmd === 'status') return send({ event: 'status', busy: false, task: null });
      assert.match(cmd.prompt, /text1 ink/);
      const command = (batch, op, body) => send({
        event: 'command', batch, op, command_id: 'c' + batch, command: JSON.stringify(body),
      });
      command(1, 'ready', { type: 'computer.text', text: '731' });
      send({ event: 'results_sent', batch: 1 });
      send({ event: 'message', kind: 'input.accepted', text: 'ack' });
      command(2, 'ready', { type: 'computer.ink', tool: 'pen', text: 'TASK_DONE: invalid' });
      command(3, confirmed ? 'ready' : 'pending', {
        type: 'computer.ink', tool: 'text1', text: 'TASK_DONE: 731 visible',
      });
      send({ event: 'done', reason: confirmed ? 'outcome reported' : 'idle 20s', tail: [] });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  t.after(() => server.close());
  const { handle } = handlerWithFake(baseEnv({ SKYREVERSE_SOCKET: socketPath }), () => assert.fail('unexpected CLI'));
  for (confirmed of [false, true]) {
    const result = await handle('run_screen_task', { prompt: 'Type 731 in Notepad', wait_secs: 5 });
    const summary = JSON.parse(result.content[0].text);
    assert.equal(summary.actions, 1);
    assert.equal(summary.outcome, confirmed ? 'done' : 'unconfirmed');
    assert.equal(summary.report, confirmed ? '731 visible' : 'idle 20s');
  }
});

test('daemon socket: a TASK_FAILED label is reported as failure', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  // Fake daemon: answers status, then streams one batch and done.
  const socketPath = testSocket();
  const server = net.createServer((socket) => {
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const cmd = JSON.parse(line);
        const send = (obj) => socket.write(`${JSON.stringify(obj)}\n`);
        if (cmd.cmd === 'status') send({ event: 'status', busy: false, task: null });
        else if (cmd.cmd === 'run_task') {
          send({ event: 'started', id: cmd.id, session_id: 'rtc_test', computer: '{}' });
          send({ event: 'command', id: cmd.id, batch: '1', op: 'ready', command_id: 'c1', command: '{"text":"TASK_FAILED: blank desktop","type":"computer.label"}' });
          send({ event: 'results_sent', id: cmd.id, batch: '1' });
          send({ event: 'done', id: cmd.id, reason: 'stop/hangup -> dong session', tail: [] });
        }
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  try {
    let spawned = false;
    const { handle } = handlerWithFake(baseEnv({ SKYREVERSE_SOCKET: socketPath }), () => {
      spawned = true;
      throw new Error('CLI must not spawn when the daemon answers');
    });
    const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
    assert.equal(spawned, false, 'daemon answers: no CLI spawn');
    assert.equal(res.isError, true);
    const summary = JSON.parse(res.content[0].text);
    assert.equal(summary.ok, false);
    assert.match(summary.log, /gave up: blank desktop/);
  } finally {
    server.close();
  }
});

test('daemon autostart: a down socket is started, not silently CLI-fallen-back', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  // The socket starts out dead. The mocked spawn "starts a daemon" by
  // listening on it for real; the run must then go through the socket.
  const socketPath = testSocket();
  let server = null;
  const fakeDaemon = (socket) => {
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const cmd = JSON.parse(line);
        const send = (obj) => socket.write(`${JSON.stringify(obj)}\n`);
        if (cmd.cmd === 'status') send({ event: 'status', busy: false, task: null });
        else if (cmd.cmd === 'run_task') {
          send({ event: 'started', id: cmd.id, session_id: 'rtc_auto', computer: '{}' });
          send({ event: 'done', id: cmd.id, reason: 'stop/hangup -> dong session', tail: [] });
        }
      }
    });
  };
  const spawnedArgs = [];
  const spawnImpl = (bin, args, opts) => {
    spawnedArgs.push(args);
    if (args.includes('--daemon')) {
      server = net.createServer(fakeDaemon);
      server.listen(socketPath);
      const child = new FakeChild();
      child.unref = () => {};
      return child;
    }
    throw new Error('CLI must not spawn when the daemon can be started');
  };
  const env = baseEnv({ SKYREVERSE_SOCKET: socketPath, SKYREVERSE_DAEMON_WAIT_MS: '8000' });
  const handle = createSkydiveReverseToolHandler({ env, spawnImpl, appendAudit: () => {} });
  try {
    const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
    assert.equal(res.isError, false);
    assert.ok(spawnedArgs.some((a) => a.includes('--daemon')), 'daemon was started on demand');
    assert.ok(!spawnedArgs.some((a) => a.includes('--screen')), 'no CLI spawn once the daemon is up');
    const summary = JSON.parse(res.content[0].text);
    assert.equal(summary.ok, true);
    assert.equal(summary.exit_code, 0);
  } finally {
    server?.close();
  }
});

test('daemon autostart: sticky not-entitled never starts a daemon', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  const cacheFile = tmpFile('ent-noauto.json');
  fs.writeFileSync(cacheFile, JSON.stringify({ entitled: false, checkedAt: Date.now(), reason: 'auth-failure' }));
  const socketPath = testSocket();
  const spawnedArgs = [];
  const spawnImpl = (bin, args, opts) => {
    spawnedArgs.push(args);
    const child = new FakeChild();
    queueMicrotask(() => {
      child.stdout.emit('data', 'session.created: s1\n');
      child.emit('close', 0);
    });
    return child;
  };
  const handle = createSkydiveReverseToolHandler({
    env: baseEnv({ SKYREVERSE_SOCKET: socketPath, SKYREVERSE_ENTITLEMENT_FILE: cacheFile }),
    spawnImpl,
    appendAudit: () => {},
  });
  const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
  if (WINDOWS) {
    assert.equal(res.isError, true);
    assert.deepEqual(spawnedArgs, []);
    return;
  }
  assert.equal(res.isError, false, 'falls back to the CLI instead of spinning a doomed daemon');
  assert.ok(spawnedArgs.length > 0, 'CLI was spawned');
  assert.ok(spawnedArgs.every((a) => !a.includes('--daemon')), 'never starts a daemon for a not-entitled account');
});

test('effort: medium by default, SKYREVERSE_EFFORT overrides', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const { handle, getChild } = handlerWithFake(baseEnv(), (child) => {
    queueMicrotask(() => child.emit('close', 0));
  });
  await handle('run_screen_task', { prompt: 'x', wait_secs: 5 });
  assert.equal(getChild().opts.env.SKYREVERSE_EFFORT, 'medium');
  const { handle: handle2, getChild: getChild2 } = handlerWithFake(baseEnv({ SKYREVERSE_EFFORT: 'low' }), (child) => {
    queueMicrotask(() => child.emit('close', 0));
  });
  await handle2('run_screen_task', { prompt: 'x', wait_secs: 5 });
  assert.equal(getChild2().opts.env.SKYREVERSE_EFFORT, 'low');
});

test('single-flight: a second run is refused while one drives the screen', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const spawned = [];
  const spawnImpl = (bin, args) => {
    const child = new FakeChild();
    child.args = args;
    spawned.push(child);
    return child;
  };
  const handle = createSkydiveReverseToolHandler({ env: baseEnv(), spawnImpl, appendAudit: () => {} });
  const cliSpawned = async (prevCount) => {
    // The daemon probe (mocked, never answers) comes before the CLI spawn,
    // so wait until a --screen spawn actually appears.
    let cli = null;
    for (let i = 0; i < 300 && !cli; i++) {
      await new Promise((r) => setTimeout(r, 10));
      cli = spawned.slice(prevCount).find((c) => c.args.includes('--screen'));
    }
    assert.ok(cli, 'CLI spawned after the daemon probe missed');
    return cli;
  };
  // The slot is claimed synchronously, so the second call is refused even
  // in the same tick — no sleep needed, no timing flake.
  const first = handle('run_screen_task', { prompt: 'slow job', wait_secs: 5 });
  const second = await handle('run_screen_task', { prompt: 'another job', wait_secs: 5 });
  assert.equal(second.isError, true);
  assert.match(second.content[0].text, /already running/);
  (await cliSpawned(0)).emit('close', 0);
  const res = await first;
  assert.equal(res.isError, false);
  // Slot freed: a new run spawns again.
  const third = handle('run_screen_task', { prompt: 'next job', wait_secs: 5 });
  (await cliSpawned(spawned.length)).emit('close', 1);
  const thirdRes = await third;
  assert.equal(thirdRes.isError, true); // exit 1, but the slot was reusable
});

test('auth failure records a sticky fallback; success clears it', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const cacheFile = tmpFile('ent.json');
  const env = baseEnv({ SKYREVERSE_ENTITLEMENT_FILE: cacheFile });
  const { handle } = handlerWithFake(env, (child) => {
    queueMicrotask(() => {
      child.stderr.emit('data', 'reservation HTTP 401 Unauthorized\n');
      child.emit('close', 1);
    });
  });
  const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /switches to CUA/);
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).entitled, false);

  const { handle: handle2 } = handlerWithFake(env, (child) => {
    queueMicrotask(() => {
      child.stdout.emit('data', 'session.created: s1\n');
      child.emit('close', 0);
    });
  });
  const ok = await handle2('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
  assert.equal(ok.isError, false);
  assert.throws(() => fs.readFileSync(cacheFile, 'utf8'), /ENOENT/);
});

test('daemon socket: a refused reservation switches to CUA, a failed task does not', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  for (const [reason, recorded] of [
    ['error: reservation HTTP 403 Forbidden', 'auth-failure'],
    ['error: reservation HTTP 503 Service Unavailable', 'unavailable'],
    ['error: screen recording permission missing', null],
  ]) {
    const socketPath = testSocket();
    const server = net.createServer((socket) => {
      let pending = '';
      socket.on('data', (chunk) => {
        pending += chunk.toString();
        const lines = pending.split('\n');
        pending = lines.pop();
        for (const line of lines.filter((l) => l.trim())) {
          const cmd = JSON.parse(line);
          const send = (obj) => socket.write(`${JSON.stringify(obj)}\n`);
          if (cmd.cmd === 'status') send({ event: 'status', busy: false, task: null });
          else if (cmd.cmd === 'run_task') send({ event: 'done', id: cmd.id, reason, tail: [] });
        }
      });
    });
    await new Promise((resolve) => server.listen(socketPath, resolve));
    try {
      const cacheFile = tmpFile('ent-daemon.json');
      const handle = createSkydiveReverseToolHandler({
        env: baseEnv({ SKYREVERSE_SOCKET: socketPath, SKYREVERSE_ENTITLEMENT_FILE: cacheFile }),
        appendAudit: () => {},
      });
      const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
      assert.equal(res.isError, true);
      if (recorded) {
        assert.match(res.content[0].text, /switches to CUA/);
        assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).reason, recorded);
      } else {
        assert.equal(fs.existsSync(cacheFile), false);
      }
    } finally {
      server.close();
    }
  }
});

test('non-auth failure leaves the entitlement cache alone', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const cacheFile = tmpFile('ent2.json');
  const env = baseEnv({ SKYREVERSE_ENTITLEMENT_FILE: cacheFile });
  const { handle } = handlerWithFake(env, (child) => {
    queueMicrotask(() => {
      child.stdout.emit('data', 'model error: took too long\n');
      child.emit('close', 1);
    });
  });
  const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
  assert.equal(res.isError, true);
  assert.throws(() => fs.readFileSync(cacheFile, 'utf8'), /ENOENT/);
});

test('Stop during daemon startup prevents both dispatch and a CLI fallback', async (t) => {
  if (!DARWIN && !WINDOWS) return t.skip('unsupported platform');
  const env = baseEnv();
  const calls = [];
  const handle = createSkydiveReverseToolHandler({
    env,
    spawnImpl: (_bin, args) => {
      calls.push(args[0]);
      writeGuardState(env.CC_STOP_FILE, 'stopped', 'user stop', 's-1');
      return new FakeChild();
    },
    appendAudit: () => {},
  });
  const result = await handle('run_screen_task', { prompt: 'cold start', wait_secs: 5 });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /stopped/);
  assert.deepEqual(calls, ['--daemon']);
});

test('stop file: a stopped guard refuses before spawn and halts mid-run', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const stopFile = tmpFile('stop.json');
  writeGuardState(stopFile, 'stopped', 'user stop', 's-1');
  const env = baseEnv({ CC_STOP_FILE: stopFile });
  const { handle } = handlerWithFake(env, () => {
    throw new Error('must not spawn while stopped');
  });
  const refused = await handle('run_screen_task', { prompt: 'x', wait_secs: 5 });
  assert.equal(refused.isError, true);

  // Mid-run flip: the poll notices within ~1s and group-kills the child.
  const stopFile2 = tmpFile('stop2.json');
  const env2 = baseEnv({ CC_STOP_FILE: stopFile2 });
  let signalCliReady;
  const cliReady = new Promise(resolve => { signalCliReady = resolve; });
  const spawnImpl = (bin, args) => {
    const child = new FakeChild();
    if (args.includes('--screen')) signalCliReady(child);
    return child;
  };
  const handle2 = createSkydiveReverseToolHandler({ env: env2, spawnImpl, appendAudit: () => {} });
  const run = handle2('run_screen_task', { prompt: 'slow job', wait_secs: 30 });
  const child2 = await cliReady;
  writeGuardState(stopFile2, 'stopped', 'user stop', 's-1');
  const res = await run;
  assert.equal(res.isError, true);
  assert.ok(child2.killed.length > 0, 'group kill was issued');
  // The killed fake never closes on its own; settle it like a real SIGINT exit.
  child2.emit('close', null);
  assert.match(res.content[0].text, /Stopped|stop/i);
});

test('summarizeLog keeps signal, drops ICE chatter', () => {
  const noise = Array.from({ length: 50 }, (_, i) =>
    `[2026-12-21T14:16:5${i % 10}Z WARN  rtc_ice::agent] [controlling]: pingAllCandidates called with no candidate pairs.`).join('\n');
  const log = [
    'reserve: 201 session: rtc_u94_abc',
    '[offer] a=candidate:1 1 udp 1 1.2.3.4 1111 typ host',
    '[answer] a=candidate:2 1 udp 1 5.6.7.8 3478 typ host',
    'session.created: rtc_u94_abc',
    'COMMAND batch=1 op=ready id=cmd_1 :: {"type":"computer.click"}',
    'RESULTS sent',
    noise,
    'idle 20s sau message cuoi: dong session som',
    'closed',
  ].join('\n');
  const out = summarizeLog(log);
  assert.ok(out.length < log.length / 4, `summary must be much shorter (got ${out.length} of ${log.length})`);
  for (const must of ['reserve: 201', 'session.created', 'COMMAND batch=1', 'RESULTS sent', 'idle 20s', 'closed']) {
    assert.ok(out.includes(must), `summary keeps ${must}`);
  }
  assert.ok(!out.includes('rtc_ice::agent'), 'ICE chatter is dropped');
  assert.ok(!out.includes('a=candidate:'), 'SDP candidates are dropped');
});

test('skyreversePromptFor hurries the far-side model without touching the audit prompt', () => {
  const out = skyreversePromptFor('Read the tab title');
  assert.ok(out.startsWith('Read the tab title'), 'keeps the caller prompt first');
  assert.ok(out.includes('as few batches as possible'), 'appends the hurry-up');
  assert.ok(out.includes('text1 ink'));
  assert.ok(out.includes('Never type blind'), 'checks focus before typing');
  assert.ok(skyreversePromptFor('Use as few batches as possible').endsWith(SKYREVERSE_SPEED_SUFFIX));
  assert.ok(out.includes('only report failure after 60s'), 'adds the patience rule');
  assert.equal(skyreversePromptFor(`Do it${SKYREVERSE_SPEED_SUFFIX}`), `Do it${SKYREVERSE_SPEED_SUFFIX}`, 'does not double-append');
  assert.equal(skyreversePromptFor(''), '', 'empty stays empty');
});

test('run persists the full log to disk and reports its path', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-fulllog-'));
  const env = baseEnv({ CC_LOG_DIR: logDir });
  const { handle } = handlerWithFake(env, (child) => {
    queueMicrotask(() => {
      child.stdout.emit('data', 'session.created: s1\nCOMMAND batch=1 op=ready id=c1\nRESULTS sent\n');
      child.stderr.emit('data', 'some-stderr-note\n');
      child.emit('close', 0);
    });
  });
  const res = await handle('run_screen_task', { prompt: 'open calculator', wait_secs: 5 });
  assert.equal(res.isError, false);
  const summary = JSON.parse(res.content[0].text);
  assert.ok(summary.log_file, 'result carries the full log path');
  const persisted = fs.readFileSync(summary.log_file, 'utf8');
  assert.ok(persisted.includes('COMMAND batch=1'), 'full log keeps command lines');
  assert.ok(persisted.includes('some-stderr-note'), 'full log keeps stderr');
});

test('a `task` argument is accepted as the prompt', async (t) => {
  if (!DARWIN) return t.skip('one-shot fallback is macOS only');
  const { handle, getChild } = handlerWithFake(baseEnv(), (child) => setImmediate(() => child.emit('close', 0)));
  const res = await handle('run_screen_task', { task: 'open calculator', wait_secs: 5 });
  assert.equal(res.isError, false);
  assert.ok(getChild().args.some((a) => a.startsWith('open calculator')));
});

test('dive transcript records the task and only a label carries the outcome', async () => {
  const { openDiveTranscript, parseScreenCommand, readOutcomeLabel } = await import('./dive-transcript.mjs');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dive-transcript-'));
  const transcript = openDiveTranscript(logDir, { taskId: 't1', session: 's1', prompt: 'type hello' });
  transcript.write({ type: 'end', outcome: 'done', report: 'typed' });
  const lines = fs.readFileSync(transcript.file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map((l) => l.type), ['start', 'end']);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(transcript.file).mode & 0o777, 0o600);
  }
  assert.deepEqual(readOutcomeLabel(parseScreenCommand('{"type":"computer.label","text":"TASK_DONE: ok"}')), { outcome: 'done', report: 'ok' });
  assert.equal(readOutcomeLabel(parseScreenCommand('{"type":"computer.text","text":"TASK_DONE: ok"}')), null);
  fs.rmSync(logDir, { recursive: true, force: true });
});

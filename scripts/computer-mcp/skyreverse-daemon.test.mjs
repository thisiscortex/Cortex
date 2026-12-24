import { spawn } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

import {
  daemonAvailable,
  daemonCancel,
  daemonStatus,
  ensureDaemonSocket,
  resolveDaemonSocket,
  runDaemonTask,
} from './skyreverse-daemon.mjs';

function testSocket() {
  if (process.platform === 'win32') return String.raw`\\.\pipe\cortex-skyreverse-${randomBytes(16).toString('hex')}`;
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-test-')), 'd.sock');
}

/** Minimal fake daemon speaking the NDJSON protocol. */
function startFakeDaemon(behavior = {}) {
  const socketPath = testSocket();
  const seen = [];
  const server = net.createServer((socket) => {
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const cmd = JSON.parse(line);
        seen.push(cmd);
        const send = (obj) => socket.write(`${JSON.stringify(obj)}\n`);
        if (cmd.cmd === 'status') send({ event: 'status', busy: false, task: null });
        else if (cmd.cmd === 'shutdown') { send({ event: 'bye' }); socket.end(); }
        else if (cmd.cmd === 'run_task') {
          if (behavior.refuse) {
            send({ event: 'error', id: cmd.id, error: 'busy: another task is driving the screen' });
          } else {
            send({ event: 'started', id: cmd.id, session: 'rtc_fake' });
            send({ event: 'command', id: cmd.id, batch: '1', op: 'ready', command_id: 'c1', command: '{"type":"computer.press"}' });
            send({ event: 'results', id: cmd.id, batch: '1' });
            if (behavior.hang) return; // never says done: exercises idle timeout
            send({ event: 'done', id: cmd.id, reason: 'stop/hangup -> dong session', tail: ['COMMAND batch=1 op=ready id=c1'] });
          }
        } else if (cmd.cmd === 'cancel') {
          send({ event: 'done', id: cmd.id, reason: 'cancelled', tail: [] });
        }
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => resolve({ server, socketPath, seen }));
  });
}

test('resolveDaemonSocket honors SKYREVERSE_SOCKET', () => {
  const custom = testSocket();
  assert.equal(resolveDaemonSocket({ SKYREVERSE_SOCKET: custom }), custom);
  if (process.platform === 'win32') {
    assert.equal(resolveDaemonSocket({ SKYREVERSE_SOCKET: custom.replace('.', 'remote') }), resolveDaemonSocket({}));
    assert.notEqual(resolveDaemonSocket({}), custom);
    return;
  }
  assert.match(resolveDaemonSocket({}), /skyreverse\.sock$/);
});

test('status answers busy/task', async () => {
  const { server, socketPath } = await startFakeDaemon();
  try {
    assert.deepEqual(await daemonStatus(socketPath), { event: 'status', busy: false, task: null });
    assert.equal(await daemonAvailable(socketPath), true);
  } finally {
    server.close();
  }
});

test('runDaemonTask streams events and resolves done', async () => {
  const { server, socketPath } = await startFakeDaemon();
  try {
    const got = [];
    const res = await runDaemonTask(socketPath, {
      id: 't1',
      prompt: 'do it',
      effort: 'medium',
      onEvent: (ev) => got.push(ev.event),
    });
    assert.equal(res.ok, true);
    assert.match(res.reason, /stop\/hangup/);
    assert.equal(res.batches, 1);
    assert.deepEqual(res.tail, ['COMMAND batch=1 op=ready id=c1']);
    assert.ok(got.includes('started') && got.includes('command'), `live events streamed, got ${got}`);
  } finally {
    server.close();
  }
});

test('busy refusal resolves ok:false instead of hanging', async () => {
  const { server, socketPath } = await startFakeDaemon({ refuse: true });
  try {
    const res = await runDaemonTask(socketPath, { id: 't9', prompt: 'x' });
    assert.equal(res.ok, false);
    assert.match(res.reason, /busy/);
  } finally {
    server.close();
  }
});

test('wait-budget exhaustion resolves ok:false so Jarvis continues', async () => {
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
        if (cmd.cmd === 'run_task') {
          send({ event: 'started', id: cmd.id, session_id: 'rtc_budget', computer: '{}' });
          send({ event: 'command', id: cmd.id, batch: '1', op: 'ready', command_id: 'c1', command: '{"type":"computer.press"}' });
          send({ event: 'done', id: cmd.id, reason: 'wait budget exhausted', tail: ['COMMAND batch=1 op=ready id=c1'] });
        }
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  try {
    const res = await runDaemonTask(socketPath, { id: 'tb', prompt: 'x' });
    assert.equal(res.ok, false, 'budget exhaustion is unfinished, not success');
    assert.deepEqual(res.tail, ['COMMAND batch=1 op=ready id=c1'], 'partial progress kept for the retry');
  } finally {
    server.close();
  }
});

test('a long healthy run with steady events never trips the idle timer', async () => {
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
        if (cmd.cmd !== 'run_task') continue;
        const send = (obj) => socket.write(`${JSON.stringify(obj)}\n`);
        send({ event: 'started', id: cmd.id, session_id: 'rtc_long', computer: '{}' });
        // Heartbeat past the idle timeout: with a fixed deadline this run
        // would die; the re-armed watchdog must let it finish.
        let n = 0;
        const beat = setInterval(() => {
          n += 1;
          send({ event: 'message', id: cmd.id, kind: '', text: `alive ${n}` });
          if (n >= 6) {
            clearInterval(beat);
            send({ event: 'done', id: cmd.id, reason: 'stop/hangup -> dong session', tail: [] });
          }
        }, 200);
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  try {
    const res = await runDaemonTask(socketPath, { id: 'tlong', prompt: 'x', idleTimeoutMs: 500 });
    assert.equal(res.ok, true, 'steady events keep the run alive past the idle window');
  } finally {
    server.close();
  }
});

test('a daemon that never says done rejects on idle timeout', async () => {
  const { server, socketPath } = await startFakeDaemon({ hang: true });
  try {
    await assert.rejects(
      runDaemonTask(socketPath, { id: 't8', prompt: 'x', idleTimeoutMs: 300 }),
      /idle timeout/,
    );
  } finally {
    server.close();
  }
});

test('daemonAvailable is false with no socket', async () => {
  assert.equal(await daemonAvailable(testSocket(), 200), false);
});

// Tiny stub daemon: node <stub> --socket <path>; answers status only.
function writeStubDaemon() {
  const stub = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-stub-')), 'stub-daemon.mjs');
  fs.writeFileSync(stub, `import net from 'node:net';
const sock = process.argv[process.argv.indexOf('--socket') + 1];
try { net.createServer((s) => {
  let b = '';
  s.on('data', (d) => {
    b += d.toString();
    const lines = b.split('\\n'); b = lines.pop();
    for (const l of lines) {
      if (!l.trim()) continue;
      const c = JSON.parse(l);
      if (c.cmd === 'status') s.write(JSON.stringify({ event: 'status', busy: false, task: null }) + '\\n');
    }
  });
}).listen(sock); } catch { process.exit(1); }
setInterval(() => {}, 100000);
`);
  return stub;
}

test('ensureDaemonSocket reuses a live daemon without spawning', async () => {
  const { server, socketPath } = await startFakeDaemon();
  try {
    let spawned = 0;
    const ok = await ensureDaemonSocket(socketPath, {
      bin: '/bin/false',
      spawnImpl: () => { spawned += 1; throw new Error('must not spawn'); },
    });
    assert.equal(ok, true);
    assert.equal(spawned, 0, 'live daemon is reused, nothing spawned');
  } finally {
    server.close();
  }
});

test('ensureDaemonSocket starts a daemon when the socket is down', async () => {
  const socketPath = testSocket();
  const stub = writeStubDaemon();
  let child;
  const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-enslog-')), 'd.log');
  try {
    const ok = await ensureDaemonSocket(socketPath, {
      bin: process.execPath,
      spawnImpl: (...args) => (child = spawn(...args)),
      daemonArgs: [stub, '--socket', socketPath],
      logFile,
      waitMs: 8000,
    });
    assert.equal(ok, true, 'stub daemon came up on demand');
    assert.equal(await daemonAvailable(socketPath), true);
  } finally {
    child?.kill();
  }
});

test('ensureDaemonSocket caps daemon log noise (RUST_LOG=info unless overridden)', async () => {
  const socketPath = testSocket();
  let seenEnv = null;
  const ok = await ensureDaemonSocket(socketPath, {
    bin: '/bin/false',
    env: { RUST_LOG: 'rtc_ice=trace,rtc=info' },
    spawnImpl: (bin, args, opts) => { seenEnv = opts.env; throw new Error('no daemon'); },
    waitMs: 50,
  });
  assert.equal(ok, false);
  assert.equal(seenEnv.RUST_LOG, 'info');
  const ok2 = await ensureDaemonSocket(socketPath, {
    bin: '/bin/false',
    env: { SKYREVERSE_DAEMON_RUST_LOG: 'rtc_ice=trace' },
    spawnImpl: (bin, args, opts) => { seenEnv = opts.env; throw new Error('no daemon'); },
    waitMs: 50,
  });
  assert.equal(ok2, false);
  assert.equal(seenEnv.RUST_LOG, 'rtc_ice=trace');
});

test('ensureDaemonSocket refuses to start for a not-entitled account', async () => {
  const socketPath = testSocket();
  const cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-ensno-')), 'ent.json');
  fs.writeFileSync(cacheFile, JSON.stringify({ entitled: false, checkedAt: Date.now() }));
  let spawned = 0;
  const ok = await ensureDaemonSocket(socketPath, {
    bin: '/bin/false',
    env: { SKYREVERSE_ENTITLEMENT_FILE: cacheFile },
    spawnImpl: () => { spawned += 1; throw new Error('must not spawn'); },
  });
  assert.equal(ok, false);
  assert.equal(spawned, 0, 'no daemon for a not-entitled account');
});

test('daemonCancel sends cancel without waiting', async () => {
  const { server, socketPath, seen } = await startFakeDaemon();
  try {
    await daemonCancel(socketPath, 't1');
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(seen.some((c) => c.cmd === 'cancel' && c.id === 't1'), 'cancel reached the daemon');
  } finally {
    server.close();
  }
});

test('Stop closes the owning connection and ignores queued events after a split UTF-8 message', { timeout: 5000 }, async () => {
  const socketPath = testSocket();
  const controller = new AbortController();
  const seen = [];
  let closed;
  const disconnected = new Promise(resolve => { closed = resolve; });
  const server = net.createServer(socket => {
    socket.once('close', closed);
    socket.once('data', () => {
      const data = Buffer.from('{"event":"message","text":"Việt"}\n{"event":"command"}\n');
      const split = data.indexOf('ệ') + 1;
      socket.write(data.subarray(0, split));
      setTimeout(() => socket.write(data.subarray(split)), 30);
    });
  });
  await new Promise(resolve => server.listen(socketPath, resolve));
  try {
    await assert.rejects(runDaemonTask(socketPath, {
      id: 'stop', prompt: 'test', signal: controller.signal,
      onEvent: event => { seen.push(event); controller.abort(); },
    }), /cancelled/);
    await disconnected;
    assert.deepEqual(seen, [{ event: 'message', text: 'Việt' }]);
  } finally {
    server.close();
  }
});

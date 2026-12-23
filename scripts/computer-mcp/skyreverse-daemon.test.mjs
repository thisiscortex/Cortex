import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import {
  daemonAvailable,
  daemonCancel,
  daemonStatus,
  ensureDaemonSocket,
  resolveDaemonSocket,
  runDaemonTask,
} from './skyreverse-daemon.mjs';

/** Minimal fake daemon speaking the NDJSON protocol. */
function startFakeDaemon(behavior = {}) {
  const socketPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-daemon-')), 'd.sock');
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
  assert.equal(resolveDaemonSocket({ SKYREVERSE_SOCKET: '/x/d.sock' }), '/x/d.sock');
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
  const socketPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-budget-')), 'd.sock');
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
  const socketPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-long-')), 'd.sock');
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
  assert.equal(await daemonAvailable('/tmp/srv-daemon-missing/d.sock', 200), false);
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
  const socketPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-ens-')), 'd.sock');
  const stub = writeStubDaemon();
  const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-enslog-')), 'd.log');
  try {
    const ok = await ensureDaemonSocket(socketPath, {
      bin: process.execPath,
      daemonArgs: [stub, '--socket', socketPath],
      logFile,
      waitMs: 8000,
    });
    assert.equal(ok, true, 'stub daemon came up on demand');
    assert.equal(await daemonAvailable(socketPath), true);
  } finally {
    // The stub was spawned detached (like the real daemon); reap it by its
    // unique socket path so it never leaks past the test.
    spawnSync('pkill', ['-f', socketPath]);
  }
});

test('ensureDaemonSocket caps daemon log noise (RUST_LOG=info unless overridden)', async () => {
  const socketPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-enslog-')), 'd.sock');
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
  const socketPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-ensno-')), 'd.sock');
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

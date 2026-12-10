const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const WebSocket = require('ws');

function fakeChild(onWrite) {
  const proc = new EventEmitter();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  proc.stdin = { write: (value) => onWrite?.(JSON.parse(value)) };
  proc.kill = (signal = 'SIGTERM') => {
    if (proc.killed) return false;
    proc.killed = true;
    process.nextTick(() => {
      proc.stdout.end();
      proc.stderr.end();
      proc.emit('exit', 0, signal);
    });
    return true;
  };
  return proc;
}

function nextMessage(socket, type) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error(`No ${type} response`)); }, 2_000);
    const onMessage = (buffer) => {
      const message = JSON.parse(String(buffer));
      if (message.t !== type) return;
      cleanup();
      resolve(message);
    };
    const onError = (error) => { cleanup(); reject(error); };
    function cleanup() {
      clearTimeout(timeout);
      socket.off('message', onMessage);
      socket.off('error', onError);
    }
    socket.on('message', onMessage);
    socket.on('error', onError);
  });
}

test('active voice keeps STT warm; last closed session releases it and next use restarts it', async () => {
  const originalSpawn = childProcess.spawn;
  const daemons = [];
  childProcess.spawn = (_executable, args) => {
    if (args.includes('-c')) {
      const probe = fakeChild();
      process.nextTick(() => probe.emit('exit', 0, null));
      return probe;
    }
    assert.ok(args.some((arg) => String(arg).endsWith('stt_daemon.py')));
    const proc = fakeChild((message) => {
      if (message.op === 'health') {
        process.nextTick(() => proc.stdout.write(`${JSON.stringify({ id: message.id, engine: 'mlx', model: 'fixture' })}\n`));
      }
    });
    daemons.push(proc);
    process.nextTick(() => proc.stdout.write(`${JSON.stringify({ type: 'ready', engine: 'mlx', model: 'fixture', warm: true })}\n`));
    return proc;
  };
  let createVoiceController;
  try {
    ({ createVoiceController } = require('./voice-main.js'));
  } finally {
    childProcess.spawn = originalSpawn;
  }
  const handlers = new Map();
  const origin = 'http://127.0.0.1:3100';
  const controller = createVoiceController({
    ipcMain: {
      handle: (channel, fn) => handlers.set(channel, fn),
      removeHandler: (channel) => handlers.delete(channel),
    },
    getAppUrl: () => origin,
    scriptsDir: __dirname,
    pythonBin: process.execPath,
    sttRuntimeDir: '/fixture/not-installed',
    idleShutdownMs: 100,
  });
  let socket;
  try {
    await controller.start();
    assert.equal(daemons.length, 0);
    const connect = await handlers.get('voice:get-connection')({ senderFrame: { url: origin } });
    assert.equal(connect.status.state, 'ready');
    assert.equal(daemons.length, 1);
    socket = new WebSocket(`${connect.url}?token=${connect.token}`, { origin });
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    const ready = nextMessage(socket, 'ready');
    socket.send(JSON.stringify({ t: 'start' }));
    await ready;
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(daemons[0].killed, false, 'active capture must keep its daemon');

    const closed = new Promise((resolve) => socket.once('close', resolve));
    socket.send(JSON.stringify({ t: 'stop' }));
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(daemons[0].killed, true, 'last closed capture releases the daemon');
    assert.equal(controller.status().state, 'stopped');

    const reopened = await handlers.get('voice:get-connection')({ senderFrame: { url: origin } });
    assert.equal(reopened.status.state, 'ready');
    assert.equal(daemons.length, 2, 'later local voice use gets a fresh daemon');
  } finally {
    socket?.terminate();
    await controller.dispose();
  }
});

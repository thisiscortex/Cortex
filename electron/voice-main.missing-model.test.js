const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');

test('first local voice request retains a missing-model recovery status', async () => {
  const originalSpawn = childProcess.spawn;
  let daemonStarts = 0;
  childProcess.spawn = (_exe, args) => {
    const proc = new EventEmitter();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.killed = false;
    proc.stdin = { write() {} };
    proc.kill = () => { proc.killed = true; process.nextTick(() => proc.emit('exit', 1, 'SIGTERM')); return true; };
    if (args.includes('-c')) {
      process.nextTick(() => proc.emit('exit', 0, null));
    } else {
      daemonStarts += 1;
      process.nextTick(() => {
        proc.stdout.write(`${JSON.stringify({
          type: 'startup_error', code: 'model_missing', engine: 'mlx',
          model: 'mlx-community/whisper-small-mlx',
          error: 'Local speech model is missing',
          install_command: 'Install the verified speech model',
        })}\n`);
        proc.stdout.end();
        proc.emit('exit', 1, null);
      });
    }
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
      handle: (name, fn) => handlers.set(name, fn),
      removeHandler: (name) => handlers.delete(name),
    },
    getAppUrl: () => origin,
    scriptsDir: __dirname,
    pythonBin: process.execPath,
    sttRuntimeDir: '/fixture/not-installed',
  });
  try {
    await controller.start();
    assert.equal(daemonStarts, 0);
    const connection = await handlers.get('voice:get-connection')({ senderFrame: { url: origin } });
    assert.equal(daemonStarts, 1);
    assert.equal(connection.status.state, 'unavailable');
    assert.equal(connection.status.code, 'model_missing');
    assert.equal(connection.status.model, 'mlx-community/whisper-small-mlx');
    assert.equal(connection.status.installCommand, 'Install the verified speech model');
  } finally {
    await controller.dispose();
  }
});

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('explicit recovery activates a prebuilt STT component and preserves setup progress', async () => {
  const previousEngine = process.env.CORTEX_STT_ENGINE;
  process.env.CORTEX_STT_ENGINE = 'mlx';
  const originalSpawn = childProcess.spawn;
  const scripts = [];
  let daemonStarts = 0;
  let createdVenv = false;
  childProcess.spawn = (_executable, args, options) => {
    const proc = new EventEmitter();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.killed = false;
    proc.stdin = { write: (line) => {
      const request = JSON.parse(line);
      if (request.op === 'health') process.nextTick(() => proc.stdout.write(`${JSON.stringify({ id: request.id, engine: 'mlx', model: 'fixture' })}\n`));
    } };
    proc.kill = (signal = 'SIGTERM') => {
      if (proc.killed) return false;
      proc.killed = true;
      process.nextTick(() => proc.emit('exit', 0, signal));
      return true;
    };
    if (args.includes('-c')) {
      process.nextTick(() => proc.emit('exit', 0, null));
    } else if (args.includes('-m') && args.includes('venv')) {
      createdVenv = true;
      process.nextTick(() => proc.emit('exit', 0, null));
    } else if (args.includes('--install')) {
      scripts.push(args.find((part) => String(part).endsWith('.py')));
      assert.equal(options.env.CORTEX_STT_IMMUTABLE_RUNTIME, '1');
      process.nextTick(() => {
        proc.stdout.write(`${JSON.stringify({ type: 'install_progress', stage: 'model', engine: 'mlx', model: 'mlx-community/whisper-small-mlx' })}\n`);
        proc.stdout.write(`${JSON.stringify({ type: 'install_complete', engine: 'mlx', model: 'mlx-community/whisper-small-mlx' })}\n`);
        proc.emit('exit', 0, null);
      });
    } else {
      daemonStarts += 1;
      scripts.push(args.find((part) => String(part).endsWith('.py')));
      process.nextTick(() => {
        if (daemonStarts === 1) {
          proc.stdout.write(`${JSON.stringify({ type: 'startup_error', code: 'model_missing', engine: 'mlx', model: 'mlx-community/whisper-small-mlx', error: 'Model missing' })}\n`);
          proc.emit('exit', 1, null);
        } else {
          proc.stdout.write(`${JSON.stringify({ type: 'ready', engine: 'mlx', model: 'mlx-community/whisper-small-mlx', warm: true })}\n`);
        }
      });
    }
    return proc;
  };
  let createVoiceController;
  try { ({ createVoiceController } = require('./voice-main.js')); }
  finally { childProcess.spawn = originalSpawn; }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-prebuilt-'));
  const handlers = new Map();
  const origin = 'http://127.0.0.1:3100';
  const events = [];
  const rejoinedEvents = [];
  let requested = 0;
  let releaseReady;
  const controller = createVoiceController({
    ipcMain: {
      handle: (name, fn) => handlers.set(name, fn),
      removeHandler: (name) => handlers.delete(name),
    },
    getAppUrl: () => origin,
    scriptsDir: scratch,
    pythonBin: process.execPath,
    sttRuntimeDir: path.join(scratch, 'stt-state'),
    runtimeInstaller: async (_component, { onProgress }) => {
      requested += 1;
      onProgress({ stage: 'runtime_download', component: 'stt', receivedBytes: 100, totalBytes: 100 });
      onProgress({ stage: 'runtime_extract', component: 'stt' });
      return new Promise((resolve) => { releaseReady = resolve; });
    },
  });
  try {
    await controller.start();
    const first = await handlers.get('voice:get-connection')({ senderFrame: { url: origin } });
    assert.equal(first.status.code, 'model_missing');
    const firstInstall = handlers.get('voice:install')({
      senderFrame: { url: origin },
      sender: { isDestroyed: () => false, send: (_channel, progress) => events.push(progress) },
    });
    const activeStatus = await handlers.get('voice:get-status')({ senderFrame: { url: origin } });
    assert.equal(activeStatus.state, 'installing');
    assert.equal(activeStatus.progress.stage, 'runtime_extract');
    const rejoined = handlers.get('voice:install')({
      senderFrame: { url: origin },
      sender: { isDestroyed: () => false, send: (_channel, progress) => rejoinedEvents.push(progress) },
    });
    assert.equal(rejoinedEvents[0]?.stage, 'runtime_extract', 'a new renderer sees the current stage immediately');
    releaseReady({ state: 'ready', runtime: { python: process.execPath, script: '/fixture/external-stt.py' } });
    const [restored, restoredRejoined] = await Promise.all([firstInstall, rejoined]);
    assert.equal(restored.state, 'ready', JSON.stringify({ restored, events, scripts, createdVenv }));
    assert.equal(restoredRejoined.state, 'ready');
    assert.equal(requested, 1);
    assert.equal(createdVenv, false, 'prebuilt install must not create another Python environment');
    assert.ok(scripts.slice(1).every((script) => script === '/fixture/external-stt.py'));
    assert.ok(events.some((event) => event.stage === 'runtime_download' && event.receivedBytes === 100));
    assert.ok(events.some((event) => event.stage === 'model'));
    assert.ok(events.some((event) => event.stage === 'complete'));
  } finally {
    await controller.dispose();
    fs.rmSync(scratch, { recursive: true, force: true });
    if (previousEngine === undefined) delete process.env.CORTEX_STT_ENGINE;
    else process.env.CORTEX_STT_ENGINE = previousEngine;
  }
});

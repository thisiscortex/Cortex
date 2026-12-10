import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const { createVoiceController } = require('./electron/voice-main.js');
const { installedVoiceRuntime } = require('./electron/voice-runtime-main.js');
const WebSocket = require('ws');
const externalRoot = process.argv[2];
if (!externalRoot || !path.isAbsolute(externalRoot)) {
  throw new Error('Pass an absolute voice source or extracted artifact root');
}
const artifact = fs.existsSync(path.join(externalRoot, 'manifest.json'));
const externalRuntime = artifact
  ? installedVoiceRuntime('stt', { root: path.resolve(externalRoot, '..', '..') })
  : null;
if (artifact) assert.ok(externalRuntime, 'extracted runtime must pass host manifest/OS/hash validation');
const pythonBin = process.env.CORTEX_VOICE_VERIFY_PYTHON
  || externalRuntime?.python || '';
if (!pythonBin || !path.isAbsolute(pythonBin)) throw new Error('CORTEX_VOICE_VERIFY_PYTHON is required for source checks');
const scriptsDir = artifact ? path.join(externalRoot, 'runtime') : path.join(externalRoot, 'packages', 'stt');
assert.equal(fs.statSync(path.join(scriptsDir, 'stt_daemon.py')).isFile(), true);
assert.equal(fs.statSync(pythonBin).isFile(), true);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-repo-check-'));
process.env.HF_HUB_OFFLINE = '1';
process.env.TRANSFORMERS_OFFLINE = '1';
process.env.HF_HUB_DISABLE_TELEMETRY = '1';
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.CORTEX_STT_ENGINE = 'mlx';
const handlers = new Map();
const origin = 'http://127.0.0.1:39099';
const controller = createVoiceController({
  ipcMain: {
    handle: (name, fn) => handlers.set(name, fn),
    removeHandler: (name) => handlers.delete(name),
  },
  getAppUrl: () => origin,
  scriptsDir,
  pythonBin,
  sttRuntimeDir: scratch,
  idleShutdownMs: 250,
  externalRuntime,
});
let socket;
const startedAt = Date.now();
function messageOfType(type, timeoutMs = 90_000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for ${type}`)); }, timeoutMs);
    const onMessage = (buffer) => {
      const value = JSON.parse(String(buffer));
      if (value.t !== type) return;
      cleanup();
      resolve(value);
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
try {
  await controller.start();
  assert.equal(controller.status().state, 'stopped');
  const connection = await handlers.get('voice:get-connection')({ senderFrame: { url: origin } });
  assert.equal(connection.status.state, 'ready');
  assert.equal(connection.status.engine, 'mlx');
  socket = new WebSocket(`${connection.url}?token=${connection.token}`, { origin });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const ready = messageOfType('ready');
  socket.send(JSON.stringify({ t: 'start' }));
  await ready;
  socket.send(JSON.stringify({ t: 'speech_start' }));
  socket.send(Buffer.alloc(16_000 * 2 / 4)); // 250 ms of synthetic silence, 16 kHz PCM16LE.
  const final = messageOfType('final');
  socket.send(JSON.stringify({ t: 'endpoint' }));
  const transcript = await final;
  assert.equal(typeof transcript.text, 'string');
  const closed = new Promise((resolve) => socket.once('close', resolve));
  socket.send(JSON.stringify({ t: 'stop' }));
  await closed;
  const deadline = Date.now() + 12_000;
  while (controller.status().state !== 'stopped' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(controller.status().state, 'stopped', 'model process must exit after its last voice session');
  console.log(JSON.stringify({ ok: true, engine: connection.status.engine, model: connection.status.model, elapsedMs: Date.now() - startedAt }));
} finally {
  socket?.terminate();
  await controller.dispose();
  fs.rmSync(scratch, { recursive: true, force: true });
}

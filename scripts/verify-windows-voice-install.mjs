import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// Explicit live gate: downloads fixed packages/model into a fresh temporary root.
const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { createVoiceController } = require('../electron/voice-main');
const { installWindowsPocketVoice } = require('../electron/voice-windows-install');
assert.equal(process.platform, 'win32', 'This live installer gate requires Windows');
const scriptsDir = path.resolve(process.argv[2] || 'scripts');
const python = process.argv[3];
assert.ok(python && path.isAbsolute(python), 'Pass a working Python 3.12 executable');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-voice-live-'));
const ttsRoot = path.join(root, 'voice-tts');
const sttRoot = path.join(root, 'voice-stt');
const baseRoot = path.join(root, 'base-python');
const events = [];
const origin = 'http://127.0.0.1:3100';
const handlers = new Map();
const event = (value) => {
  events.push({ at: new Date().toISOString(), ...value });
  if (!value.receivedBytes) console.log(JSON.stringify(value));
};
const controller = createVoiceController({
  ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
  getAppUrl: () => origin, scriptsDir, pythonBin: path.join(baseRoot, 'Scripts', 'python.exe'), sttRuntimeDir: sttRoot,
  windowsPocketInstaller: (options) => installWindowsPocketVoice({ ...options, root: ttsRoot }),
});
const trusted = { senderFrame: { url: origin }, sender: { isDestroyed: () => false, send: (_channel, value) => event(value) } };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let socket;
const result = { ok: false, root, scriptsDir, events };
console.log(`Fresh Windows voice evidence: ${root}`);
try {
  // A fresh managed runtime makes the actual missing-package/setup path observable.
  execFileSync(python, ['-m', 'venv', baseRoot], { windowsHide: true, timeout: 120000 });
  await controller.start();
  await assert.rejects(handlers.get('voice:install-tts')({ senderFrame: { url: 'https://untrusted.invalid' } }));
  await handlers.get('voice:get-connection')(trusted);
  const deadline = Date.now() + 60000;
  while (controller.status().state === 'warming' && Date.now() < deadline) await wait(100);
  assert.equal(controller.status().state, 'unavailable', 'Fresh STT must require explicit installation');
  result.stt = await handlers.get('voice:install')(trusted);
  assert.equal(controller.status().state, 'ready');
  result.tts = await handlers.get('voice:install-tts')(trusted);
  assert.equal(result.tts.state, 'ready');
  const ttsPython = path.join(ttsRoot, '.venv', 'Scripts', 'python.exe');
  const phrase = 'The local voice installation is ready. Cortex can speak and understand this sentence.';
  const pcm = await new Promise((resolve, reject) => {
    const child = spawn(ttsPython, [path.join(scriptsDir, 'tts_pocket.py')], {
      windowsHide: true, env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONUTF8: '1',
        CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR: path.join(scriptsDir, 'voice-assets'),
        CORTEX_VOICE_TTS_POCKET_MODEL_DIR: path.join(ttsRoot, 'pocket-model'),
        CORTEX_VOICE_TTS_POCKET_STATE: path.join(ttsRoot, 'profiles', 'jarvis', 'pocket.safetensors') },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', () => {});
    const timer = setTimeout(() => { child.kill(); reject(new Error('TTS PCM timed out')); }, 120000);
    child.once('error', reject);
    child.once('close', (code) => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`TTS exited ${code}`)); });
    child.stdin.end(JSON.stringify({ text: phrase }));
  });
  assert.ok(pcm.length > 48000 && pcm.length % 2 === 0);
  result.pcmBytes = pcm.length;
  // Convert known generated 24 kHz PCM to the production bridge's 16 kHz input.
  const input = Buffer.alloc(Math.floor(pcm.length / 3) * 2);
  for (let i = 0; i < input.length / 2; i++) {
    const source = i * 1.5;
    const a = pcm.readInt16LE(Math.floor(source) * 2);
    const b = pcm.readInt16LE(Math.min(Math.ceil(source), pcm.length / 2 - 1) * 2);
    input.writeInt16LE(Math.round(a + (b - a) * (source % 1)), i * 2);
  }
  const connection = controller.connectionInfo();
  socket = new WebSocket(`${connection.url}?token=${encodeURIComponent(connection.token)}`, { origin });
  result.transcription = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('STT round trip timed out')), 120000);
    socket.on('open', () => socket.send(JSON.stringify({ t: 'start' })));
    socket.on('error', reject);
    socket.on('message', (raw) => {
      const message = JSON.parse(String(raw));
      if (message.t === 'error') { clearTimeout(timer); reject(new Error(message.message)); }
      if (message.t === 'ready') {
        socket.send(JSON.stringify({ t: 'speech_start' }));
        for (let offset = 0; offset < input.length; offset += 32000) socket.send(input.subarray(offset, offset + 32000));
        socket.send(JSON.stringify({ t: 'endpoint' }));
      }
      if (message.t === 'final') { clearTimeout(timer); resolve(message); }
    });
  });
  assert.match(result.transcription.text, /local voice installation/i);
  assert.match(result.transcription.text, /speak.*understand/i);
  result.ok = true;
  console.log(JSON.stringify({ ok: true, pcmBytes: result.pcmBytes, transcription: result.transcription, root }));
} catch (error) {
  result.error = error.message;
  throw error;
} finally {
  socket?.close();
  await controller.dispose();
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(result, null, 2));
}

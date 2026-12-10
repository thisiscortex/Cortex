import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = process.cwd();
const require = createRequire(import.meta.url);

function findPackagedApp(directory) {
  if (!existsSync(directory)) return null;
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory() && entry.name.endsWith('.app')) return candidate;
    if (entry.isDirectory()) {
      const nested = findPackagedApp(candidate);
      if (nested) return nested;
    }
  }
  return null;
}

const app = process.env.CORTEX_PACKAGED_APP
  ? path.resolve(process.env.CORTEX_PACKAGED_APP)
  : findPackagedApp(path.join(root, 'dist-electron'));

assert.ok(app, 'No unpacked Cortex app found. Run `bun run dist:dir` first or set CORTEX_PACKAGED_APP.');
const resources = app.endsWith('.app')
  ? path.join(app, 'Contents', 'Resources')
  : path.join(app, 'resources');
const standalone = path.join(resources, 'standalone');
const daemon = path.join(standalone, 'scripts', 'stt_daemon.py');
const provisioner = path.join(standalone, 'scripts', 'provision-realtime-stt.sh');
const pocketTts = path.join(standalone, 'scripts', 'tts_pocket.py');
const jarvisVoiceState = path.join(standalone, 'scripts', 'voice-assets', 'jarvis-pocket.safetensors');
const pocketModelConfig = path.join(standalone, 'scripts', 'voice-assets', 'pocket-model', 'english.yaml');
const soundTouchMediaDir = path.join(standalone, '.next', 'static', 'media');
const sttRuntimeDir = process.env.CORTEX_STT_RUNTIME_DIR
  || (process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support', 'Cortex', 'voice-stt')
    : path.join(os.homedir(), '.cortex-ai-sessions-w3i', 'voice-stt'));

for (const required of [
  standalone,
  daemon,
  provisioner,
  pocketTts,
  jarvisVoiceState,
  pocketModelConfig,
  path.join(standalone, '.next', 'static'),
  soundTouchMediaDir,
  ...[
    'silero_vad_v5.onnx', 'vad.worklet.bundle.min.js',
    'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs',
  ].map((asset) => path.join(standalone, 'voice-assets', asset)),
]) assert.ok(existsSync(required), `Missing packaged realtime-voice asset: ${required}`);

assert.ok(
  readdirSync(soundTouchMediaDir).some((entry) => /^soundtouch-processor\..+\.js$/.test(entry)),
  'Missing packaged pitch-preserving SoundTouch AudioWorklet asset.',
);

assert.match(readFileSync(daemon, 'utf8'), /Persistent local speech-to-text service/);
assert.match(readFileSync(provisioner, 'utf8'), /mlx-community\/whisper-small-mlx/);
assert.doesNotMatch(readFileSync(provisioner, 'utf8'), /whisper-large-v3-turbo/);
assert.match(readFileSync(pocketTts, 'utf8'), /Persistent Pocket TTS helper/);
assert.equal(
  createHash('sha256').update(readFileSync(jarvisVoiceState)).digest('hex'),
  '3df5a2355cb6fa1fda5408d9099000ea966b741730ee320f6e6aadd4d7df75e5',
);
assert.match(readFileSync(pocketModelConfig, 'utf8'), /__CORTEX_POCKET_MODEL__/);
assert.ok(
  !existsSync(path.join(standalone, 'scripts', 'voice-assets', 'pocket-model', 'model.safetensors')),
  'Pocket model weights must remain a separate release asset, not app-bundled.',
);
assert.ok(
  !existsSync(path.join(standalone, 'scripts', 'voice-assets', 'pocket-model', 'tokenizer.model')),
  'Pocket tokenizer must remain a separate release asset, not app-bundled.',
);

if (process.env.CORTEX_VERIFY_VOICE_DAEMON === '1') {
  const { createVoiceController, readManagedSttProfile, selectedSttEngine } = require('../electron/voice-main.js');
  // This verifier runs under plain Node; Electron alone provides
  // process.getSystemVersion(). Reconstruct the same backend choice from the
  // actual macOS version so an MLX profile is not mistaken for Intel Whisper.
  if (!process.env.CORTEX_STT_ENGINE && process.platform === 'darwin' && process.arch === 'arm64') {
    const macosVersion = execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
    process.env.CORTEX_STT_ENGINE = selectedSttEngine(
      process.platform, process.arch, process.env, readManagedSttProfile(sttRuntimeDir), macosVersion,
    );
  }
  const handlers = new Map();
  const controller = createVoiceController({
    ipcMain: {
      handle: (name, handler) => handlers.set(name, handler),
      removeHandler: (name) => handlers.delete(name),
    },
    getAppUrl: () => 'http://127.0.0.1:3000',
    scriptsDir: path.join(standalone, 'scripts'),
    sttRuntimeDir,
  });
  let status;
  try {
    await controller.start();
    assert.equal(controller.status().state, 'stopped', 'packaged Electron startup must leave STT dormant');
    const connection = await handlers.get('voice:get-connection')({
      senderFrame: { url: 'http://127.0.0.1:3000' },
    });
    assert.match(connection.url, /^ws:\/\/127\.0\.0\.1:\d+\/voice$/);
    const deadline = Date.now() + 20_000;
    status = connection.status;
    while (status.state === 'warming' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      status = controller.status();
    }
  } finally {
    await controller.dispose();
  }
  assert.equal(status?.state, 'ready', `Packaged STT daemon did not become ready: ${JSON.stringify(status)}`);
}

console.log(`packaged realtime-voice verification passed: ${app}`);

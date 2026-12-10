import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(core, 'package.json'));
const { RELEASES, installVoiceRuntime } = require('./electron/voice-runtime-install.js');
const { MODEL_RELEASE_BYTES, provisionPocketVoice } = require('./electron/voice-pocket-install.js');
if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('The pinned voice release requires Apple Silicon macOS 26');
}
const macosVersion = execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
if (Number(macosVersion.split('.')[0]) < 26) throw new Error('This release requires macOS 26');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-live-release-'));
const runtimeRoot = path.join(root, 'runtime');
const modelRoot = path.join(root, 'pocket-state');
const stages = { stt: [], tts: [] };
try {
  const signal = AbortSignal.timeout(10 * 60_000);
  const stt = await installVoiceRuntime('stt', {
    root: runtimeRoot, platform: 'darwin', arch: 'arm64', macosVersion, signal,
    onProgress: (event) => stages.stt.push(event),
  });
  assert.equal(stt.state, 'ready');
  assert.ok(stages.stt.some((item) => item.stage === 'runtime_download'
    && item.receivedBytes === RELEASES.stt.bytes));
  assert.ok(stages.stt.some((item) => item.stage === 'runtime_ready'));
  const sttProof = execFileSync(process.execPath, [path.join(core, 'scripts', 'verify-voice-repository-runtime.mjs'), stt.runtime.root], {
    cwd: core, encoding: 'utf8', timeout: 180_000,
    env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
  });
  assert.match(sttProof, /"ok":true/);

  const tts = await installVoiceRuntime('tts', {
    root: runtimeRoot, platform: 'darwin', arch: 'arm64', macosVersion, signal,
    onProgress: (event) => stages.tts.push(event),
    qualify: (candidate) => provisionPocketVoice(candidate, {
      root: modelRoot,
      bundledAssets: path.join(core, 'scripts', 'voice-assets'),
      signal,
      onProgress: (event) => stages.tts.push(event),
    }),
  });
  assert.equal(tts.state, 'ready');
  assert.ok(stages.tts.some((item) => item.stage === 'runtime_download'
    && item.receivedBytes === RELEASES.tts.bytes));
  assert.ok(stages.tts.some((item) => item.stage === 'model_download'
    && item.receivedBytes === MODEL_RELEASE_BYTES));
  assert.ok(stages.tts.some((item) => item.stage === 'runtime_ready'));
  const ttsProof = execFileSync('bun', [path.join(core, 'scripts', 'verify-voice-tts-artifact.ts'), runtimeRoot], {
    cwd: core, encoding: 'utf8', timeout: 180_000,
    env: {
      ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1',
      CORTEX_VOICE_TTS_POCKET_MODEL_DIR: path.join(modelRoot, 'pocket-model'),
      CORTEX_VOICE_TTS_POCKET_STATE: path.join(modelRoot, 'profiles', 'jarvis', 'pocket.safetensors'),
    },
  });
  assert.match(ttsProof, /"ok":true/);
  console.log(JSON.stringify({
    liveReleaseQualified: true,
    target: 'darwin-arm64-macos26',
    stt: { bytes: RELEASES.stt.bytes, stages: [...new Set(stages.stt.map((item) => item.stage))] },
    tts: { bytes: RELEASES.tts.bytes, modelBytes: MODEL_RELEASE_BYTES,
      stages: [...new Set(stages.tts.map((item) => item.stage))] },
  }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

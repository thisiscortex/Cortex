import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(core, 'package.json'));
const { installVoiceRuntime, selectVoiceRuntimeRelease } = require('./electron/voice-runtime-install.js');
const { MODEL_RELEASE_BYTES, provisionPocketVoice } = require('./electron/voice-pocket-install.js');
const component = process.argv[2];
const archive = path.resolve(process.argv[3] || '');
const modelArchive = process.argv[4] ? path.resolve(process.argv[4]) : null;
if (!['stt', 'tts'].includes(component) || !fs.statSync(archive).isFile()) {
  throw new Error('Pass stt|tts and one exact release archive');
}
const macosVersion = execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
const expected = selectVoiceRuntimeRelease(component, {
  platform: process.platform,
  arch: process.arch,
  macosVersion,
});
if (!expected) throw new Error(`No qualified ${component} release exists for this host`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-install-'));
const modelRoot = path.join(root, 'pocket-state');
const stages = [];
let modelDownloads = 0;
try {
  const qualify = component === 'tts' && modelArchive
    ? (candidate) => provisionPocketVoice(candidate, {
      root: modelRoot,
      bundledAssets: path.join(core, 'scripts', 'voice-assets'),
      fetchImpl: async (url) => {
        modelDownloads += 1;
        assert.match(url, /^https:\/\/github\.com\/thisiscortex\/pocket-tts-model-weight-dist\/releases\/download\//);
        const response = new Response(Readable.toWeb(fs.createReadStream(modelArchive)), { status: 200 });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      onProgress: (event) => stages.push(event),
    }) : undefined;
  const result = await installVoiceRuntime(component, {
    root, platform: process.platform, arch: process.arch, macosVersion,
    fetchImpl: async (url) => {
      assert.equal(url.endsWith(`/${expected.archive}`), true);
      const response = new Response(Readable.toWeb(fs.createReadStream(archive)), { status: 200 });
      Object.defineProperty(response, 'url', { value: url });
      return response;
    },
    onProgress: (value) => stages.push(value),
    ...(qualify ? { qualify } : {}),
  });
  assert.equal(result.state, 'ready');
  assert.equal(result.runtime.version, '0.1.1');
  assert.ok(stages.some((value) => value.stage === 'runtime_download' && value.receivedBytes === expected.bytes));
  assert.ok(stages.some((value) => value.stage === 'runtime_extract'));
  assert.ok(stages.some((value) => value.stage === 'runtime_ready'));
  if (qualify) {
    assert.equal(fs.statSync(modelArchive).size, MODEL_RELEASE_BYTES);
    assert.equal(modelDownloads, 1);
    assert.ok(stages.some((value) => value.stage === 'model_download' && value.receivedBytes === MODEL_RELEASE_BYTES));
    assert.ok(stages.some((value) => value.stage === 'profile_verify'));
  }
  const repeated = await installVoiceRuntime(component, {
    root, platform: process.platform, arch: process.arch, macosVersion,
    fetchImpl: () => { throw new Error('An unchanged artifact must not download again'); },
    ...(qualify ? { qualify } : {}),
  });
  assert.equal(repeated.state, 'ready');
  if (qualify) assert.equal(modelDownloads, 1, 'a verified Pocket model must not download twice');
  const status = component === 'stt'
    ? execFileSync(process.execPath, [path.join(core, 'scripts', 'verify-voice-repository-runtime.mjs'), path.join(root, 'stt', 'current')], {
      cwd: core,
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
      encoding: 'utf8', timeout: 120_000,
    })
    : execFileSync('bun', [path.join(core, 'scripts', 'verify-voice-tts-artifact.ts'), root], {
      cwd: core,
      env: {
        ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1',
        ...(qualify ? {
          CORTEX_VOICE_TTS_POCKET_STATE: path.join(modelRoot, 'profiles', 'jarvis', 'pocket.safetensors'),
          CORTEX_VOICE_TTS_POCKET_MODEL_DIR: path.join(modelRoot, 'pocket-model'),
        } : {}),
      },
      encoding: 'utf8', timeout: 120_000,
    });
  assert.match(status, /"ok":true/);
  console.log(JSON.stringify({ installedAndExercised: true, component, stages: [...new Set(stages.map((value) => value.stage))] }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

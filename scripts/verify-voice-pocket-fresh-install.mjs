import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(core, 'package.json'));
const { installedVoiceRuntime } = require('./electron/voice-runtime-main.js');
const { MODEL_RELEASE_BYTES, MODEL_RELEASE_SHA256, provisionPocketVoice } = require('./electron/voice-pocket-install.js');
const modelArchive = process.argv[2];
const voiceRoot = process.argv[3];
if (!modelArchive || !voiceRoot || !path.isAbsolute(modelArchive) || !path.isAbsolute(voiceRoot)) {
  throw new Error('Pass absolute Pocket model archive and installed voice runtime root');
}
assert.equal(fs.statSync(modelArchive).size, MODEL_RELEASE_BYTES);
assert.equal(createHash('sha256').update(fs.readFileSync(modelArchive)).digest('hex'), MODEL_RELEASE_SHA256);
const runtime = installedVoiceRuntime('tts', { root: voiceRoot, platform: 'darwin', arch: 'arm64', macosVersion: '26.7' });
assert.ok(runtime);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-pocket-fresh-'));
const stages = [];
let downloads = 0;
try {
  const first = await provisionPocketVoice(runtime, {
    root: scratch,
    bundledAssets: path.join(core, 'scripts', 'voice-assets'),
    fetchImpl: async (url) => {
      downloads += 1;
      assert.match(url, /^https:\/\/github\.com\/thisiscortex\/pocket-tts-model-weight-dist\/releases\/download\//);
      const response = new Response(Readable.toWeb(fs.createReadStream(modelArchive)), { status: 200 });
      Object.defineProperty(response, 'url', { value: url });
      return response;
    },
    onProgress: (value) => stages.push(value),
  });
  assert.equal(first.state, 'ready');
  assert.equal(downloads, 1);
  assert.ok(stages.some((value) => value.stage === 'model_download' && value.receivedBytes === MODEL_RELEASE_BYTES));
  assert.ok(stages.some((value) => value.stage === 'model_verify'));
  assert.ok(stages.some((value) => value.stage === 'profile_verify'));
  assert.ok(stages.some((value) => value.stage === 'ready'));
  const second = await provisionPocketVoice(runtime, {
    root: scratch,
    bundledAssets: path.join(core, 'scripts', 'voice-assets'),
    fetchImpl: () => { throw new Error('A verified model must not download twice'); },
  });
  assert.equal(second.state, 'ready');
  assert.equal(downloads, 1);
  const profile = path.join(scratch, 'profiles', 'jarvis', 'pocket.safetensors');
  assert.equal(fs.statSync(profile).size > 0, true);
  fs.writeFileSync(profile, 'different user voice');
  await assert.rejects(() => provisionPocketVoice(runtime, {
    root: scratch,
    bundledAssets: path.join(core, 'scripts', 'voice-assets'),
    fetchImpl: () => { throw new Error('A verified model must not download twice'); },
  }), /profile differs/);
  assert.equal(fs.readFileSync(profile, 'utf8'), 'different user voice');
  console.log(JSON.stringify({ freshModelAndProfile: true, reusedWithoutFetch: true, protectedDistinctProfile: true }));
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

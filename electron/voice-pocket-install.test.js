const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { allowedModelReleaseUrl, modelReady, provisionPocketVoice } = require('./voice-pocket-install');

const bundledAssets = path.join(__dirname, '..', 'scripts', 'voice-assets');

test('Pocket download accepts only the fixed vendor release and HTTPS asset redirect', () => {
  assert.equal(allowedModelReleaseUrl('https://github.com/thisiscortex/pocket-tts-model-weight-dist/releases/download/pocket-tts-v2.1.0-english-1/Pocket-English-model.tar.gz'), true);
  assert.equal(allowedModelReleaseUrl('https://release-assets.githubusercontent.com/file'), true);
  assert.equal(allowedModelReleaseUrl('https://attacker.invalid/file'), false);
  assert.equal(allowedModelReleaseUrl('http://github.com/thisiscortex/pocket-tts-model-weight-dist/file'), false);
});

test('failed Pocket download cannot activate model or create a Jarvis profile', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-pocket-failure-'));
  try {
    const response = new Response('corrupt release', { status: 200 });
    Object.defineProperty(response, 'url', { value: 'https://github.com/thisiscortex/pocket-tts-model-weight-dist/releases/download/pocket-tts-v2.1.0-english-1/Pocket-English-model.tar.gz' });
    await assert.rejects(() => provisionPocketVoice({ python: '/fixture/python', script: '/fixture/tts_pocket.py', root: '/fixture/runtime' }, {
      root, bundledAssets, fetchImpl: async () => response,
    }), /exact byte and SHA-256/);
    assert.equal(await modelReady(path.join(root, 'pocket-model')), false);
    assert.equal(fs.existsSync(path.join(root, 'profiles', 'jarvis', 'pocket.safetensors')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('existing nonmatching voice profile is not replaced during qualification', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-pocket-profile-'));
  const target = path.join(root, 'profiles', 'jarvis', 'pocket.safetensors');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'user-owned distinct voice');
  try {
    // A model is not available in this hermetic fixture; download failure is
    // allowed, but a user profile must remain byte identical after every exit.
    const response = new Response('bad', { status: 200 });
    Object.defineProperty(response, 'url', { value: 'https://github.com/thisiscortex/pocket-tts-model-weight-dist/releases/download/pocket-tts-v2.1.0-english-1/Pocket-English-model.tar.gz' });
    await assert.rejects(() => provisionPocketVoice({ python: '/fixture/python', script: '/fixture/tts_pocket.py', root: '/fixture/runtime' }, {
      root, bundledAssets, fetchImpl: async () => response,
    }));
    assert.equal(fs.readFileSync(target, 'utf8'), 'user-owned distinct voice');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

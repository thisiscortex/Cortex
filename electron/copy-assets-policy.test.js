const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  assertPackagedCuaDriverAssets,
  createBundledAddonCopyPolicy,
  shouldCopyScriptAsset,
  shouldCopyBundledAddonAsset,
} = require('./copy-assets-policy.js');

test('script policy preserves runtime assets and excludes tests, fixtures and caches', () => {
  const root = path.resolve('/workspace/scripts');
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'fixtures')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, '__pycache__', 'fixture.pyc')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, '.venv', 'bin', 'python')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'voice-assets', 'pocket-model', 'model.safetensors')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'voice-assets', 'pocket-model', 'tokenizer.model')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'voice-assets', 'pocket-model', 'english.yaml')), true);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'stt_daemon.py')), true);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'computer-mcp', 'server.mjs')), true);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'verify-anything.ts')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'verify-session-transcript-parser-artifact.mjs')), true);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'bench', 'session-memory-bench.mjs')), false);
  assert.equal(shouldCopyScriptAsset(root, path.join(root, 'electron-dev.js')), false);
  assert.equal(shouldCopyScriptAsset(root, path.resolve('/outside/fixture.wav')), false);
});

test('script policy keeps the Pocket model out of the app and drops the dev voice harness', () => {
  const root = path.resolve('/workspace/scripts');
  for (const rejected of [
    ['voice-assets', 'pocket-model', 'model.safetensors'], ['voice-assets', 'pocket-model', 'tokenizer.model'],
    ['voice-tests', 'fake_tts_daemon.py'], ['voice-tests', 'single-instance-worker.ts'],
  ]) assert.equal(shouldCopyScriptAsset(root, path.join(root, ...rejected)), false, rejected.join('/'));
  for (const kept of [['tts_pocket.py'], ['voice-assets', 'jarvis-pocket.safetensors'], ['voice-assets', 'pocket-model', 'english.yaml']]) {
    assert.equal(shouldCopyScriptAsset(root, path.join(root, ...kept)), true, kept.join('/'));
  }
});

test('bundled add-on policy applies generic secret and generated-state exclusions', () => {
  const root = path.resolve('/workspace/addons');
  const policy = createBundledAddonCopyPolicy(root);
  assert.equal(policy.filter(path.join(root, 'other-addon', 'README.md')), true);
  assert.equal(shouldCopyBundledAddonAsset(root, path.join(root, 'other-addon', '.env')), false);
  assert.equal(shouldCopyBundledAddonAsset(root, path.join(root, 'other-addon', '.env.example')), true);
  assert.equal(shouldCopyBundledAddonAsset(root, path.join(root, 'other-addon', 'node_modules', 'x.js')), false);
  assert.equal(shouldCopyBundledAddonAsset(root, path.join(root, 'other-addon', '.runtime', 'python')), false);
  assert.equal(shouldCopyBundledAddonAsset(root, path.resolve('/outside/addon.txt')), false);
});

test('packaged cua-driver verification rejects a symlink even with matching target bytes', (t) => {
  if (process.platform === 'win32') return;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-driver-packaging-symlink-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const addonRoot = path.join(root, 'cua-driver');
  fs.mkdirSync(addonRoot, { recursive: true });
  const outside = path.join(root, 'outside.txt');
  const body = Buffer.from('reviewed bytes\n');
  fs.writeFileSync(outside, body);
  fs.symlinkSync(outside, path.join(addonRoot, 'reviewed.txt'));
  const plan = { files: new Map([['reviewed.txt', {
    size: body.length,
    sha256: crypto.createHash('sha256').update(body).digest('hex'),
  }]]) };
  assert.throws(() => assertPackagedCuaDriverAssets(plan, root), /symlink/);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  allowedReleaseUrl,
  installVoiceRuntime,
  safeArchiveEntry,
  selectVoiceRuntimeRelease,
} = require('./voice-runtime-install');

test('release selector chooses exact macOS 14, 15 or 26 artifacts and nothing else', () => {
  const macos14Stt = selectVoiceRuntimeRelease('stt', {
    platform: 'darwin', arch: 'arm64', macosVersion: '14.7',
  });
  assert.deepEqual(macos14Stt, {
    releaseTag: 'v0.1.1-macos14-15',
    target: 'darwin-arm64-macos14',
    archive: 'cortex-voice-stt-0.1.1-darwin-arm64-macos14.tar.gz',
    bytes: 283213475,
    sha256: '6cf17a2d015540c0ac217afbd2e9493b3de8a8f0271c31939522ee84febff0c4',
  });
  const macos14Tts = selectVoiceRuntimeRelease('tts', {
    platform: 'darwin', arch: 'arm64', macosVersion: '14.7',
  });
  assert.deepEqual(macos14Tts, {
    releaseTag: 'v0.1.1-macos14-15',
    target: 'darwin-arm64-macos14',
    archive: 'cortex-voice-tts-0.1.1-darwin-arm64-macos14.tar.gz',
    bytes: 207124985,
    sha256: '24f17878263082548fcee6d16d9e5b2cd44f34aed2b3a8f268a9044d71ecb826',
  });
  const macos15Tts = selectVoiceRuntimeRelease('tts', {
    platform: 'darwin', arch: 'arm64', macosVersion: '15.7',
  });
  assert.deepEqual(macos15Tts, {
    releaseTag: 'v0.1.1-macos14-15',
    target: 'darwin-arm64-macos15',
    archive: 'cortex-voice-tts-0.1.1-darwin-arm64-macos15.tar.gz',
    bytes: 207127906,
    sha256: '0ebf224de4f242b814021cab2b734abe0944a90e4aa28371b81f6126fc0619f0',
  });
  const macos15Stt = selectVoiceRuntimeRelease('stt', {
    platform: 'darwin', arch: 'arm64', macosVersion: '15.7',
  });
  assert.deepEqual(macos15Stt, {
    releaseTag: 'v0.1.1-macos14-15',
    target: 'darwin-arm64-macos15',
    archive: 'cortex-voice-stt-0.1.1-darwin-arm64-macos15.tar.gz',
    bytes: 283208555,
    sha256: 'de19d4cb1e25edc09abb00bfd27db4dc4ce48e44b815f23aeb3fb52141c252e6',
  });
  assert.equal(selectVoiceRuntimeRelease('stt', {
    platform: 'darwin', arch: 'arm64', macosVersion: '26.0',
  })?.target, 'darwin-arm64-macos26');
  assert.equal(selectVoiceRuntimeRelease('stt', {
    platform: 'darwin', arch: 'arm64', macosVersion: '13.7',
  }), null);
  assert.equal(selectVoiceRuntimeRelease('stt', {
    platform: 'darwin', arch: 'x64', macosVersion: '15.7',
  }), null);
  assert.equal(selectVoiceRuntimeRelease('tts', {
    platform: 'win32', arch: 'arm64', macosVersion: '15.7',
  }), null);
  assert.equal(selectVoiceRuntimeRelease('missing', {
    platform: 'darwin', arch: 'arm64', macosVersion: '15.7',
  }), null);
});

test('archive inspection rejects traversal, symlink escapes and duplicates', () => {
  const seen = new Set();
  safeArchiveEntry({ path: './runtime/stt_daemon.py', type: 'File' }, seen);
  assert.throws(() => safeArchiveEntry({ path: './runtime/stt_daemon.py', type: 'File' }, seen), /duplicate/);
  assert.throws(() => safeArchiveEntry({ path: '../settings.json', type: 'File' }, new Set()), /unsafe/);
  assert.throws(() => safeArchiveEntry({ path: '/tmp/owned', type: 'File' }, new Set()), /unsafe/);
  assert.throws(() => safeArchiveEntry({ path: 'python/bin/pip', type: 'SymbolicLink', linkpath: '../../outside' }, new Set()), /unsafe/);
  safeArchiveEntry({ path: './python/bin/python3', type: 'SymbolicLink', linkpath: 'python3.12' }, new Set());
});

test('download only accepts the reviewed GitHub release and allowed redirect host', () => {
  assert.equal(allowedReleaseUrl('https://github.com/thisiscortex/cortex-voice-runtime/releases/download/v0.1.1/runtime.tar.gz'), true);
  assert.equal(allowedReleaseUrl('https://release-assets.githubusercontent.com/asset'), true);
  assert.equal(allowedReleaseUrl('https://attacker.example/release'), false);
  assert.equal(allowedReleaseUrl('http://github.com/thisiscortex/cortex-voice-runtime/releases/download/v0.1.1/a'), false);
});

test('unsupported or missing release keeps the existing runtime untouched', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-release-test-'));
  let fetches = 0;
  try {
    const unsupported = await installVoiceRuntime('stt', {
      root, platform: 'darwin', arch: 'arm64', macosVersion: '13.7',
      fetchImpl: () => { fetches++; throw new Error('must not fetch'); },
    });
    assert.equal(unsupported.state, 'unsupported');
    assert.equal(fetches, 0);
    const unavailable = await installVoiceRuntime('stt', {
      root, platform: 'darwin', arch: 'arm64', macosVersion: '26.7',
      fetchImpl: async () => ({ status: 404 }),
    });
    assert.equal(unavailable.state, 'unavailable');
    assert.equal(fs.existsSync(path.join(root, 'stt', 'current')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('incorrect archive bytes fail before activation', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-release-integrity-'));
  try {
    const existing = path.join(root, 'stt', 'current');
    fs.mkdirSync(existing, { recursive: true });
    fs.writeFileSync(path.join(existing, 'user-marker'), 'retain-existing-runtime');
    const response = new Response('tampered', { status: 200 });
    Object.defineProperty(response, 'url', { value: 'https://github.com/thisiscortex/cortex-voice-runtime/releases/download/v0.1.1/fixed.tar.gz' });
    await assert.rejects(() => installVoiceRuntime('stt', {
      root, platform: 'darwin', arch: 'arm64', macosVersion: '26.7',
      fetchImpl: async () => response,
    }), /exact byte and SHA-256/);
    assert.equal(fs.readFileSync(path.join(existing, 'user-marker'), 'utf8'), 'retain-existing-runtime');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

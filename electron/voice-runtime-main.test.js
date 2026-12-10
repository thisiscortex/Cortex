const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { installedVoiceRuntime } = require('./voice-runtime-main');

test('installed voice runtime accepts exact local artifact identity and rejects drift', {
  skip: process.platform === 'win32' ? 'macOS executable-mode and symlink fixture requires a POSIX host' : false,
}, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-artifact-test-'));
  const current = path.join(base, 'stt', 'current');
  fs.mkdirSync(path.join(current, 'runtime'), { recursive: true });
  fs.mkdirSync(path.join(current, 'python', 'bin'), { recursive: true });
  const script = path.join(current, 'runtime', 'stt_daemon.py');
  const lock = path.join(current, 'requirements.lock.txt');
  const python = path.join(current, 'python', 'bin', 'python3.12');
  fs.writeFileSync(script, 'print("trusted fixture")\n');
  fs.writeFileSync(lock, 'numpy==2.4.6\n');
  fs.writeFileSync(python, '#!/bin/sh\n', { mode: 0o755 });
  const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(path.join(current, 'manifest.json'), JSON.stringify({
    schemaVersion: 1, id: 'cortex-voice-runtime', component: 'stt', version: '0.1.0',
    target: 'darwin-arm64-macos26', minimumMacos: '26.0',
    python: 'python/bin/python3.12', script: 'runtime/stt_daemon.py',
    scriptSha256: hash(script), lockSha256: hash(lock),
    modelIncluded: false, voiceCloneIncluded: false,
  }));
  const options = { root: base, platform: 'darwin', arch: 'arm64', macosVersion: '26.7' };
  try {
    const installed = installedVoiceRuntime('stt', options);
    assert.equal(installed?.script, fs.realpathSync(script));
    assert.equal(installed?.python, fs.realpathSync(python));
    assert.equal(installedVoiceRuntime('stt', { ...options, macosVersion: '15.5' }), null);
    assert.equal(installedVoiceRuntime('stt', { ...options, arch: 'x64' }), null);
    fs.appendFileSync(script, '# changed after qualification\n');
    assert.equal(installedVoiceRuntime('stt', options), null, 'tampered source must not execute');
    fs.unlinkSync(script);
    fs.symlinkSync('/etc/hosts', script);
    assert.equal(installedVoiceRuntime('stt', options), null, 'external symlink must not execute');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

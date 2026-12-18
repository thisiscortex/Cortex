'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveDeskDive, targetIdFor } = require('./deskdive-resolve');

const DESCRIPTOR = {
  schemaVersion: 1,
  productVersion: '0.3.0',
  targets: {
    'mac-arm64': { verification: 'runtime-verified', binaryName: 'deskdive' },
    'win-x64': { verification: 'static-inspected', binaryName: 'deskdive.exe' },
  },
};

function fixture(t, { packaged }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskdive-resolve-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const descriptorDir = packaged ? path.join(root, 'standalone', 'addons', 'deskdive') : path.join(root, 'addons', 'deskdive');
  fs.mkdirSync(descriptorDir, { recursive: true });
  fs.writeFileSync(path.join(descriptorDir, 'runtime-descriptor.json'), JSON.stringify(DESCRIPTOR));
  const binDir = packaged ? path.join(root, 'deskdive') : path.join(root, 'build-resources', 'deskdive', 'mac-arm64');
  fs.mkdirSync(binDir, { recursive: true });
  const bin = path.join(binDir, 'deskdive');
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
  const base = packaged ? { isPackaged: true, resourcesPath: root } : { isPackaged: false, repoRoot: root };
  return { root, bin, base: { ...base, platform: 'darwin', arch: 'arm64' } };
}
const version = (v) => (file, args) => (args[0] === '--version' ? `deskdive ${v}\n` : '');

test('targetIdFor maps supported platforms only', () => {
  assert.equal(targetIdFor('darwin', 'arm64'), 'mac-arm64');
  assert.equal(targetIdFor('win32', 'x64'), 'win-x64');
  assert.equal(targetIdFor('linux', 'x64'), null);
  assert.equal(targetIdFor('darwin', 'ia32'), null);
});

test('resolves a healthy dev binary and reports the verification level', (t) => {
  const f = fixture(t, { packaged: false });
  const r = resolveDeskDive({ ...f.base, exec: version('0.3.0') });
  assert.equal(r.ok, true);
  assert.equal(r.binaryPath, f.bin);
  assert.equal(r.verification, 'runtime-verified');
  assert.equal(r.signature, 'unchecked');
});

test('packaged macOS requires a valid code signature', (t) => {
  const f = fixture(t, { packaged: true });
  const calls = [];
  const good = resolveDeskDive({ ...f.base, exec: (file, args) => { calls.push(file); return file.endsWith('codesign') ? '' : 'deskdive 0.3.0'; } });
  assert.equal(good.ok, true);
  assert.equal(good.signature, 'valid');
  assert.ok(calls.some((c) => c.endsWith('codesign')));
  const bad = resolveDeskDive({ ...f.base, exec: (file) => { if (file.endsWith('codesign')) throw new Error('nope'); return 'deskdive 0.3.0'; } });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.problems, ['signature_invalid']);
});

test('a packaged app ignores CORTEX_DESKDIVE_BIN, a dev run honors an absolute one', (t) => {
  const f = fixture(t, { packaged: true });
  const other = path.join(f.root, 'other-deskdive');
  fs.writeFileSync(other, '#!/bin/sh\n', { mode: 0o755 });
  const env = { CORTEX_DESKDIVE_BIN: other };
  const packaged = resolveDeskDive({ ...f.base, env, exec: (file) => (file.endsWith('codesign') ? '' : 'deskdive 0.3.0') });
  assert.equal(packaged.binaryPath, f.bin);
  const dev = fixture(t, { packaged: false });
  const devResult = resolveDeskDive({ ...dev.base, env, exec: version('0.3.0') });
  assert.equal(devResult.binaryPath, other);
  const relative = resolveDeskDive({ ...dev.base, env: { CORTEX_DESKDIVE_BIN: 'relative/deskdive' }, exec: version('0.3.0') });
  assert.equal(relative.binaryPath, dev.bin);
});

test('rejects missing, symlinked, non-executable and wrong-version binaries', (t) => {
  const f = fixture(t, { packaged: false });
  assert.deepEqual(resolveDeskDive({ ...f.base, exec: version('0.2.9') }).problems, ['version_mismatch']);
  assert.deepEqual(resolveDeskDive({ ...f.base, exec: () => 'something else' }).problems, ['version_output_unrecognized']);
  assert.deepEqual(resolveDeskDive({ ...f.base, exec: () => { throw new Error('boom'); } }).problems, ['version_probe_failed']);
  fs.chmodSync(f.bin, 0o644);
  assert.deepEqual(resolveDeskDive({ ...f.base, exec: version('0.3.0') }).problems, ['binary_not_executable']);
  fs.rmSync(f.bin);
  fs.symlinkSync('/bin/sh', f.bin);
  assert.deepEqual(resolveDeskDive({ ...f.base, exec: version('0.3.0') }).problems, ['binary_not_regular_file']);
  fs.rmSync(f.bin);
  assert.deepEqual(resolveDeskDive({ ...f.base, exec: version('0.3.0') }).problems, ['binary_missing']);
});

test('reports an unsupported platform, an unreadable descriptor and an unpinned target', (t) => {
  const f = fixture(t, { packaged: false });
  assert.deepEqual(resolveDeskDive({ ...f.base, platform: 'linux' }).problems, ['platform_unsupported']);
  assert.deepEqual(resolveDeskDive({ ...f.base, arch: 'x64' }).problems, ['target_not_pinned']);
  assert.deepEqual(resolveDeskDive({ isPackaged: false, repoRoot: path.join(f.root, 'nowhere'), platform: 'darwin', arch: 'arm64' }).problems, ['descriptor_unreadable']);
});

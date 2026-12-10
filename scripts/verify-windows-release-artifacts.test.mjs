import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { verifyWindowsReleaseArtifacts } from './verify-windows-release-artifacts.mjs';

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-release-archive-test-'));
const unpacked = path.join(temporary, 'dist-electron', 'win-unpacked');
const standalone = path.join(unpacked, 'resources', 'standalone');
const supportRoot = path.join(temporary, 'support-source');
const install = path.join(temporary, 'install.ps1');
const zip = path.join(temporary, 'Cortex-win-x64.zip');
const support = path.join(temporary, 'support.tar.gz');
const stamp = { tag: 'v1.2.3', commit: 'a'.repeat(40), builtAt: '2026-10-01T00:00:00Z', publishRepo: 'example/dist' };
const profile = { appId: 'com.local.cortex', productName: 'Cortex' };
const options = { root: temporary, tag: 'cortex-v1.2.3', commit: stamp.commit, repo: stamp.publishRepo, arch: 'x64', install, ...profile };
const write = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function archive() {
  execFileSync('tar', ['--format', 'zip', '-cf', zip, '-C', unpacked, '.']);
  execFileSync('tar', ['-czf', support, '-C', supportRoot, '.']);
  write(path.join(temporary, 'installer-artifacts.json'), JSON.stringify({ 'Cortex-win-x64.zip': hash(zip), 'support.tar.gz': hash(support), 'install.ps1': hash(install) }));
}
try {
  const executable = Buffer.alloc(70);
  executable.write('MZ'); executable.writeUInt32LE(64, 60);
  executable.write('PE\0\0', 64); executable.writeUInt16LE(0x8664, 68);
  write(path.join(unpacked, 'Cortex.exe'), executable);
  write(path.join(unpacked, 'resources', 'app.asar'), 'fixture Electron code');
  write(path.join(unpacked, 'resources', 'product-profile.json'), JSON.stringify(profile));
  write(path.join(unpacked, 'resources', 'appstore-node', 'node.exe'), 'fixture App Store Node');
  write(path.join(unpacked, 'resources', 'appstore-node', 'cortex-appstore-node.json'), JSON.stringify({ version: '24.22.2', target: 'win32-x64' }));
  write(path.join(unpacked, 'resources', 'appstore-node', 'bun.exe'), 'fixture App Store bun');
  write(path.join(unpacked, 'resources', 'appstore-node', 'cortex-appstore-bun.json'), JSON.stringify({ version: '1.3.4', target: 'win32-x64' }));
  write(path.join(standalone, 'version.json'), JSON.stringify(stamp));
  write(path.join(standalone, 'server.js'), '// fixture');
  write(path.join(standalone, '.next', 'BUILD_ID'), 'fixture');
  write(path.join(supportRoot, 'setup.command'), '#!/bin/bash\necho setup\n');
  write(install, '# fixture installer');
  archive();
  assert(verifyWindowsReleaseArtifacts(options).ok);
  assert.throws(() => verifyWindowsReleaseArtifacts({ ...options, commit: 'b'.repeat(40) }), /source commit mismatch/);
  assert.throws(() => verifyWindowsReleaseArtifacts({ ...options, repo: 'other/dist' }), /channel mismatch/);
  executable.writeUInt16LE(0xaa64, 68); write(path.join(unpacked, 'Cortex.exe'), executable);
  assert.throws(() => verifyWindowsReleaseArtifacts(options), /architecture mismatch/);
  executable.writeUInt16LE(0x8664, 68); write(path.join(unpacked, 'Cortex.exe'), executable);
  write(path.join(supportRoot, 'setup.command'), '#!/bin/bash\r\necho setup\r\n'); archive();
  assert.throws(() => verifyWindowsReleaseArtifacts(options), /contains CRLF/);
  write(path.join(supportRoot, 'setup.command'), '#!/bin/bash\necho setup\n');
  write(path.join(supportRoot, '.env.local'), 'fixture-secret'); archive();
  assert.throws(() => verifyWindowsReleaseArtifacts(options), /Forbidden support state/);
  fs.unlinkSync(path.join(supportRoot, '.env.local')); archive();
  write(install, '# modified installer');
  assert.throws(() => verifyWindowsReleaseArtifacts(options), /Checksum mismatch: install.ps1/);
  archive();
  write(path.join(unpacked, 'resources', 'app.asar'), 'different Electron code');
  assert.throws(() => verifyWindowsReleaseArtifacts(options), /Electron code differs/);
  archive();
  write(path.join(standalone, 'session-metadata', 'fixture.json'), '{}');
  assert.throws(() => verifyWindowsReleaseArtifacts(options), /machine-local Cortex state/);
  console.log('Windows release archive regression: 9 scenarios passed.');
} finally {
  // This is the exact mkdtemp-owned directory, never a computed workspace path.
  assert(path.resolve(temporary).startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(temporary, { recursive: true, force: true });
}

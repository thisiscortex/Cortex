'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const {
  assertStandaloneIosSimulatorAssets,
  copyIosSimulatorAssetsToStandalone,
  inspectIosSimulatorBuildInput,
  sha256,
  thinPackagedIosSimulatorHelper,
} = require('./ios-simulator-assets');

const projectDir = path.resolve(__dirname, '..');

test('the checked-in descriptor accepts the exact locked MobileBuildMCP AXe input', () => {
  const inspected = inspectIosSimulatorBuildInput({ projectDir });
  assert.equal(inspected.descriptor.mobileBuildMcpVersion, '2.7.1');
  assert.equal(inspected.descriptor.axeVersion, '1.8.0');
  assert.equal(sha256(inspected.helperPath), inspected.descriptor.axeSha256);
  assert.deepEqual(inspected.descriptor.architectures, ['x86_64', 'arm64']);
});

test('standalone copy is exact, executable and rejects tampering', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-simulator-assets-'));
  try {
    const result = copyIosSimulatorAssetsToStandalone({ projectDir, standaloneDir: root, platform: 'darwin' });
    assert.equal(result.copied, true);
    const inspected = inspectIosSimulatorBuildInput({ projectDir });
    const copied = assertStandaloneIosSimulatorAssets(result.destination, {
      expectedSha256: inspected.descriptor.axeSha256,
      expectedArchs: inspected.descriptor.architectures,
    });
    assert.equal(copied.sha256, inspected.descriptor.axeSha256);
    fs.chmodSync(copied.helper, 0o755);
    fs.appendFileSync(copied.helper, 'tamper');
    assert.throws(() => assertStandaloneIosSimulatorAssets(result.destination, {
      expectedSha256: inspected.descriptor.axeSha256,
      expectedArchs: inspected.descriptor.architectures,
    }), /bytes changed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('afterPack thinning produces one exact target architecture', () => {
  for (const targetArch of ['arm64', 'x64']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `cortex-ios-simulator-${targetArch}-`));
    try {
      copyIosSimulatorAssetsToStandalone({ projectDir, standaloneDir: root, platform: 'darwin' });
      const result = thinPackagedIosSimulatorHelper({ standaloneDir: root, targetArch });
      assert.equal(result.architecture, targetArch === 'x64' ? 'x86_64' : targetArch);
      assert.match(result.sha256, /^[a-f0-9]{64}$/);
      if (targetArch === process.arch) {
        assert.equal(execFileSync(result.helper, ['--version'], { encoding: 'utf8' }).trim(), '1.8.0');
      }
      for (const name of ['FBControlCore', 'XCTestBootstrap', 'FBSimulatorControl', 'FBDeviceControl']) {
        const framework = path.join(root, 'ios-simulator', 'Frameworks', `${name}.framework`);
        assert.equal(fs.readlinkSync(path.join(framework, 'Versions', 'Current')), 'A');
        assert.equal(fs.readlinkSync(path.join(framework, name)), path.join('Versions', 'Current', name));
        assert.equal(fs.readlinkSync(path.join(framework, 'Resources')), path.join('Versions', 'Current', 'Resources'));
        if (targetArch === process.arch) {
          execFileSync('/usr/bin/codesign', ['--sign', '-', '--force', framework], { stdio: 'pipe' });
          execFileSync('/usr/bin/codesign', ['--verify', '--strict', framework], { stdio: 'pipe' });
        }
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('non-macOS standalone output excludes the helper', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-simulator-non-mac-'));
  try {
    const result = copyIosSimulatorAssetsToStandalone({ projectDir, standaloneDir: root, platform: 'win32' });
    assert.equal(result.copied, false);
    assert.equal(fs.existsSync(result.destination), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildTauriLocalArtifact } = require('./installed-app-tauri-artifact');

function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function fixture() {
  const revisionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-tauri-artifact-'));
  const sourceRoot = path.join(revisionRoot, 'source');
  const index = Buffer.from('<!doctype html><title>Tauri Fixture</title><button>Count: 0</button>');
  fs.mkdirSync(path.join(sourceRoot, 'src-tauri'), { recursive: true });
  fs.mkdirSync(path.join(sourceRoot, 'node_modules', '@tauri-apps', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'index.html'), index);
  fs.writeFileSync(path.join(sourceRoot, 'src-tauri', 'Cargo.toml'), '[package]\nname="fixture"\nversion="1.0.0"\n');
  const cliScript = path.join(sourceRoot, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  const bunExecutable = path.join(revisionRoot, 'tools', 'bun');
  const cargoExecutable = path.join(revisionRoot, 'tools', 'cargo');
  const rustcExecutable = path.join(revisionRoot, 'tools', 'rustc');
  fs.mkdirSync(path.dirname(bunExecutable));
  for (const tool of [cliScript, bunExecutable, cargoExecutable, rustcExecutable]) fs.writeFileSync(tool, 'fixture tool', { mode: 0o755 });
  const targetRoot = path.join(revisionRoot, 'cargo-target');
  const plan = {
    version: 1, runtime: 'tauri', appId: 'a2345678-1234-4123-8123-123456789abc', title: 'Tauri Fixture',
    icon: { background: '#6d5dfc', accent: '#ffffff', glyph: 'TF', symbol: 'letters' },
    sourceHash: 'a'.repeat(64), identityHash: 'd'.repeat(64), lockHash: 'b'.repeat(64), adapterId: 'cortex-tauri-v1', adapterVersion: '1.2.0',
    platform: 'darwin', architecture: 'arm64', bundleId: 'com.local.cortex.miniapp.a2345678-1234-4123-8123-123456789abc',
    productName: 'Tauri Fixture', sourceRoot, revisionRoot, targetRoot,
    artifactRoot: path.join(revisionRoot, 'local-artifact'), receiptFile: path.join(revisionRoot, 'local-artifact.json'),
    bunExecutable, packageManager: 'bun@1.3.14', buildScript: 'cortex:build', cliScript, cargoExecutable, rustcExecutable,
    env: { PATH: path.dirname(cargoExecutable), HOME: path.join(revisionRoot, 'runtime-home'), CARGO_TARGET_DIR: targetRoot, RUSTC: rustcExecutable },
    frontendRoot: path.join(revisionRoot, 'frontend-dist'),
    defaultWindow: true,
  };
  const exec = async (command, args) => {
    if (command === bunExecutable) {
      if (args[0] === 'run') {
        const dist = path.join(sourceRoot, 'dist');
        fs.mkdirSync(dist, { recursive: true });
        fs.writeFileSync(path.join(dist, 'index.html'), index);
        return { stdout: 'built frontend', stderr: '' };
      }
      const bundle = path.join(targetRoot, 'release', 'bundle', 'macos', 'Tauri Fixture.app');
      fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
      fs.writeFileSync(path.join(bundle, 'Contents', 'Info.plist'), 'fixture plist');
      fs.writeFileSync(path.join(bundle, 'Contents', 'MacOS', 'fixture'), 'fixture binary', { mode: 0o755 });
      return { stdout: 'Finished release', stderr: '' };
    }
    if (command === '/bin/cp') { fs.cpSync(args[1], args[2], { recursive: true, preserveTimestamps: true }); return { stdout: '', stderr: '' }; }
    if (command === '/usr/bin/plutil') {
      const values = { CFBundleIdentifier: plan.bundleId, CFBundleDisplayName: plan.productName, CFBundleExecutable: 'fixture' };
      return { stdout: `${values[args[1]]}\n`, stderr: '' };
    }
    if (command === '/usr/bin/lipo') return { stdout: 'arm64\n', stderr: '' };
    return { stdout: '', stderr: '' };
  };
  return { revisionRoot, plan, exec };
}

test('fixed Tauri builder snapshots frontend, injects defaults, verifies and promotes atomically', async () => {
  const { revisionRoot, plan, exec } = fixture();
  try {
    const receipt = await buildTauriLocalArtifact(plan, { exec });
    assert.equal(receipt.runtime, 'tauri');
    assert.equal(receipt.adapterVersion, '1.2.0');
    assert.match(receipt.artifactHash, /^[a-f0-9]{64}$/);
    assert.match(receipt.binaryHash, /^[a-f0-9]{64}$/);
    assert.equal(fs.readFileSync(path.join(plan.frontendRoot, 'index.html'), 'utf8').includes('Tauri Fixture'), true);
    assert.equal(fs.existsSync(path.join(plan.frontendRoot, 'src-tauri')), false);
    assert.equal(fs.existsSync(path.join(plan.frontendRoot, 'node_modules')), false);
    const config = JSON.parse(fs.readFileSync(path.join(revisionRoot, 'tauri-adapter-build.json'), 'utf8'));
    assert.equal(config.app.windows[0].label, 'main');
    assert.equal(config.app.windows[0].title, 'Tauri Fixture');
    assert.equal(config.build.frontendDist, plan.frontendRoot);
    assert.equal(config.build.beforeBuildCommand, '');
    assert.equal(config.bundle.targets[0], 'app');
    assert.match(config.bundle.icon[0], /adapter-icons\/icon\.png$/);
    assert.equal(fs.statSync(plan.receiptFile).mode & 0o777, process.platform === 'win32' ? fs.statSync(plan.receiptFile).mode & 0o777 : 0o600);

    const before = fs.readFileSync(plan.receiptFile, 'utf8');
    await assert.rejects(() => buildTauriLocalArtifact(plan, { exec: async (command, args, options) => {
      if (command === plan.bunExecutable) throw Object.assign(new Error('synthetic compile failure'), { stdout: '', stderr: 'synthetic compile failure' });
      return exec(command, args, options);
    } }), /synthetic compile failure/);
    assert.equal(fs.readFileSync(plan.receiptFile, 'utf8'), before);
    assert.equal(fs.existsSync(path.join(plan.artifactRoot, receipt.artifactRelative.split('/').at(-1))), true);
  } finally { fs.rmSync(revisionRoot, { recursive: true, force: true }); }
});

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildElectronLocalArtifact } = require('./installed-app-local-artifact');

function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function fixture() {
  const revisionRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-artifact-'));
  const sourceRoot = path.join(revisionRoot, 'source');
  const runtimeBundle = path.join(sourceRoot, 'node_modules', 'electron', 'dist', 'Electron.app');
  fs.mkdirSync(path.join(runtimeBundle, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(runtimeBundle, 'Contents', 'Resources', 'default_app.asar'), { recursive: true });
  fs.mkdirSync(path.join(runtimeBundle, 'Contents', 'Frameworks'), { recursive: true });
  fs.writeFileSync(path.join(runtimeBundle, 'Contents', 'Info.plist'), 'fixture plist');
  fs.writeFileSync(path.join(runtimeBundle, 'Contents', 'MacOS', 'Electron'), 'electron binary', { mode: 0o755 });
  for (const suffix of ['', ' (Renderer)', ' (GPU)', ' (Plugin)']) {
    const name = `Electron Helper${suffix}`;
    const helper = path.join(runtimeBundle, 'Contents', 'Frameworks', `${name}.app`, 'Contents');
    fs.mkdirSync(path.join(helper, 'MacOS'), { recursive: true });
    fs.writeFileSync(path.join(helper, 'Info.plist'), 'helper plist');
    fs.writeFileSync(path.join(helper, 'MacOS', name), 'helper', { mode: 0o755 });
  }
  fs.writeFileSync(path.join(sourceRoot, 'package.json'), '{"name":"fixture","packageManager":"bun@1.3.14","main":"electron/main.cjs","scripts":{"cortex:build":"bun build ./index.html --outdir ./dist","cortex:run":"electron ."}}');
  fs.writeFileSync(path.join(sourceRoot, 'index.html'), '<!doctype html><title>Fixture</title>');
  fs.mkdirSync(path.join(sourceRoot, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'electron', 'main.cjs'), "require('electron');\n");
  const files = ['index.html', 'package.json', 'electron/main.cjs'].map((relative) => {
    const file = path.join(sourceRoot, ...relative.split('/'));
    return { path: relative, size: fs.statSync(file).size, sha256: sha256(file) };
  });
  const bunExecutable = path.join(revisionRoot, 'tools', 'bun');
  fs.mkdirSync(path.dirname(bunExecutable), { recursive: true });
  fs.writeFileSync(bunExecutable, 'fixture bun', { mode: 0o755 });
  const plan = {
    version: 1,
    appId: 'a2345678-1234-4123-8123-123456789abc',
    title: 'Fixture App',
    storageOwnerName: 'Cortex Test',
    icon: { background: '#112233', accent: '#ffffff', glyph: 'FA', symbol: 'letters' },
    sourceHash: 'a'.repeat(64), identityHash: 'd'.repeat(64), lockHash: 'b'.repeat(64), binaryHash: 'c'.repeat(64),
    adapterId: 'cortex-electron-v1', adapterVersion: '1.0.0', platform: 'darwin', architecture: 'arm64',
    bundleId: 'com.local.cortex.miniapp.a2345678-1234-4123-8123-123456789abc',
    sourceRoot, revisionRoot, runtimeBundle,
    artifactRoot: path.join(revisionRoot, 'local-artifact'),
    receiptFile: path.join(revisionRoot, 'local-artifact.json'),
    bunExecutable, packageManager: 'bun@1.3.14', buildScript: 'cortex:build',
    env: { PATH: path.dirname(bunExecutable), HOME: path.join(revisionRoot, 'runtime-home'), NODE_ENV: 'production' },
    files,
  };
  const exec = async (command, args) => {
    if (command === bunExecutable) {
      const dist = path.join(sourceRoot, 'dist');
      fs.mkdirSync(dist, { recursive: true });
      fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>Built Fixture</title>');
      return { stdout: 'built', stderr: '' };
    }
    if (command === '/bin/cp') { fs.cpSync(args[1], args[2], { recursive: true }); return { stdout: '', stderr: '' }; }
    if (command === '/usr/bin/iconutil') { fs.writeFileSync(args[args.indexOf('-o') + 1], 'icns'); return { stdout: '', stderr: '' }; }
    if (command === '/usr/bin/plutil' && args[0] === '-extract') {
      return { stdout: args[1] === 'CFBundleIdentifier' ? `${plan.bundleId}\n` : `${plan.title}\n`, stderr: '' };
    }
    if (command === '/usr/bin/lipo') return { stdout: 'arm64\n', stderr: '' };
    return { stdout: '', stderr: '' };
  };
  return { revisionRoot, plan, exec };
}

test('fixed local packager creates an identity-bound atomic app receipt', async () => {
  const { revisionRoot, plan, exec } = fixture();
  try {
    const receipt = await buildElectronLocalArtifact(plan, { exec });
    const bundle = path.join(plan.artifactRoot, 'Fixture App.app');
    assert.equal(receipt.bundleId, plan.bundleId);
    assert.equal(receipt.architecture, 'arm64');
    assert.match(receipt.artifactHash, /^[a-f0-9]{64}$/);
    assert.equal(fs.existsSync(path.join(bundle, 'Contents', 'Resources', 'default_app.asar')), false);
    assert.equal(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', 'electron', 'main.cjs'), 'utf8'), "require('electron');\n");
    assert.equal(JSON.parse(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', 'package.json'), 'utf8')).main, '.cortex/native-bootstrap.cjs');
    assert.match(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', 'dist', 'index.html'), 'utf8'), /Built Fixture/);
    assert.match(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', '.cortex', 'native-bridge.cjs'), 'utf8'), /connectNativeBridge/);
    assert.match(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', '.cortex', 'native-bootstrap.cjs'), 'utf8'), /app\.setPath\('userData'/);
    assert.match(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', '.cortex', 'portable-storage.cjs'), 'utf8'), /createInstalledAppPortableStorage/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'app', '.cortex', 'runtime.json'), 'utf8')), {
      version: 1,
      appId: plan.appId,
      title: plan.title,
      storageOwnerName: plan.storageOwnerName,
      originalMain: 'electron/main.cjs',
    });
    assert.equal(fs.existsSync(path.join(bundle, 'Contents', 'Frameworks', 'Fixture App Helper.app')), true);
    if (process.platform !== 'win32') assert.equal(fs.statSync(plan.receiptFile).mode & 0o777, 0o600);
  } finally { fs.rmSync(revisionRoot, { recursive: true, force: true }); }
});

test('failed rebuild preserves the last-known-good artifact and receipt', async () => {
  const { revisionRoot, plan, exec } = fixture();
  try {
    await buildElectronLocalArtifact(plan, { exec });
    const before = fs.readFileSync(plan.receiptFile, 'utf8');
    const failingExec = async (command, args) => {
      if (command === '/usr/bin/codesign') throw new Error('synthetic signing failure');
      return exec(command, args);
    };
    await assert.rejects(() => buildElectronLocalArtifact(plan, { exec: failingExec }), /synthetic signing failure/);
    assert.equal(fs.readFileSync(plan.receiptFile, 'utf8'), before);
    assert.equal(fs.existsSync(path.join(plan.artifactRoot, 'Fixture App.app')), true);
  } finally { fs.rmSync(revisionRoot, { recursive: true, force: true }); }
});

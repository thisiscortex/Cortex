'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { buildElectronLocalArtifact } = require('../electron/installed-app-local-artifact');
const { createInstalledAppPortableStorage } = require('../electron/installed-app-portable-storage');
const { openNativeInstall, prepareNativeInstall, removeNativeInstall } = require('../electron/installed-app-native-runtime');

if (!process.argv.includes('--live')) throw new Error('Pass --live to create and launch the disposable native storage app.');
if (process.platform !== 'darwin') throw new Error('The native storage live verifier currently requires macOS.');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function write(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, value, { mode });
}

async function waitForProof(file, expected, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (value.count === expected && value.userData === path.dirname(file)) return value;
    } catch { /* app has not published proof yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Native storage proof ${expected} did not arrive.`);
}

async function waitForExit(executable, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const output = execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' });
    if (!output.split(/\r?\n/).some((line) => line === executable || line.startsWith(`${executable} `))) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Disposable native storage app did not exit.');
}

async function main() {
  const repository = path.resolve(__dirname, '..');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-native-storage-live-'));
  const revisionRoot = path.join(temporary, 'revision');
  const sourceRoot = path.join(revisionRoot, 'source');
  const runtimeBundle = path.join(sourceRoot, 'node_modules', 'electron', 'dist', 'Electron.app');
  const appId = randomUUID();
  const title = 'Cortex Native Storage E2E';
  const storageOwnerName = `Cortex Native Storage E2E ${appId.slice(0, 8)}`;
  const productUserData = path.join(os.homedir(), 'Library', 'Application Support', storageOwnerName);
  const portableRoot = path.join(productUserData, 'installed-apps');
  const nativeProfile = path.join(
    os.homedir(), 'Library', 'Application Support', `${storageOwnerName} Installed Apps`, appId, 'native-runtime',
  );
  const proofFile = path.join(nativeProfile, 'storage-proof.json');
  const installRoot = path.join(os.homedir(), 'Applications', `${storageOwnerName} Apps`);
  const installReceiptFile = path.join(temporary, 'state', 'native-installs', `${appId}.json`);
  let installPrepared = false;
  try {
    const electronPackage = path.join(repository, 'node_modules', 'electron');
    if (!fs.existsSync(path.join(electronPackage, 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron'))) {
      throw new Error('Repository Electron runtime is unavailable.');
    }
    fs.mkdirSync(path.join(sourceRoot, 'node_modules'), { recursive: true, mode: 0o700 });
    execFileSync('/bin/cp', ['-cR', electronPackage, path.join(sourceRoot, 'node_modules', 'electron')]);

    write(path.join(sourceRoot, 'package.json'), `${JSON.stringify({
      name: 'cortex-native-storage-e2e',
      private: true,
      packageManager: 'bun@1.3.14',
      main: 'electron/main.cjs',
      scripts: {
        'cortex:build': 'bun scripts/build.mjs',
        'cortex:run': 'electron .',
      },
      devDependencies: { electron: '45.0.0' },
    }, null, 2)}\n`);
    write(path.join(sourceRoot, 'bun.lock'), '{"lockfileVersion":1,"configVersion":1,"workspaces":{},"packages":{}}\n');
    write(path.join(sourceRoot, 'index.html'), '<!doctype html><title>Native storage E2E</title><main id="proof">starting</main>\n');
    write(path.join(sourceRoot, 'scripts', 'build.mjs'), `import fs from 'node:fs/promises';\nawait fs.rm('dist',{recursive:true,force:true});\nawait fs.mkdir('dist',{recursive:true});\nawait fs.copyFile('index.html','dist/index.html');\n`);
    write(path.join(sourceRoot, 'electron', 'main.cjs'), `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { connectNativeBridge } = require(path.join(__dirname, '..', '.cortex', 'native-bridge.cjs'));
app.whenReady().then(async () => {
  const bridge = connectNativeBridge();
  if (!bridge) throw new Error('offline bridge unavailable');
  const before = Number(await bridge.storage.get('count') || 0);
  await bridge.storage.set('count', before + 1);
  const win = new BrowserWindow({ width: 420, height: 260, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  await win.webContents.executeJavaScript(${JSON.stringify("document.querySelector('#proof').textContent='count=' + " )} + (before + 1));
  fs.writeFileSync(path.join(app.getPath('userData'), 'storage-proof.json'), JSON.stringify({ count: before + 1, userData: app.getPath('userData') }));
  setTimeout(() => app.quit(), 5000);
}).catch((error) => { console.error(error); app.exit(1); });
`);

    const sourceFiles = ['package.json', 'bun.lock', 'index.html', 'scripts/build.mjs', 'electron/main.cjs'];
    const files = sourceFiles.map((relative) => {
      const file = path.join(sourceRoot, ...relative.split('/'));
      return { path: relative, size: fs.statSync(file).size, sha256: sha256(file) };
    });
    const executable = path.join(runtimeBundle, 'Contents', 'MacOS', 'Electron');
    const plan = {
      version: 1,
      appId,
      title,
      storageOwnerName,
      icon: { background: '#5b45f5', accent: '#ffffff', glyph: 'ST', symbol: 'letters' },
      sourceHash: 'a'.repeat(64),
      lockHash: sha256(path.join(sourceRoot, 'bun.lock')),
      binaryHash: sha256(executable),
      adapterId: 'cortex-electron-v1',
      adapterVersion: '1.3.0',
      platform: 'darwin',
      architecture: process.arch,
      bundleId: `com.local.cortex.storage-e2e.${appId}`,
      sourceRoot,
      revisionRoot,
      runtimeBundle,
      artifactRoot: path.join(revisionRoot, 'local-artifact'),
      receiptFile: path.join(revisionRoot, 'local-artifact.json'),
      bunExecutable: process.execPath.replace(/node$/, 'bun'),
      packageManager: 'bun@1.3.14',
      buildScript: 'cortex:build',
      env: { PATH: process.env.PATH || '', HOME: path.join(revisionRoot, 'runtime-home'), NODE_ENV: 'production' },
      files,
    };
    if (!fs.existsSync(plan.bunExecutable)) plan.bunExecutable = execFileSync('/usr/bin/which', ['bun'], { encoding: 'utf8' }).trim();

    fs.mkdirSync(productUserData, { recursive: true, mode: 0o700 });
    const portableStorage = createInstalledAppPortableStorage({ root: portableRoot });
    portableStorage.handle(appId, { action: 'set', key: 'count', value: 7 });
    const artifact = await buildElectronLocalArtifact(plan);
    const artifactBundle = path.join(revisionRoot, artifact.artifactRelative);
    const transaction = await prepareNativeInstall({
      version: 1,
      runtime: 'electron',
      appId,
      sourceHash: plan.sourceHash,
      lockHash: plan.lockHash,
      binaryHash: plan.binaryHash,
      artifactHash: artifact.artifactHash,
      adapterId: plan.adapterId,
      adapterVersion: plan.adapterVersion,
      platform: 'darwin',
      architecture: process.arch,
      bundleId: plan.bundleId,
      productName: title,
      artifactBundle,
      executableRelative: artifact.executableRelative,
      installRoot,
      installReceiptFile,
    });
    installPrepared = true;
    transaction.promoteReceipt();
    transaction.commit();
    const installedExecutable = path.join(transaction.installedBundle, ...artifact.executableRelative.split('/'));
    const first = await waitForProof(proofFile, 8);
    await waitForExit(installedExecutable);
    await openNativeInstall({ appId, installRoot, installReceiptFile });
    const second = await waitForProof(proofFile, 9);
    await waitForExit(installedExecutable);
    const shared = portableStorage.handle(appId, { action: 'get', key: 'count' });
    if (shared.value !== 9) throw new Error('Hosted storage did not observe the native write.');
    console.log(JSON.stringify({ appId, first: first.count, second: second.count, nativeProfile: first.userData, shared: shared.value }));
    console.log('PASS native app storage remains UUID-owned and offline across cold launches');
  } finally {
    if (installPrepared) {
      await removeNativeInstall({ appId, installRoot, installReceiptFile }).catch(() => undefined);
    }
    fs.rmSync(path.join(os.homedir(), 'Library', 'Application Support', `${storageOwnerName} Installed Apps`), { recursive: true, force: true });
    fs.rmSync(productUserData, { recursive: true, force: true });
    fs.rmSync(installRoot, { recursive: true, force: true });
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});

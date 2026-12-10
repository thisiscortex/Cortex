'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, nativeImage, protocol, session } = require('electron');
const { responseFor } = require('../electron/installed-app-store');
const { createLauncher, removeLaunchers } = require('../electron/installed-app-launchers');

const scheme = 'cortex-installed-app';
const id = '12345678-1234-4123-8123-123456789abc';
const hash = 'a'.repeat(64);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-protocol-electron-'));
const root = path.join(temporary, 'installed-apps');
const snapshot = path.join(root, 'snapshots', hash);

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true },
}]);
app.setPath('userData', path.join(temporary, 'user-data'));

function cleanup(code, message) {
  if (message) console.log(message);
  try { fs.rmSync(temporary, { recursive: true, force: true }); } catch {}
  app.exit(code);
}

app.whenReady().then(async () => {
  app.dock?.hide();
  fs.mkdirSync(path.join(snapshot, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(snapshot, 'index.html'), '<!doctype html><title>Installed app protocol smoke</title><main id="proof">ready</main>');
  fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({ version: 1, apps: [{
    id, title: 'Protocol smoke', icon: { background: '#6d5dfc', glyph: 'PS' },
    snapshotHash: hash, sourceHash: hash,
    source: { provider: 'codex', slug: 'fixture', sessionId: 'fixture', path: path.join(temporary, 'fixture.html'), origin: 'authored' },
    llmProvider: 'codex', externalOrigins: [], grant: { level: 1, hash, noPromptActions: [] },
    installedAt: '2026-11-27T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z',
  }] }));
  const isolated = session.fromPartition(`persist:cortex-installed-app-${id}`);
  await isolated.protocol.handle(scheme, (request) => responseFor(root, request.url));
  const window = new BrowserWindow({ show: false, webPreferences: { partition: `persist:cortex-installed-app-${id}`, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const timeout = setTimeout(() => cleanup(1, 'installed-app protocol smoke timed out'), 15_000);
  window.webContents.once('did-fail-load', (_event, code, description) => {
    clearTimeout(timeout);
    cleanup(1, `installed-app protocol smoke failed: ${code} ${description}`);
  });
  try {
    await window.loadURL(`${scheme}://${id}/`);
    const result = await window.webContents.executeJavaScript('({title: document.title, proof: document.querySelector("#proof")?.textContent})');
    if (result.title !== 'Installed app protocol smoke' || result.proof !== 'ready') throw new Error(`unexpected document ${JSON.stringify(result)}`);
    const launcherRoot = path.join(temporary, 'launchers');
    const record = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')).apps[0];
    const launcher = await createLauncher(record, { appId: 'com.local.cortex', deepLinkScheme: 'cortex', nativeImage, productName: 'Cortex Test', launcherRoot, verifyBundle: false, registerBundle: false });
    const windows = process.platform === 'win32';
    if (path.basename(launcher) !== `Protocol smoke.${windows ? 'lnk' : 'app'}`) throw new Error(`launcher name leaked identity: ${launcher}`);
    const icon = windows ? path.join(path.dirname(launcher), 'AppIcon.ico') : path.join(launcher, 'Contents', 'Resources', 'AppIcon.icns');
    if (!fs.statSync(icon).isFile() || fs.statSync(icon).size < 1024) throw new Error('launcher ICNS was not generated');
    removeLaunchers(record, 'Cortex Test', process.platform, launcherRoot);
    if (fs.existsSync(path.join(launcherRoot, record.id))) throw new Error('launcher identity directory was not removed');
    clearTimeout(timeout);
    window.destroy();
    await isolated.protocol.unhandle(scheme);
    cleanup(0, 'verify:installed-apps:electron OK');
  } catch (error) {
    clearTimeout(timeout);
    cleanup(1, `installed-app protocol smoke failed: ${error?.stack || error}`);
  }
}).catch((error) => cleanup(1, `installed-app protocol setup failed: ${error?.stack || error}`));

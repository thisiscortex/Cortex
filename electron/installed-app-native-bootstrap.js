'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, ipcMain } = require('electron');
const { installNativeBridgeMain } = require('./native-bridge.cjs');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(message) {
  throw new Error(`Installed app bootstrap failed: ${message}`);
}

function runtimeDescriptor() {
  const file = path.join(__dirname, 'runtime.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 16 * 1024) fail('runtime descriptor is unavailable');
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { fail('runtime descriptor is invalid'); }
  if (!value || value.version !== 1 || !ID.test(value.appId || '')
    || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 80
    || typeof value.storageOwnerName !== 'string' || !value.storageOwnerName.trim() || value.storageOwnerName.length > 120
    || /[\\/\0\r\n]/.test(value.storageOwnerName)
    || typeof value.originalMain !== 'string' || !value.originalMain || value.originalMain.includes('\\')
    || path.posix.isAbsolute(value.originalMain) || path.posix.normalize(value.originalMain) !== value.originalMain
    || value.originalMain === '..' || value.originalMain.startsWith('../')) fail('runtime descriptor is unsafe');
  return Object.freeze(value);
}

function ensureDirectory(directory) {
  const existing = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) fail('native profile directory is unsafe');
  } else fs.mkdirSync(directory, { mode: 0o700 });
  try { fs.chmodSync(directory, 0o700); } catch { /* Windows ACLs are inherited. */ }
  return fs.realpathSync(directory);
}

const descriptor = runtimeDescriptor();
let profile = ensureDirectory(app.getPath('appData'));
for (const segment of [`${descriptor.storageOwnerName} Installed Apps`, descriptor.appId, 'native-runtime']) {
  profile = ensureDirectory(path.join(profile, segment));
}
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.setName(descriptor.title);
if (process.platform === 'win32') {
  if (typeof descriptor.bundleId !== 'string' || !/^[A-Za-z0-9.-]{3,240}$/.test(descriptor.bundleId)) fail('Windows app identity is unavailable');
  app.setAppUserModelId(descriptor.bundleId);
  if (!app.requestSingleInstanceLock()) app.exit(0);
  app.on('second-instance', () => {
    for (const window of require('electron').BrowserWindow.getAllWindows()) {
      if (window.isMinimized()) window.restore();
      window.show(); window.focus();
    }
  });
}

installNativeBridgeMain({ ipcMain, runtimeDirectory: __dirname, appData: app.getPath('appData') });

const appRoot = path.dirname(__dirname);
const originalMain = path.join(appRoot, ...descriptor.originalMain.split('/'));
const relative = path.relative(appRoot, originalMain);
if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) fail('original main escaped the app root');
const mainStat = fs.lstatSync(originalMain, { throwIfNoEntry: false });
if (!mainStat?.isFile() || mainStat.isSymbolicLink()) fail('original main is unavailable');
require(originalMain);

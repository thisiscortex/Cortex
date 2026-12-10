'use strict';

const fs = require('fs');
const path = require('path');
const { writePrivateFile } = require('./private-state');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');

const REPORT_WEB_PRODUCT_ID = 'report-web';
const REPORT_WEB_PARTITION = 'persist:report-web';
const REPORT_WEB_INSTALL_FILE = 'report-web-install.json';
const REPORT_WEB_APP_URL = 'https://report-web-mu.vercel.app/';
const REPORT_WEB_UPSTREAM_COMMIT = '3ff254bbd26a35bd7294e69de62a5668f8e257f5';
const REPORT_WEB_NOTICE =
  'Web3 Accountant opens the hosted Dopamine wallet-report UI, reviewed against the upstream revision recorded by Cortex, in a dedicated window. The hosted deployment can change independently of that review record. Wallet addresses, networks, date ranges, and report requests leave this device for the hosted service and its configured Moralis, Alchemy, Helius, Jupiter, and public-chain data providers. Enter public wallet addresses only. Cortex does not provide a private key, signing capability, transaction submission, or arbitrary network access to the app MCP.';

function createInstallState(storageDir) {
  const root = path.resolve(storageDir);
  const file = path.join(root, REPORT_WEB_INSTALL_FILE);
  if (path.dirname(file) !== root) throw new Error('Invalid Web3 Accountant install path.');
  const read = () => {
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4_096) return null;
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      return value?.schemaVersion === 1
        && value?.productId === REPORT_WEB_PRODUCT_ID
        && value?.installed === true
        && value?.upstreamCommit === REPORT_WEB_UPSTREAM_COMMIT
        ? value
        : null;
    } catch {
      return null;
    }
  };
  return {
    status: () => ({
      id: REPORT_WEB_PRODUCT_ID,
      installed: !!read(),
      version: REPORT_WEB_UPSTREAM_COMMIT.slice(0, 8),
    }),
    install() {
      writePrivateFile(file, `${JSON.stringify({
        schemaVersion: 1,
        productId: REPORT_WEB_PRODUCT_ID,
        installed: true,
        version: REPORT_WEB_UPSTREAM_COMMIT.slice(0, 8),
        upstreamCommit: REPORT_WEB_UPSTREAM_COMMIT,
        installedAt: new Date().toISOString(),
      })}\n`, { encoding: 'utf8' });
    },
    remove: () => fs.rmSync(file, { force: true }),
  };
}

function validatedAppUrl(value) {
  const url = new URL(value);
  const loopback = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !loopback) || url.username || url.password || url.search || url.hash) {
    throw new Error('Web3 Accountant requires its fixed HTTPS origin.');
  }
  return new URL('/', url).toString();
}

function createReportWebController({
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  session,
  getMainWindow,
  getAppUrl,
  storageDir,
  appUrl = REPORT_WEB_APP_URL,
  requireSubscription = requireActiveAppStoreSubscription,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || !dialog || !session?.fromPartition || !storageDir || typeof getAppUrl !== 'function') {
    throw new Error('Web3 Accountant requires Electron window, IPC, session, URL, and storage owners.');
  }
  const productUrl = validatedAppUrl(appUrl);
  const allowedOrigin = new URL(productUrl).origin;
  const installState = createInstallState(storageDir);
  let reportWindow = null;

  const status = () => ({
    ...installState.status(),
    available: true,
    open: !!reportWindow && !reportWindow.isDestroyed(),
    surface: 'native-remote-window',
    readOnly: true,
    remoteOrigin: allowedOrigin,
  });

  const assertMainWindowSender = (event) => {
    const owner = getMainWindow?.();
    if (!owner || owner.isDestroyed() || event.sender.id !== owner.webContents.id) {
      const error = new Error('Web3 Accountant can only be managed from the Cortex workspace.');
      error.code = 'REPORT_WEB_UI_FORBIDDEN';
      throw error;
    }
  };

  const ownerWindow = () => {
    const owner = getMainWindow?.();
    return owner && !owner.isDestroyed() ? owner : undefined;
  };
  const productSession = () => session.fromPartition(REPORT_WEB_PARTITION, { cache: true });

  const open = async () => {
    await requireSubscription(getAppUrl);
    if (!installState.status().installed) {
      const error = new Error('Install Web3 Accountant before opening it.');
      error.code = 'REPORT_WEB_NOT_INSTALLED';
      throw error;
    }
    if (reportWindow && !reportWindow.isDestroyed()) {
      if (reportWindow.isMinimized?.()) reportWindow.restore();
      reportWindow.show();
      reportWindow.focus();
      return status();
    }

    const isolatedSession = productSession();
    isolatedSession.setPermissionRequestHandler?.((_contents, _permission, callback) => callback(false));
    isolatedSession.setPermissionCheckHandler?.(() => false);
    const window = new BrowserWindow({
      width: 1360,
      height: 900,
      minWidth: 760,
      minHeight: 600,
      title: 'Web3 Accountant',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#0b0e13',
      webPreferences: {
        partition: REPORT_WEB_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        devTools: false,
      },
    });
    reportWindow = window;
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('Web3 Accountant');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const target = new URL(url);
        if (target.protocol === 'https:' && !target.username && !target.password) {
          void shell?.openExternal?.(target.toString());
        }
      } catch { /* deny malformed targets */ }
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === allowedOrigin) return;
      } catch { /* deny */ }
      event.preventDefault();
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) { window.show(); window.focus(); }
    });
    window.on('closed', () => { if (reportWindow === window) reportWindow = null; });
    await window.loadURL(productUrl);
    return status();
  };

  ipcMain.handle('report-web-status', (event) => { assertMainWindowSender(event); return status(); });
  ipcMain.handle('report-web-install', async (event) => {
    assertMainWindowSender(event);
    await requireSubscription(getAppUrl);
    const current = status();
    if (current.installed) return current;
    const confirmation = await dialog.showMessageBox(ownerWindow(), {
      type: 'info',
      buttons: ['Cancel', 'Install read-only report app'],
      cancelId: 0,
      defaultId: 0,
      message: 'Install Web3 Accountant?',
      detail: REPORT_WEB_NOTICE,
    });
    if (confirmation.response === 0) return { ...current, cancelled: true };
    installState.install();
    return status();
  });
  ipcMain.handle('report-web-open', async (event) => { assertMainWindowSender(event); return open(); });
  ipcMain.handle('report-web-uninstall', async (event) => {
    assertMainWindowSender(event);
    const current = status();
    if (!current.installed) return current;
    const confirmation = await dialog.showMessageBox(ownerWindow(), {
      type: 'warning',
      buttons: ['Cancel', 'Uninstall and clear local app data'],
      cancelId: 0,
      defaultId: 0,
      message: 'Uninstall Web3 Accountant?',
      detail: 'This closes Web3 Accountant, removes its Cortex install receipt, and clears only its isolated browser cookies, cache, and local storage. It cannot erase reports retained by the hosted service or its providers, and it does not change any wallet or chain state.',
    });
    if (confirmation.response === 0) return { ...current, cancelled: true };
    if (reportWindow && !reportWindow.isDestroyed()) reportWindow.destroy();
    reportWindow = null;
    const isolatedSession = productSession();
    await isolatedSession.clearStorageData();
    await isolatedSession.clearCache?.();
    installState.remove();
    return status();
  });

  return {
    status,
    open,
    dispose() {
      for (const channel of ['report-web-status', 'report-web-install', 'report-web-open', 'report-web-uninstall']) {
        ipcMain.removeHandler(channel);
      }
      if (reportWindow && !reportWindow.isDestroyed()) reportWindow.destroy();
      reportWindow = null;
    },
  };
}

module.exports = {
  REPORT_WEB_APP_URL,
  REPORT_WEB_PARTITION,
  REPORT_WEB_UPSTREAM_COMMIT,
  createReportWebController,
};

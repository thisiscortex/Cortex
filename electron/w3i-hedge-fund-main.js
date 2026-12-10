'use strict';

const fs = require('fs');
const path = require('path');
const { writePrivateFile } = require('./private-state');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');
const {
  createMetaMaskBackedAppConnection,
} = require('./wallet-backed-app-main');

const W3I_HEDGE_FUND_PRODUCT_ID = 'w3i-hedge-fund';
const W3I_HEDGE_FUND_LEGACY_PARTITION = 'persist:w3i-hedge-fund';
const W3I_HEDGE_FUND_INSTALL_FILE = 'w3i-hedge-fund-install.json';
const W3I_HEDGE_FUND_PRELOAD_PATH = path.join(__dirname, 'w3i-hedge-fund-preload.js');
const W3I_HEDGE_FUND_RUNTIME_PATH = path.join(
  __dirname,
  'app-plugins',
  W3I_HEDGE_FUND_PRODUCT_ID,
  'runtime',
);
const W3I_HEDGE_FUND_INSTALL_NOTICE =
  'W3I Hedge Fund reads public Hyperliquid account and vault state. It connects only through the MetaMask extension installed in W3I Browser. It supports native USDC funding from Arbitrum and Hyperliquid vault deposits or withdrawals. Every real-money action requires an in-app review and approval in MetaMask. It never asks for or stores a seed phrase or private key.';

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function createW3iHedgeFundInstallState(storageDir, runtimeDir = W3I_HEDGE_FUND_RUNTIME_PATH) {
  const root = path.resolve(storageDir);
  const file = path.join(root, W3I_HEDGE_FUND_INSTALL_FILE);
  if (path.dirname(file) !== root || path.basename(file) !== W3I_HEDGE_FUND_INSTALL_FILE) {
    throw coded('W3I_HEDGE_FUND_INSTALL_PATH_INVALID', 'Invalid W3I Hedge Fund install path.');
  }

  const bundledVersion = (() => {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'manifest.json'), 'utf8'));
      return typeof manifest?.version === 'string' ? manifest.version : '';
    } catch {
      return '';
    }
  })();

  function read() {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 4_096) return null;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (
        parsed?.schemaVersion !== 1
        || parsed?.productId !== W3I_HEDGE_FUND_PRODUCT_ID
        || parsed?.installed !== true
      ) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  return {
    status() {
      const record = read();
      return {
        id: W3I_HEDGE_FUND_PRODUCT_ID,
        installed: !!record,
        version: String(record?.runtimeVersion || bundledVersion || ''),
      };
    },
    install() {
      writePrivateFile(file, JSON.stringify({
        schemaVersion: 1,
        productId: W3I_HEDGE_FUND_PRODUCT_ID,
        installed: true,
        runtimeVersion: bundledVersion,
        installedAt: new Date().toISOString(),
      }), { encoding: 'utf8' });
    },
    remove() {
      fs.rmSync(file, { force: true });
    },
  };
}

/**
 * Product-scoped Electron owner for the private W3I Hedge Fund web runtime.
 * The page receives one sender-validated preload capability that can only show
 * the existing MetaMask popup; it receives no wallet data or general IPC. It
 * uses W3I Browser's extension partition so the user's existing MetaMask
 * vault and approvals are available without a WalletConnect/QR fallback. The
 * browser controller remains the sole owner of that partition, and uninstall
 * never clears wallet data.
 */
function createW3iHedgeFundController({
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  session,
  internalBrowser,
  getMainWindow,
  getAppUrl,
  storageDir,
  runtimeDir = W3I_HEDGE_FUND_RUNTIME_PATH,
  requireSubscription = requireActiveAppStoreSubscription,
}) {
  if (
    typeof BrowserWindow !== 'function'
    || !ipcMain
    || !dialog
    || !shell
    || !session?.fromPartition
    || typeof internalBrowser?.extensionPartition !== 'function'
    || typeof internalBrowser?.registerLoopbackAppRuntime !== 'function'
    || typeof internalBrowser?.unregisterLoopbackAppRuntime !== 'function'
    || typeof internalBrowser?.loopbackAppRuntimeUrl !== 'function'
    || typeof getAppUrl !== 'function'
    || !storageDir
  ) {
    throw new Error('W3I Hedge Fund requires Electron window, W3I Browser wallet, session, IPC, and private storage owners.');
  }

  const installState = createW3iHedgeFundInstallState(storageDir, runtimeDir);
  const indexPath = path.join(runtimeDir, 'index.html');
  const bundlePath = path.join(runtimeDir, 'bundle.js');
  let productWindow = null;
  let runtimeRegistered = false;

  const status = () => ({
    ...installState.status(),
    available: fs.existsSync(indexPath) && fs.existsSync(bundlePath),
    open: !!productWindow && !productWindow.isDestroyed(),
    surface: 'native-window-cortex-metamask',
  });

  const ownerWindow = () => {
    const owner = getMainWindow?.();
    return owner && !owner.isDestroyed() ? owner : undefined;
  };
  const walletConnection = createMetaMaskBackedAppConnection({
    appName: 'W3I Hedge Fund',
    dialog,
    errorCodePrefix: 'W3I_HEDGE_FUND',
    getOwnerWindow: ownerWindow,
    internalBrowser,
  });

  const legacyProductSession = () => session.fromPartition(W3I_HEDGE_FUND_LEGACY_PARTITION, { cache: true });

  ipcMain.handle('w3i-hedge-fund-status', () => status());

  ipcMain.handle('w3i-hedge-fund-install', async () => {
    await requireSubscription(getAppUrl);
    const current = status();
    if (current.installed) return current;
    if (!current.available) {
      throw coded('W3I_HEDGE_FUND_RUNTIME_MISSING', 'Bundled W3I Hedge Fund files are missing.');
    }
    const confirmation = await dialog.showMessageBox(ownerWindow(), {
      type: 'warning',
      buttons: ['Cancel', 'Install'],
      cancelId: 0,
      defaultId: 0,
      message: 'Install W3I Hedge Fund?',
      detail: W3I_HEDGE_FUND_INSTALL_NOTICE,
    });
    if (confirmation.response === 0) return { ...current, cancelled: true };
    installState.install();
    return status();
  });

  ipcMain.handle('w3i-hedge-fund-open', async () => {
    await requireSubscription(getAppUrl);
    const current = status();
    if (!current.installed) {
      throw coded('W3I_HEDGE_FUND_NOT_INSTALLED', 'Install W3I Hedge Fund before opening it.');
    }
    if (!current.available) {
      throw coded('W3I_HEDGE_FUND_RUNTIME_MISSING', 'Bundled W3I Hedge Fund files are missing.');
    }
    if (!runtimeRegistered) {
      internalBrowser.registerLoopbackAppRuntime(W3I_HEDGE_FUND_PRODUCT_ID, runtimeDir);
      runtimeRegistered = true;
    }
    const productUrl = internalBrowser.loopbackAppRuntimeUrl(W3I_HEDGE_FUND_PRODUCT_ID);
    const walletGate = await walletConnection.ensureReady();
    if (!walletGate.ready) {
      return { ...current, cancelled: true, walletSetup: walletGate.outcome };
    }
    if (productWindow && !productWindow.isDestroyed()) {
      productWindow.show();
      productWindow.focus();
      return { ...status(), open: true };
    }

    const window = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      title: 'W3I Hedge Fund',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#eaf3fd',
      icon: path.join(runtimeDir, 'icon.png'),
      webPreferences: {
        partition: walletConnection.partition(),
        preload: W3I_HEDGE_FUND_PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
      },
    });
    productWindow = window;
    walletConnection.bindWindow(window);
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('W3I Hedge Fund');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      let target;
      try { target = new URL(url); } catch { return { action: 'deny' }; }
      if (['https:', 'http:'].includes(target.protocol) && !target.username && !target.password) {
        void shell.openExternal(target.toString());
      }
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      if (url !== window.webContents.getURL()) event.preventDefault();
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.on('closed', () => {
      if (productWindow === window) productWindow = null;
    });
    await window.loadURL(productUrl);
    return { ...status(), open: true };
  });

  ipcMain.handle('w3i-hedge-fund-open-metamask', async (event) => {
    return walletConnection.openApproval({ event, productWindow });
  });

  ipcMain.handle('w3i-hedge-fund-uninstall', async () => {
    const current = status();
    if (!current.installed) return current;
    const result = await dialog.showMessageBox(ownerWindow(), {
      type: 'warning',
      buttons: ['Cancel', 'Uninstall and erase local app data'],
      cancelId: 0,
      defaultId: 0,
      message: 'Uninstall W3I Hedge Fund?',
      detail:
        'This closes W3I and removes its install receipt. Your W3I Browser profile, MetaMask vault, connected accounts, and extension settings stay intact. Uninstalling does not reverse deposits, vault actions, open positions, or wallet approvals already recorded on-chain.',
    });
    if (result.response === 0) return { ...current, cancelled: true };
    if (productWindow && !productWindow.isDestroyed()) productWindow.destroy();
    productWindow = null;
    // Clean only the obsolete product partition used by builds before W3I
    // adopted W3I Browser MetaMask. Never clear the shared browser profile.
    const legacySession = legacyProductSession();
    await legacySession.clearStorageData();
    await legacySession.clearCache?.();
    installState.remove();
    return status();
  });

  return {
    status,
    dispose() {
      if (productWindow && !productWindow.isDestroyed()) productWindow.destroy();
      productWindow = null;
      if (runtimeRegistered) {
        internalBrowser.unregisterLoopbackAppRuntime(W3I_HEDGE_FUND_PRODUCT_ID, runtimeDir);
        runtimeRegistered = false;
      }
      for (const channel of [
        'w3i-hedge-fund-status',
        'w3i-hedge-fund-install',
        'w3i-hedge-fund-open',
        'w3i-hedge-fund-open-metamask',
        'w3i-hedge-fund-uninstall',
      ]) {
        try { ipcMain.removeHandler(channel); } catch {}
      }
    },
  };
}

module.exports = {
  W3I_HEDGE_FUND_INSTALL_NOTICE,
  W3I_HEDGE_FUND_LEGACY_PARTITION,
  W3I_HEDGE_FUND_PRODUCT_ID,
  W3I_HEDGE_FUND_RUNTIME_PATH,
  createW3iHedgeFundController,
  createW3iHedgeFundInstallState,
};

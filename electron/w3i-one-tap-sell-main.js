'use strict';

const path = require('path');
const { createChromeWebStoreBackedAppConnection } = require('./wallet-backed-app-main');

const W3I_ONE_TAP_SELL_PRODUCT_ID = 'w3i-one-tap-sell';
const W3I_ONE_TAP_SELL_PRELOAD_PATH = path.join(__dirname, 'w3i-one-tap-sell-preload.js');
const ALLOWED_EXTERNAL_HOSTS = new Set([
  'etherscan.io',
  'bscscan.com',
  'arbiscan.io',
  'explorer.optimism.io',
  'snowtrace.io',
  'basescan.org',
  'gnosisscan.io',
  'sonicscan.org',
  'uniscan.xyz',
  'solscan.io',
  'suiexplorer.com',
  'mempool.space',
  'blockstream.info',
]);
const WALLET_PROVIDERS = Object.freeze({
  evm: Object.freeze({
    providerName: 'MetaMask',
    extensionId: 'nkbihfbeogaeaoehlefnkodbefgpgknn',
    storeUrl: 'https://chromewebstore.google.com/detail/metamask/nkbihfbeogaeaoehlefnkodbefgpgknn',
  }),
  sol: Object.freeze({
    providerName: 'Phantom',
    extensionId: 'bfnaelmomeimhlpmgjnjophhpkkoljpa',
    storeUrl: 'https://chromewebstore.google.com/detail/phantom/bfnaelmomeimhlpmgjnjophhpkkoljpa',
  }),
  sui: Object.freeze({
    providerName: 'Slush',
    extensionId: 'opcgpfmipidbgpenhmajoajpbobppdil',
    storeUrl: 'https://chromewebstore.google.com/detail/slush-a-sui-wallet/opcgpfmipidbgpenhmajoajpbobppdil',
  }),
  btc: Object.freeze({
    providerName: 'UniSat',
    extensionId: 'ppbibelpcjmhbdihakflkdcoccbgbkpo',
    storeUrl: 'https://chromewebstore.google.com/detail/unisat-wallet/ppbibelpcjmhbdihakflkdcoccbgbkpo',
  }),
});

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function loopbackSurface(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch {
    throw coded('W3I_ONE_TAP_SELL_SURFACE_INVALID', 'W3I One Tap Sell returned an invalid surface URL.');
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw coded('W3I_ONE_TAP_SELL_SURFACE_INVALID', 'W3I One Tap Sell must load from its managed loopback service.');
  }
  return url;
}

function createW3iOneTapSellController({ BrowserWindow, ipcMain, dialog, shell, internalBrowser, getMainWindow }) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || !dialog || !shell || !internalBrowser) {
    throw new Error('W3I One Tap Sell requires Electron window, IPC, dialog, shell, and W3I Browser owners.');
  }
  let productWindow = null;
  const ownerWindow = () => {
    const owner = getMainWindow?.();
    return owner && !owner.isDestroyed?.() ? owner : undefined;
  };
  const walletConnections = Object.fromEntries(Object.entries(WALLET_PROVIDERS).map(([provider, descriptor]) => [
    provider,
    createChromeWebStoreBackedAppConnection({
      appName: 'W3I One Tap Sell',
      dialog,
      errorCodePrefix: `W3I_ONE_TAP_SELL_${provider.toUpperCase()}`,
      extensionId: descriptor.extensionId,
      getOwnerWindow: ownerWindow,
      internalBrowser,
      providerName: descriptor.providerName,
      storeUrl: descriptor.storeUrl,
    }),
  ]));
  const primaryConnection = walletConnections.evm;

  function walletConnection(provider) {
    const normalized = String(provider || '').trim().toLowerCase();
    const connection = Object.prototype.hasOwnProperty.call(walletConnections, normalized)
      ? walletConnections[normalized]
      : null;
    if (!connection) throw coded('W3I_ONE_TAP_SELL_WALLET_INVALID', 'Unsupported One Tap Sell wallet provider.');
    return connection;
  }

  async function openSurface({ appId, surface, resolved }) {
    if (appId !== W3I_ONE_TAP_SELL_PRODUCT_ID || surface !== 'window') {
      throw coded('W3I_ONE_TAP_SELL_SURFACE_INVALID', 'W3I One Tap Sell supports only its declared app window.');
    }
    const target = loopbackSurface(resolved?.url);
    await Promise.all(Object.values(walletConnections).map((connection) => connection.status().catch(() => null)));
    if (productWindow && !productWindow.isDestroyed()) {
      if (productWindow.isMinimized?.()) productWindow.restore();
      productWindow.show();
      productWindow.focus();
      return { open: true };
    }

    const window = new BrowserWindow({
      width: 1360,
      height: 900,
      minWidth: 780,
      minHeight: 600,
      title: 'W3I One Tap Sell',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#111827',
      webPreferences: {
        partition: primaryConnection.partition(),
        preload: W3I_ONE_TAP_SELL_PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
        webviewTag: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
      },
    });
    productWindow = window;
    primaryConnection.bindWindow(window);
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('W3I One Tap Sell');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const external = new URL(url);
        if (external.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(external.hostname)) {
          void shell.openExternal(external.toString());
        }
      } catch {}
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === target.origin) return;
      } catch {}
      event.preventDefault();
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) { window.show(); window.focus(); }
    });
    window.on('closed', () => { if (productWindow === window) productWindow = null; });
    await window.loadURL(target.toString());
    return { open: true };
  }

  ipcMain.handle('w3i-one-tap-sell-ensure-wallet', async (event, provider) => {
    if (!productWindow || productWindow.isDestroyed() || event?.sender !== productWindow.webContents) {
      throw coded('W3I_ONE_TAP_SELL_WALLET_FORBIDDEN', 'Only the open W3I One Tap Sell window can prepare a wallet.');
    }
    const result = await walletConnection(provider).ensureReady();
    if (result.ready && result.changed && !productWindow.isDestroyed()) {
      productWindow.webContents.reload();
      return { ready: false, reloading: true };
    }
    return result;
  });
  ipcMain.handle('w3i-one-tap-sell-open-wallet', (event, provider) => {
    return walletConnection(provider).openApproval({ event, productWindow });
  });

  return {
    openSurface,
    dispose() {
      if (productWindow && !productWindow.isDestroyed()) productWindow.destroy();
      productWindow = null;
      for (const channel of ['w3i-one-tap-sell-ensure-wallet', 'w3i-one-tap-sell-open-wallet']) {
        try { ipcMain.removeHandler(channel); } catch {}
      }
    },
  };
}

module.exports = {
  W3I_ONE_TAP_SELL_PRELOAD_PATH,
  W3I_ONE_TAP_SELL_PRODUCT_ID,
  WALLET_PROVIDERS,
  createW3iOneTapSellController,
  loopbackSurface,
};

'use strict';

const path = require('path');
const { createMetaMaskBackedAppConnection } = require('./wallet-backed-app-main');

const W3I_AUCTION_PRODUCT_ID = 'w3i-auction';
const W3I_AUCTION_PRELOAD_PATH = path.join(__dirname, 'w3i-auction-preload.js');
const ALLOWED_EXTERNAL_HOSTS = new Set([
  'explorer.testnet.chain.robinhood.com',
  'robinhoodchain.blockscout.com',
  'www.youtube.com',
  'youtube.com',
  'youtu.be',
]);

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function loopbackSurface(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch {
    throw coded('W3I_AUCTION_SURFACE_INVALID', 'W3I Auction returned an invalid surface URL.');
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw coded('W3I_AUCTION_SURFACE_INVALID', 'W3I Auction must load from its managed loopback service.');
  }
  return url;
}

function createW3iAuctionController({ BrowserWindow, ipcMain, dialog, shell, internalBrowser, getMainWindow }) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || !dialog || !shell || !internalBrowser) {
    throw new Error('W3I Auction requires Electron window, IPC, dialog, shell, and W3I Browser owners.');
  }
  let productWindow = null;
  const ownerWindow = () => {
    const owner = getMainWindow?.();
    return owner && !owner.isDestroyed?.() ? owner : undefined;
  };
  const walletConnection = createMetaMaskBackedAppConnection({
    appName: 'W3I Auction',
    dialog,
    errorCodePrefix: 'W3I_AUCTION',
    getOwnerWindow: ownerWindow,
    internalBrowser,
  });

  async function openSurface({ appId, surface, resolved }) {
    if (appId !== W3I_AUCTION_PRODUCT_ID || surface !== 'window') {
      throw coded('W3I_AUCTION_SURFACE_INVALID', 'W3I Auction supports only its declared app window.');
    }
    const target = loopbackSurface(resolved?.url);
    const walletGate = await walletConnection.ensureReady();
    if (!walletGate.ready) return { open: false, cancelled: true, walletSetup: walletGate.outcome };
    if (productWindow && !productWindow.isDestroyed()) {
      if (productWindow.isMinimized?.()) productWindow.restore();
      productWindow.show();
      productWindow.focus();
      return { open: true };
    }

    const window = new BrowserWindow({
      width: 1320,
      height: 880,
      minWidth: 760,
      minHeight: 560,
      title: 'W3I Auction',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#eef2ff',
      webPreferences: {
        partition: walletConnection.partition(),
        preload: W3I_AUCTION_PRELOAD_PATH,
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
    walletConnection.bindWindow(window);
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('W3I Auction');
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

  ipcMain.handle('w3i-auction-open-metamask', (event) => {
    return walletConnection.openApproval({ event, productWindow });
  });

  return {
    openSurface,
    dispose() {
      if (productWindow && !productWindow.isDestroyed()) productWindow.destroy();
      productWindow = null;
      try { ipcMain.removeHandler('w3i-auction-open-metamask'); } catch {}
    },
  };
}

module.exports = {
  W3I_AUCTION_PRELOAD_PATH,
  W3I_AUCTION_PRODUCT_ID,
  createW3iAuctionController,
  loopbackSurface,
};

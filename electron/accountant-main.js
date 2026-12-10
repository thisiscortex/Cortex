'use strict';

const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');

/**
 * Electron owner for the Cortex-integrated WhatsApp Accountant window.
 *
 * This deliberately owns only the window. The existing Next routes and
 * bot-manager remain the state and WhatsApp-worker owners, so opening this
 * view cannot create a second WhatsApp Web client or a second state root.
 */
function isGoogleConsentUrl(value) {
  try {
    const url = new URL(String(value));
    return url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth'
      && !url.username && !url.password;
  } catch {
    return false;
  }
}

function createAccountantController({
  BrowserWindow,
  ipcMain,
  shell,
  getAppUrl,
  getMainWindow,
  requireAppStoreSubscription = requireActiveAppStoreSubscription,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || typeof getAppUrl !== 'function') {
    throw new Error('Accountant window requires Electron window, IPC, and app URL services.');
  }

  let accountantWindow = null;

  const status = () => ({
    available: true,
    open: !!accountantWindow && !accountantWindow.isDestroyed(),
    surface: 'native-management-window',
  });

  const appOrigin = () => new URL(getAppUrl()).origin;

  const isSender = (event) => {
    if (!accountantWindow || accountantWindow.isDestroyed()) return false;
    const contents = accountantWindow.webContents;
    const frame = event?.senderFrame;
    try {
      return event?.sender === contents
        && frame === contents.mainFrame
        && new URL(frame?.url).origin === appOrigin();
    } catch {
      return false;
    }
  };

  const assertMainWindowSender = (event) => {
    const mainWindow = getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      const error = new Error('The Accountant window can only be opened from the Cortex workspace.');
      error.code = 'ACCOUNTANT_UI_FORBIDDEN';
      throw error;
    }
  };

  const focus = () => {
    if (!accountantWindow || accountantWindow.isDestroyed()) return false;
    if (accountantWindow.isMinimized()) accountantWindow.restore();
    accountantWindow.show();
    accountantWindow.focus();
    return true;
  };

  const accountantUrl = (accountId) => {
    const value = accountId === 'legacy-default' || /^wa_[a-f0-9]{24}$/.test(String(accountId || ''))
      ? String(accountId) : 'legacy-default';
    const url = new URL('/accountant', getAppUrl());
    url.searchParams.set('accountId', value);
    return url.toString();
  };

  const open = async (options = {}) => {
    await requireAppStoreSubscription(getAppUrl);
    if (focus()) {
      if (options.accountId) await accountantWindow.loadURL(accountantUrl(options.accountId));
      return status();
    }

    const window = new BrowserWindow({
      width: 1240,
      height: 840,
      minWidth: 900,
      minHeight: 620,
      title: 'Cortex Accountant',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#111111',
      webPreferences: {
        preload: require('path').join(__dirname, 'accountant-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    accountantWindow = window;
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('Cortex Accountant');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === appOrigin()) return;
      } catch {
        // Treat malformed navigation targets as unsafe.
      }
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.on('closed', () => {
      if (accountantWindow === window) accountantWindow = null;
    });
    await window.loadURL(accountantUrl(options.accountId));
    return status();
  };

  ipcMain.handle('accountant-status', () => status());
  ipcMain.handle('accountant-open', async (event, options) => {
    assertMainWindowSender(event);
    return open(options && typeof options === 'object' ? options : {});
  });
  // Google consent must open in the main window's Internal Browser (the
  // Accountant window has none). Only a Google OAuth URL is forwarded.
  ipcMain.handle('accountant-open-google-consent', async (event, input) => {
    if (!isSender(event)) throw new Error('ACCOUNTANT_UI_FORBIDDEN');
    const url = isGoogleConsentUrl(input?.url) ? input.url : null;
    if (!url) throw new Error('google_consent_unavailable');
    const mainWindow = getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('ACCOUNTANT_UI_UNAVAILABLE');
    if (mainWindow.isMinimized?.()) mainWindow.restore?.();
    mainWindow.show?.();
    mainWindow.focus?.();
    mainWindow.webContents.send('accountant:google-consent', { url });
    return { opened: true };
  });

  // Reopen a company's Accountant conversation in the main workspace. Only a
  // bounded {provider, slug, sessionId} identity crosses; the main renderer
  // resolves it through its existing open-session path.
  ipcMain.handle('accountant-open-session', async (event, input) => {
    if (!isSender(event)) throw new Error('ACCOUNTANT_UI_FORBIDDEN');
    const bounded = (value) => typeof value === 'string' && value.length > 0 && value.length <= 512
      && !/[\u0000-\u001f\u007f]/.test(value);
    const provider = input?.provider;
    if (!['claude', 'codex', 'grok', 'antigravity', 'meta'].includes(provider) || !bounded(input?.slug) || !bounded(input?.sessionId)) {
      throw new Error('ACCOUNTANT_SESSION_INVALID');
    }
    const mainWindow = getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('ACCOUNTANT_UI_UNAVAILABLE');
    if (mainWindow.isMinimized?.()) mainWindow.restore?.();
    mainWindow.show?.();
    mainWindow.focus?.();
    mainWindow.webContents.send('accountant:open-session', { provider, slug: input.slug, sessionId: input.sessionId });
    return { opened: true };
  });

  return {
    status,
    open,
    isSender,
    dispose() {
      ipcMain.removeHandler('accountant-status');
      ipcMain.removeHandler('accountant-open');
      ipcMain.removeHandler('accountant-open-google-consent');
      ipcMain.removeHandler('accountant-open-session');
      if (accountantWindow && !accountantWindow.isDestroyed()) accountantWindow.destroy();
      accountantWindow = null;
    },
  };
}

module.exports = { createAccountantController };

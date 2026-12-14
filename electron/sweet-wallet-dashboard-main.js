'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writePrivateFile } = require('./private-state');
const { startSweetWalletDashboardBridge } = require('./sweet-wallet-dashboard-bridge');
const { createAlchemyAccountSetup } = require('./alchemy-account-setup');

const SWEET_WALLET_DASHBOARD_PRODUCT_ID = 'sweet-wallet-dashboard';
const SWEET_WALLET_DASHBOARD_PARTITION = 'persist:sweet-wallet-dashboard';
const SWEET_WALLET_DASHBOARD_RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer';
const SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE = 'renderer-token';
const SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE = 'alchemy-key.json';
const SWEET_WALLET_DASHBOARD_ALCHEMY_PARTITION = 'persist:sweet-wallet-alchemy';
const PROFIT_WALLETS_PATH = '/api/appstore/sweet-wallet-dashboard/profit-wallets';
const ALCHEMY_PATH = '/api/appstore/sweet-wallet-dashboard/alchemy';
const APP_SWITCH_PATH = '/api/appstore/sweet-wallet-dashboard/app';
const INVITE_EVENT_PATH = '/api/appstore/sweet-wallet-dashboard/invite-event';
const INVITE_ACTIONS = new Set(['shown', 'copied']);
const SIGN_IN_START_PREFIX = '/api/appstore/sweet-wallet-dashboard/auth/start/';
const DASHBOARD_APPS = new Set(['sweet', 'sweet_donut', 'sweet_dopamine', 'sweet_make', 'sweet_hyper']);

function createSweetWalletDashboardController({
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  session,
  getMainWindow,
  getAppUrl,
  stateDir,
  env = process.env,
  startBridge = startSweetWalletDashboardBridge,
  trackAnalytics = () => {},
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || !dialog || !session?.fromPartition || !stateDir || typeof getAppUrl !== 'function') {
    throw new Error('Web3Intelligence Earning Dashboard requires Electron window, IPC, session, URL, and state owners.');
  }
  const stateRoot = path.resolve(stateDir);
  const productStateDir = path.join(stateRoot, SWEET_WALLET_DASHBOARD_PRODUCT_ID);
  if (path.dirname(productStateDir) !== stateRoot) throw new Error('Invalid Web3Intelligence Earning Dashboard state path.');
  let dashboardWindow = null;
  let bridge = null;
  let requestsObserved = false;
  const alchemy = createAlchemyAccountSetup({
    BrowserWindow,
    session,
    partition: SWEET_WALLET_DASHBOARD_ALCHEMY_PARTITION,
    keyFile: path.join(productStateDir, SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE),
    logFile: path.join(productStateDir, 'alchemy-setup.log'),
  });

  // A free W3I core feature: always available, never installed or gated.
  const status = () => ({
    id: SWEET_WALLET_DASHBOARD_PRODUCT_ID,
    available: true,
    open: !!dashboardWindow && !dashboardWindow.isDestroyed(),
    surface: 'native-management-window',
    readOnly: true,
    profitWalletSettingsWritable: true,
  });

  const assertMainWindowSender = (event) => {
    const owner = getMainWindow?.();
    if (!owner || owner.isDestroyed() || event.sender.id !== owner.webContents.id) {
      const error = new Error('Web3Intelligence Earning Dashboard can only be managed from the W3I workspace.');
      error.code = 'SWEET_WALLET_DASHBOARD_UI_FORBIDDEN';
      throw error;
    }
  };

  const ownerWindow = () => {
    const owner = getMainWindow?.();
    return owner && !owner.isDestroyed() ? owner : undefined;
  };

  const productSession = () => session.fromPartition(SWEET_WALLET_DASHBOARD_PARTITION, { cache: true });
  const rendererToken = () => {
    const file = path.join(productStateDir, SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE);
    try {
      const stat = fs.lstatSync(file);
      if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 128) {
        const token = fs.readFileSync(file, 'utf8').trim();
        if (/^[a-f0-9]{64}$/.test(token)) return token;
      }
    } catch { /* mint below */ }
    const token = crypto.randomBytes(32).toString('hex');
    writePrivateFile(file, `${token}\n`, { encoding: 'utf8' });
    return token;
  };

  // The dashboard page calls these routes itself; a successful response on
  // its isolated session is the signal that the user saved wallets or
  // switched app. The switch target is only in the request body, so it is
  // read before sending and kept until that request completes.
  const pendingAppSwitches = new Map();
  const readAppSwitchTarget = (details) => {
    try {
      const body = JSON.parse(Buffer.from(details.uploadData?.[0]?.bytes || '').toString('utf8'));
      return DASHBOARD_APPS.has(body?.app) ? body.app : null;
    } catch {
      return null;
    }
  };
  const observeDashboardRequests = (isolatedSession, appOrigin) => {
    const webRequest = isolatedSession.webRequest;
    if (requestsObserved || typeof webRequest?.onCompleted !== 'function' || typeof webRequest.onBeforeRequest !== 'function') return;
    const sameAppPath = (url, pathname) => {
      try {
        const target = new URL(url);
        return target.origin === appOrigin && target.pathname === pathname;
      } catch { return false; }
    };
    webRequest.onBeforeRequest({ urls: [`*://*${APP_SWITCH_PATH}`] }, (details, callback) => {
      if (details.method === 'POST' && sameAppPath(details.url, APP_SWITCH_PATH) && pendingAppSwitches.size < 8) {
        const app = readAppSwitchTarget(details);
        if (app) pendingAppSwitches.set(details.id, app);
      }
      callback({});
    });
    webRequest.onCompleted({
      urls: [`*://*${PROFIT_WALLETS_PATH}`, `*://*${APP_SWITCH_PATH}`, `*://*${INVITE_EVENT_PATH}*`],
    }, (details) => {
      const app = pendingAppSwitches.get(details.id);
      pendingAppSwitches.delete(details.id);
      if (details.statusCode === 204 && details.method === 'POST' && sameAppPath(details.url, INVITE_EVENT_PATH)) {
        const query = new URL(details.url).searchParams;
        const action = query.get('action');
        const inviteApp = query.get('app');
        if (INVITE_ACTIONS.has(action) && DASHBOARD_APPS.has(inviteApp)) {
          trackAnalytics('referral_link_generated', { action, app_id: inviteApp });
        }
        return;
      }
      if (details.statusCode !== 200) return;
      if (details.method === 'PUT' && sameAppPath(details.url, PROFIT_WALLETS_PATH)) trackAnalytics('wallet_configured');
      else if (app && sameAppPath(details.url, APP_SWITCH_PATH)) trackAnalytics('dashboard_app_switch', { app_id: app });
    });
    webRequest.onErrorOccurred?.({ urls: [`*://*${APP_SWITCH_PATH}`] }, (details) => pendingAppSwitches.delete(details.id));
    requestsObserved = true;
  };

  // `google` or `apple` when the URL starts a Sweet sign-in on this app.
  const signInProvider = (url) => {
    try {
      const target = new URL(url, getAppUrl());
      if (target.origin !== new URL(getAppUrl()).origin || !target.pathname.startsWith(SIGN_IN_START_PREFIX)) return null;
      const provider = target.pathname.slice(SIGN_IN_START_PREFIX.length);
      return provider === 'google' || provider === 'apple' ? provider : null;
    } catch { return null; }
  };

  const open = async () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      trackAnalytics('referral_dashboard_open', { window_state: 'existing' });
      if (dashboardWindow.isMinimized?.()) dashboardWindow.restore();
      dashboardWindow.show();
      dashboardWindow.focus();
      return status();
    }

    const isolatedSession = productSession();
    if (typeof isolatedSession.cookies?.set !== 'function') {
      throw new Error('Web3Intelligence Earning Dashboard renderer authentication is unavailable.');
    }
    const appOrigin = new URL(getAppUrl()).origin;
    for (const cookiePath of [
      PROFIT_WALLETS_PATH,
      '/api/appstore/sweet-wallet-dashboard/ads',
      ALCHEMY_PATH,
    ]) {
      await isolatedSession.cookies.set({
        url: `${appOrigin}${cookiePath}`,
        name: SWEET_WALLET_DASHBOARD_RENDERER_COOKIE,
        value: rendererToken(),
        path: cookiePath,
        httpOnly: true,
        sameSite: 'strict',
        secure: appOrigin.startsWith('https:'),
      });
    }
    isolatedSession.setPermissionRequestHandler?.((_contents, _permission, callback) => callback(false));
    isolatedSession.setPermissionCheckHandler?.(() => false);
    const allowedOrigin = new URL(getAppUrl()).origin;
    const window = new BrowserWindow({
      width: 1320,
      height: 900,
      minWidth: 760,
      minHeight: 600,
      title: 'Web3Intelligence Earning Dashboard',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#101512',
      webPreferences: {
        partition: SWEET_WALLET_DASHBOARD_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
      },
    });
    dashboardWindow = window;
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('Web3Intelligence Earning Dashboard');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      const provider = signInProvider(url);
      if (provider) trackAnalytics('sweet_sign_in_click', { provider, source: 'dashboard' });
      try {
        const target = new URL(url);
        if (['https:', 'http:'].includes(target.protocol) && !target.username && !target.password) void shell?.openExternal?.(target.toString());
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
    window.on('closed', () => { if (dashboardWindow === window) dashboardWindow = null; });
    observeDashboardRequests(isolatedSession, appOrigin);
    trackAnalytics('referral_dashboard_open', { window_state: 'new' });
    await window.loadURL(new URL('/sweet-wallet-dashboard', getAppUrl()).toString());
    return status();
  };

  // Same effect as pressing "Continue with Google" in the page: show the
  // dashboard (so its waiting state is visible) and hand the host-issued,
  // bridge-validated start path to the system browser.
  const openSignIn = async (startPath) => {
    const current = await open();
    const target = new URL(startPath, getAppUrl());
    if (target.origin !== new URL(getAppUrl()).origin) throw new Error('Sweet sign-in must start on this app.');
    const provider = signInProvider(target.toString());
    if (provider) trackAnalytics('sweet_sign_in_click', { provider, source: 'agent' });
    await shell.openExternal(target.toString());
    return current;
  };

  ipcMain.handle('sweet-wallet-dashboard-status', (event) => { assertMainWindowSender(event); return status(); });
  ipcMain.handle('sweet-wallet-dashboard-open', async (event) => { assertMainWindowSender(event); return open(); });
  // Reset replaces the old uninstall: the feature stays, its private state goes.
  ipcMain.handle('sweet-wallet-dashboard-reset', async (event) => {
    assertMainWindowSender(event);
    const current = status();
    const confirmation = await dialog.showMessageBox(ownerWindow(), {
      type: 'warning', buttons: ['Cancel', 'Sign out and erase credentials'], cancelId: 0, defaultId: 0,
      message: 'Reset Web3Intelligence Earning Dashboard?',
      detail: 'This closes the dashboard and permanently removes its saved Sweet session, transient sign-in state, desktop device id, addresses, RPC URLs, account list, MCP bridge token, and isolated browser storage. It does not change Sweet, Google, provider, or on-chain data.',
    });
    if (confirmation.response === 0) return { ...current, cancelled: true };
    trackAnalytics('sweet_wallet_reset');
    if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.destroy();
    dashboardWindow = null;
    const isolatedSession = productSession();
    await isolatedSession.clearStorageData();
    await isolatedSession.clearCache?.();
    await alchemy.disconnect().catch(() => undefined);
    fs.rmSync(productStateDir, { recursive: true, force: true });
    return status();
  });

  const channels = ['sweet-wallet-dashboard-status', 'sweet-wallet-dashboard-open', 'sweet-wallet-dashboard-reset'];

  return {
    status,
    open,
    // The loopback bridge lets the Sweet MCP route (in the Next server) ask
    // Electron main to open this window. Next inherits process.env at spawn.
    async start() {
      bridge = await startBridge({ open, openSignIn, alchemy, env });
      env.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL = bridge.url;
      env.ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN = bridge.token;
    },
    dispose() {
      for (const channel of channels) ipcMain.removeHandler(channel);
      bridge?.close();
      bridge = null;
      if (requestsObserved) {
        try {
          const { webRequest } = productSession();
          webRequest.onBeforeRequest(null);
          webRequest.onCompleted(null);
          webRequest.onErrorOccurred?.(null);
        } catch { /* session already gone at quit */ }
      }
      requestsObserved = false;
      alchemy.dispose();
      pendingAppSwitches.clear();
      if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.destroy();
      dashboardWindow = null;
    },
  };
}

module.exports = {
  SWEET_WALLET_DASHBOARD_PARTITION,
  SWEET_WALLET_DASHBOARD_ALCHEMY_PARTITION,
  createSweetWalletDashboardController,
};

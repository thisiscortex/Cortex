'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { SWEET_WALLET_DASHBOARD_PARTITION, createSweetWalletDashboardController } = require('./sweet-wallet-dashboard-main');

class FakeWebContents extends EventEmitter {
  constructor() { super(); this.id = 20; }
  setWindowOpenHandler(handler) { this.openHandler = handler; }
}
class FakeWindow extends EventEmitter {
  static created = [];
  constructor(options) { super(); this.options = options; this.webContents = new FakeWebContents(); this.destroyed = false; FakeWindow.created.push(this); }
  isDestroyed() { return this.destroyed; }
  setMenu() {}
  setTitle() {}
  show() {}
  focus() {}
  async loadURL(url) { this.loadedUrl = url; }
  destroy() { this.destroyed = true; this.emit('closed'); }
}

test('Sweet Wallet Dashboard is free, sandboxed, funds-read-only, bridged, and resets private state', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sweet-dashboard-'));
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(path.join(stateDir, 'sweet-wallet-dashboard'), { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'sweet-wallet-dashboard', 'config.json'), '{"secret":true}');
  const handlers = new Map();
  const cookieWrites = [];
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) };
  const productSession = {
    cleared: 0,
    cookies: { async set(details) { cookieWrites.push(details); } },
    setPermissionRequestHandler(handler) { this.requestHandler = handler; },
    setPermissionCheckHandler(handler) { this.checkHandler = handler; },
    async clearStorageData() { this.cleared += 1; },
    async clearCache() {},
  };
  const mainWindow = { isDestroyed: () => false, webContents: { id: 7 } };
  FakeWindow.created = [];
  const env = {};
  let bridgeOpen = null;
  let bridgeSignIn = null;
  const externalOpens = [];
  let bridgeClosed = false;
  const controller = createSweetWalletDashboardController({
    BrowserWindow: FakeWindow,
    ipcMain,
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    shell: { openExternal: async (url) => { externalOpens.push(url); } },
    session: { fromPartition: (partition) => { assert.equal(partition, SWEET_WALLET_DASHBOARD_PARTITION); return productSession; } },
    getMainWindow: () => mainWindow,
    getAppUrl: () => 'http://127.0.0.1:3100',
    stateDir,
    env,
    startBridge: async ({ open, openSignIn }) => { bridgeOpen = open; bridgeSignIn = openSignIn; return { url: 'http://127.0.0.1:4555', token: 'b'.repeat(64), close() { bridgeClosed = true; } }; },
  });
  await controller.start();
  assert.equal(env.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL, 'http://127.0.0.1:4555');
  assert.equal(env.ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN, 'b'.repeat(64));
  assert.equal(bridgeOpen, controller.open);
  assert.equal(handlers.has('sweet-wallet-dashboard-install'), false);
  assert.equal(handlers.has('sweet-wallet-dashboard-uninstall'), false);
  const event = { sender: { id: 7 } };
  assert.equal((await handlers.get('sweet-wallet-dashboard-status')(event)).available, true);
  const opened = await handlers.get('sweet-wallet-dashboard-open')(event);
  assert.equal(opened.open, true);
  assert.equal(opened.readOnly, true);
  assert.equal(opened.profitWalletSettingsWritable, true);
  const created = FakeWindow.created[0];
  assert.equal(created.loadedUrl, 'http://127.0.0.1:3100/sweet-wallet-dashboard');
  await bridgeSignIn('/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=abcdefghijklmnopqrstuv');
  assert.deepEqual(externalOpens, ['http://127.0.0.1:3100/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=abcdefghijklmnopqrstuv']);
  assert.equal(FakeWindow.created.length, 1, 'sign-in reuses the open dashboard window');
  assert.equal(created.options.webPreferences.partition, SWEET_WALLET_DASHBOARD_PARTITION);
  assert.equal(created.options.webPreferences.sandbox, true);
  assert.equal(created.options.webPreferences.nodeIntegration, false);
  assert.equal(created.options.webPreferences.preload, undefined);
  assert.equal(productSession.checkHandler(), false);
  assert.equal(cookieWrites.length, 3);
  assert.deepEqual(cookieWrites.map((cookie) => cookie.path).sort(), [
    '/api/appstore/sweet-wallet-dashboard/ads',
    '/api/appstore/sweet-wallet-dashboard/alchemy',
    '/api/appstore/sweet-wallet-dashboard/profit-wallets',
  ]);
  for (const cookie of cookieWrites) {
    assert.equal(cookie.name, 'cortex_sweet_dashboard_renderer');
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.sameSite, 'strict');
  }
  const rendererTokenPath = path.join(stateDir, 'sweet-wallet-dashboard', 'renderer-token');
  assert.match(fs.readFileSync(rendererTokenPath, 'utf8').trim(), /^[a-f0-9]{64}$/);
  assert(cookieWrites.every((cookie) => cookie.value === fs.readFileSync(rendererTokenPath, 'utf8').trim()));
  if (process.platform !== 'win32') assert.equal(fs.statSync(rendererTokenPath).mode & 0o777, 0o600);
  const reset = await handlers.get('sweet-wallet-dashboard-reset')(event);
  assert.equal(reset.available, true);
  assert.equal(reset.open, false);
  assert.equal(productSession.cleared, 1);
  assert.equal(fs.existsSync(path.join(stateDir, 'sweet-wallet-dashboard')), false);
  controller.dispose();
  assert.equal(handlers.size, 0);
  assert.equal(bridgeClosed, true);
});

test('Sweet Wallet Dashboard IPC rejects non-workspace senders', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sweet-dashboard-sender-'));
  const handlers = new Map();
  const controller = createSweetWalletDashboardController({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    shell: {},
    session: { fromPartition: () => ({}) },
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
    getAppUrl: () => 'http://127.0.0.1:3100', stateDir: root,
  });
  assert.throws(() => handlers.get('sweet-wallet-dashboard-status')({ sender: { id: 99 } }), /only be managed/);
  controller.dispose();
});

test('Sweet Wallet Dashboard bridge only opens for the bearer token on loopback', async () => {
  const { startSweetWalletDashboardBridge } = require('./sweet-wallet-dashboard-bridge');
  let opens = 0;
  const signIns = [];
  const bridge = await startSweetWalletDashboardBridge({ open: async () => { opens += 1; return { open: true }; }, openSignIn: async (path) => { signIns.push(path); return { open: true }; }, env: {} });
  try {
    assert.match(bridge.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const denied = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { authorization: 'Bearer wrong' } });
    assert.equal(denied.status, 403);
    const crossSite = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { authorization: `Bearer ${bridge.token}`, origin: 'https://evil.example' } });
    assert.equal(crossSite.status, 403);
    const missing = await fetch(`${bridge.url}/other`, { method: 'POST', headers: { authorization: `Bearer ${bridge.token}` } });
    assert.equal(missing.status, 404);
    assert.equal(opens, 0);
    const ok = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { authorization: `Bearer ${bridge.token}` } });
    assert.deepEqual(await ok.json(), { ok: true, open: true });
    assert.equal(opens, 1);
    const post = (body) => fetch(`${bridge.url}/sign-in`, { method: 'POST', headers: { authorization: `Bearer ${bridge.token}`, 'content-type': 'application/json' }, body });
    for (const bad of ['{"path":"https://evil.example/"}', '{"path":"/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=x"}', '{"path":"/api/other?ticket=aaaaaaaaaaaaaaaaaaaa"}', 'not json']) {
      assert.equal((await post(bad)).status, 400, bad);
    }
    assert.equal(signIns.length, 0);
    const path = '/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=abcdefghijklmnopqrstuv';
    assert.equal((await post(JSON.stringify({ path }))).status, 200);
    assert.deepEqual(signIns, [path]);
  } finally {
    bridge.close();
  }
});

test('Sweet Wallet Dashboard bridge reuses a pre-assigned development address and token', async () => {
  const { startSweetWalletDashboardBridge } = require('./sweet-wallet-dashboard-bridge');
  const probe = await startSweetWalletDashboardBridge({ open: async () => ({ open: true }), openSignIn: async () => ({ open: true }), env: {} });
  const port = new URL(probe.url).port;
  probe.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const token = 'c'.repeat(64);
  const bridge = await startSweetWalletDashboardBridge({
    open: async () => ({ open: true }),
    openSignIn: async () => ({ open: true }),
    env: { ELECTRON_SWEET_DASHBOARD_BRIDGE_URL: `http://127.0.0.1:${port}`, ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN: token },
  });
  try {
    assert.equal(bridge.url, `http://127.0.0.1:${port}`);
    assert.equal(bridge.token, token);
  } finally {
    bridge.close();
  }
});

test('Sweet Wallet Dashboard reports opens, sign-ins, resets, wallet saves, app switches, and invite links to analytics', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweet-dashboard-analytics-'));
  const listeners = {};
  const register = (name) => (filter, listener) => { listeners[name] = listener ? { filter, listener } : null; };
  const productSession = {
    cookies: { async set() {} },
    webRequest: { onBeforeRequest: register('before'), onCompleted: register('completed'), onErrorOccurred: register('error') },
    async clearStorageData() {},
  };
  const handlers = new Map();
  const tracked = [];
  let bridgeSignIn = null;
  FakeWindow.created = [];
  const controller = createSweetWalletDashboardController({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    shell: { openExternal: async () => {} },
    session: { fromPartition: () => productSession },
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
    getAppUrl: () => 'http://127.0.0.1:3100',
    stateDir,
    env: {},
    startBridge: async ({ openSignIn }) => { bridgeSignIn = openSignIn; return { url: 'http://127.0.0.1:4555', token: 'b'.repeat(64), close() {} }; },
    trackAnalytics: (name, params) => tracked.push(params ? { name, params } : { name }),
  });
  await controller.start();
  await controller.open();
  await controller.open();
  const origin = 'http://127.0.0.1:3100';
  const opener = FakeWindow.created[0].webContents.openHandler;
  opener({ url: `${origin}/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=x` });
  opener({ url: 'https://example.com/help' });
  await bridgeSignIn('/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=abcdefghijklmnopqrstuv');

  const wallets = `${origin}/api/appstore/sweet-wallet-dashboard/profit-wallets`;
  const done = (details) => listeners.completed.listener(details);
  done({ id: 1, url: wallets, method: 'GET', statusCode: 200 });
  done({ id: 2, url: wallets, method: 'PUT', statusCode: 400 });
  done({ id: 3, url: 'http://127.0.0.1:9999/api/appstore/sweet-wallet-dashboard/profit-wallets', method: 'PUT', statusCode: 200 });
  done({ id: 4, url: wallets, method: 'PUT', statusCode: 200 });

  const appRoute = `${origin}/api/appstore/sweet-wallet-dashboard/app`;
  const before = (details) => new Promise((resolve) => listeners.before.listener(details, resolve));
  const body = (value) => [{ bytes: Buffer.from(JSON.stringify(value)) }];
  assert.deepEqual(await before({ id: 10, url: appRoute, method: 'POST', uploadData: body({ app: 'sweet_hyper' }) }), {});
  await before({ id: 11, url: appRoute, method: 'POST', uploadData: body({ app: 'not-an-app' }) });
  await before({ id: 12, url: appRoute, method: 'POST', uploadData: body({ app: 'sweet_make' }) });
  done({ id: 10, url: appRoute, method: 'POST', statusCode: 200 });
  done({ id: 11, url: appRoute, method: 'POST', statusCode: 200 });
  done({ id: 12, url: appRoute, method: 'POST', statusCode: 500 });

  const invite = `${origin}/api/appstore/sweet-wallet-dashboard/invite-event`;
  assert.ok(listeners.completed.filter.urls.includes('*://*/api/appstore/sweet-wallet-dashboard/invite-event*'));
  done({ id: 20, url: `${invite}?action=shown&app=sweet`, method: 'POST', statusCode: 204 });
  done({ id: 21, url: `${invite}?action=copied&app=sweet_donut`, method: 'POST', statusCode: 204 });
  done({ id: 22, url: `${invite}?action=leaked&app=sweet`, method: 'POST', statusCode: 204 });
  done({ id: 23, url: `${invite}?action=shown&app=unknown`, method: 'POST', statusCode: 204 });
  done({ id: 24, url: `${invite}?action=shown&app=sweet`, method: 'POST', statusCode: 400 });
  done({ id: 25, url: `http://127.0.0.1:9999/api/appstore/sweet-wallet-dashboard/invite-event?action=shown&app=sweet`, method: 'POST', statusCode: 204 });

  await handlers.get('sweet-wallet-dashboard-reset')({ sender: { id: 7 } });

  assert.deepEqual(tracked, [
    { name: 'referral_dashboard_open', params: { window_state: 'new' } },
    { name: 'referral_dashboard_open', params: { window_state: 'existing' } },
    { name: 'sweet_sign_in_click', params: { provider: 'google', source: 'dashboard' } },
    { name: 'referral_dashboard_open', params: { window_state: 'existing' } },
    { name: 'sweet_sign_in_click', params: { provider: 'google', source: 'agent' } },
    { name: 'wallet_configured' },
    { name: 'dashboard_app_switch', params: { app_id: 'sweet_hyper' } },
    { name: 'referral_link_generated', params: { action: 'shown', app_id: 'sweet' } },
    { name: 'referral_link_generated', params: { action: 'copied', app_id: 'sweet_donut' } },
    { name: 'sweet_wallet_reset' },
  ]);
  controller.dispose();
  assert.equal(listeners.before, null, 'dispose removes the request observers');
  assert.equal(listeners.completed, null);
});

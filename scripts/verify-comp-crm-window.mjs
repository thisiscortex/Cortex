import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const {
  createCompCrmController,
  __testUtils,
} = require(path.join(root, 'electron', 'comp-crm-main.js'));
const { requireActiveAppStoreSubscription } = require(path.join(root, 'electron', 'appstore-entitlement.js'));

let entitlementAttempts = 0;
const retriedEntitlement = await requireActiveAppStoreSubscription(
  () => 'http://127.0.0.1:3100',
  async () => {
    entitlementAttempts += 1;
    if (entitlementAttempts < 3) throw new Error('transient loopback reset');
    return new Response(JSON.stringify({ subscribed: true, expiresAt: '2999-01-01T00:00:00.000Z' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  },
);
assert.equal(retriedEntitlement.subscribed, true);
assert.equal(entitlementAttempts, 3, 'Electron entitlement must retry bounded loopback transport failures.');
await assert.rejects(
  () => requireActiveAppStoreSubscription(
    () => 'https://example.com',
    async () => new Response(JSON.stringify({ subscribed: true }), { status: 200 }),
  ),
  (error) => error.code === 'APP_STORE_SUBSCRIPTION_UNAVAILABLE',
  'Electron entitlement must reject a non-loopback Cortex origin.',
);
// `next dev` serves the development renderer from http://localhost:<port>, so the
// gate must accept that loopback name as well as the packaged numeric host.
for (const developmentOrigin of ['http://localhost:3100', 'http://[::1]:3100']) {
  const developmentEntitlement = await requireActiveAppStoreSubscription(
    () => developmentOrigin,
    async () => new Response(JSON.stringify({ subscribed: true, expiresAt: '2999-01-01T00:00:00.000Z' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
  assert.equal(
    developmentEntitlement.subscribed,
    true,
    `Electron entitlement must accept the ${developmentOrigin} loopback origin.`,
  );
}

class FakeWebContents extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.url = '';
    this.destroyed = false;
    this.windowOpenHandler = null;
    this.executed = [];
  }

  isDestroyed() { return this.destroyed; }
  getURL() { return this.url; }
  setWindowOpenHandler(handler) { this.windowOpenHandler = handler; }
  async executeJavaScript(source) {
    this.executed.push(source);
    if (this.url.includes('console.cloud.google.com')) {
      return {
        status: 'completed',
        values: {
          ALLOWED_SIGN_IN: 'owner@example.com',
          GOOGLE_CLIENT_ID: '123456789-cortex.apps.googleusercontent.com',
          GOOGLE_CLIENT_SECRET: 'GOCSPX-abcdefghijk',
        },
      };
    }
    return { status: 'waiting', values: {} };
  }
}

class FakeBrowserWindow extends EventEmitter {
  static instances = [];
  static nextLoadGate = null;

  constructor(options) {
    super();
    this.options = options;
    this.destroyed = false;
    this.minimized = false;
    this.visible = false;
    this.focused = false;
    this.webContents = new FakeWebContents(100 + FakeBrowserWindow.instances.length);
    FakeBrowserWindow.instances.push(this);
  }

  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  restore() { this.minimized = false; }
  show() { this.visible = true; }
  focus() { this.focused = true; }
  setMenu() {}
  setTitle() {}
  async loadURL(url) {
    this.url = url;
    this.webContents.url = url;
    const gate = FakeBrowserWindow.nextLoadGate;
    FakeBrowserWindow.nextLoadGate = null;
    if (gate) await gate;
    if (this.destroyed) throw new Error('window destroyed while loading');
    this.emit('ready-to-show');
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.webContents.destroyed = true;
    this.emit('closed');
  }
}

const makeSession = () => {
  const session = {
    permissionRequestHandler: null,
    permissionCheckHandler: null,
    headerHandler: null,
    setPermissionRequestHandler(handler) { this.permissionRequestHandler = handler; },
    setPermissionCheckHandler(handler) { this.permissionCheckHandler = handler; },
    webRequest: { onHeadersReceived: (handler) => { session.headerHandler = handler; } },
    cookies: { async flushStore() {} },
  };
  return session;
};

const sessions = new Map();
const electronSession = {
  fromPartition(partition) {
    if (!sessions.has(partition)) sessions.set(partition, makeSession());
    return sessions.get(partition);
  },
};

const handlers = new Map();
const ipcMain = {
  handle(channel, handler) { handlers.set(channel, handler); },
  removeHandler(channel) { handlers.delete(channel); },
};

const sent = [];
const mainWebContents = {
  id: 7,
  isDestroyed: () => false,
  send(channel, payload) { sent.push({ channel, payload }); },
};
const mainWindow = { isDestroyed: () => false, webContents: mainWebContents };
const mainFrame = {};
mainFrame.mainFrame = mainFrame;
mainWebContents.mainFrame = mainFrame;
const mainEvent = { sender: mainWebContents, senderFrame: mainFrame };

let entitlementActive = true;
const requests = [];
const fetchImpl = async (url, init = {}) => {
  requests.push({ url: String(url), init });
  if (init.method === 'POST') {
    return new Response(JSON.stringify({
      runtime: {
        state: 'running', appReady: true, apiReady: true,
        agentReady: true, postgresReady: true, error: null,
      },
      openUrl: 'http://localhost:4400',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response(JSON.stringify({
    config: { ports: { app: 4400, api: 4401, agent: 4402, postgres: 5440 } },
    runtime: {
      state: 'running', appReady: true, apiReady: true,
      agentReady: true, postgresReady: true, error: null,
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};

const externalUrls = [];
const controller = createCompCrmController({
  BrowserWindow: FakeBrowserWindow,
  ipcMain,
  electronSession,
  shell: { openExternal(url) { externalUrls.push(String(url)); } },
  getMainWindow: () => mainWindow,
  getAppUrl: () => 'http://127.0.0.1:3100',
  platform: 'darwin',
  fetchImpl,
  requireSubscription: async (getSubscriptionAppUrl) => {
    assert.equal(typeof getSubscriptionAppUrl, 'function', 'CRM entitlement must receive the App URL resolver callback.');
    assert.equal(getSubscriptionAppUrl(), 'http://127.0.0.1:3100');
    if (!entitlementActive) throw new Error('An active subscription is required.');
  },
  setupScanMs: 5,
  runtimePollMs: 60_000,
});

assert.deepEqual([...handlers.keys()].sort(), [
  'comp-crm:oauth-start', 'comp-crm:open', 'comp-crm:status',
]);

const opener = handlers.get('comp-crm:open');
await assert.rejects(
  () => opener({ sender: { id: 99 }, senderFrame: mainFrame }),
  (error) => error.code === 'comp_crm_ui_forbidden',
);

await opener(mainEvent);
assert.equal(FakeBrowserWindow.instances.length, 1, 'Open must create one CRM product window.');
const product = FakeBrowserWindow.instances[0];
assert.equal(product.url, 'http://localhost:4400/');
assert.equal(product.options.webPreferences.partition, __testUtils.PRODUCT_PARTITION);
assert.equal(product.options.webPreferences.preload, undefined, 'CRM content must receive no preload.');
assert.equal(product.options.webPreferences.nodeIntegration, false);
assert.equal(product.options.webPreferences.contextIsolation, true);
assert.equal(product.options.webPreferences.sandbox, true);
assert.equal(product.options.webPreferences.webviewTag, false);
assert.equal(product.options.parent, undefined, 'CRM product must be an independent top-level window.');

product.focused = false;
await opener(mainEvent);
assert.equal(FakeBrowserWindow.instances.length, 1, 'Second Open must reuse the singleton.');
assert.equal(product.focused, true);
entitlementActive = false;
await assert.rejects(() => opener(mainEvent), /active subscription/);
entitlementActive = true;

const googlePopupDecision = product.webContents.windowOpenHandler({
  url: 'https://accounts.google.com/o/oauth2/auth?client_id=test',
});
assert.equal(googlePopupDecision.action, 'allow');
assert.equal(
  googlePopupDecision.overrideBrowserWindowOptions.webPreferences.partition,
  __testUtils.PRODUCT_PARTITION,
);
assert.equal(product.webContents.windowOpenHandler({ url: 'javascript:alert(1)' }).action, 'deny');
const productPopup = new FakeBrowserWindow(googlePopupDecision.overrideBrowserWindowOptions);
product.webContents.emit('did-create-window', productPopup);
const nestedGoogleUrl = 'https://accounts.google.com/signin/v2/challenge/ipp?continue=test';
assert.equal(
  productPopup.webContents.windowOpenHandler({ url: nestedGoogleUrl }).action,
  'deny',
  'A nested Google continuation must not create a third window.',
);
await new Promise((resolve) => setImmediate(resolve));
assert.equal(
  productPopup.url,
  nestedGoogleUrl,
  'A phone-confirmed Google target=_blank continuation must stay in the existing CRM login popup.',
);
assert.deepEqual(externalUrls, [], 'An allowlisted Google continuation must not be handed to the default browser.');
const externalHelpUrl = 'https://example.com/help';
assert.equal(productPopup.webContents.windowOpenHandler({ url: externalHelpUrl }).action, 'deny');
assert.deepEqual(externalUrls, [externalHelpUrl], 'Non-provider HTTPS links retain explicit external-browser behavior.');
assert.equal(
  productPopup.webContents.windowOpenHandler({ url: 'javascript:alert(1)' }).action,
  'deny',
  'A product login popup must not create an unguarded nested window.',
);
productPopup.destroy();

const callbackPopup = new FakeBrowserWindow(googlePopupDecision.overrideBrowserWindowOptions);
product.webContents.emit('did-create-window', callbackPopup);
assert.equal(
  callbackPopup.webContents.windowOpenHandler({
    url: 'http://localhost:4401/api/auth/callback/google?code=fake&state=fake',
  }).action,
  'deny',
  'A target=_blank loopback callback must not create another window.',
);
await new Promise((resolve) => setImmediate(resolve));
assert.equal(callbackPopup.destroyed, true, 'The exact callback must close the CRM login popup.');
assert.equal(product.url, 'http://localhost:4400/', 'The exact callback must reload the CRM product origin.');
assert.deepEqual(externalUrls, [externalHelpUrl], 'The exact loopback callback must never reach the default browser.');

const productSession = sessions.get(__testUtils.PRODUCT_PARTITION);
let coopResult = null;
productSession.headerHandler({
  resourceType: 'mainFrame',
  url: 'https://accounts.google.com/signin',
  responseHeaders: {
    'Cross-Origin-Opener-Policy': ['same-origin'],
    'Content-Security-Policy': ["default-src 'self'"],
  },
}, (result) => { coopResult = result; });
assert.equal(coopResult.responseHeaders['Cross-Origin-Opener-Policy'], undefined);
assert.deepEqual(coopResult.responseHeaders['Content-Security-Policy'], ["default-src 'self'"]);

const oauthStart = handlers.get('comp-crm:oauth-start');
entitlementActive = false;
await assert.rejects(
  () => oauthStart(mainEvent, { provider: 'google', mode: 'capture-existing', apiPort: 4401, confirmed: false }),
  /active subscription/,
);
entitlementActive = true;
await assert.rejects(
  () => oauthStart(mainEvent, { provider: 'google', mode: 'capture-existing', apiPort: 4499, confirmed: false }),
  (error) => error.code === 'comp_crm_oauth_setup_invalid',
);
await assert.rejects(
  () => oauthStart(mainEvent, { provider: 'google', mode: 'auto-create', apiPort: 4401, confirmed: false }),
  (error) => error.code === 'comp_crm_oauth_setup_invalid',
);
const setupStatus = await oauthStart(mainEvent, {
  provider: 'google', mode: 'auto-create', apiPort: 4401, confirmed: true,
});
assert.equal(setupStatus.status, 'open');
assert.equal(FakeBrowserWindow.instances.length, 4);
const setup = FakeBrowserWindow.instances[3];
assert.equal(setup.options.webPreferences.partition, __testUtils.SETUP_PARTITION);
assert.equal(setup.options.webPreferences.preload, undefined);
assert.equal(
  setup.webContents.windowOpenHandler({ url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize' }).action,
  'deny',
  'A Google setup flow must not open a Microsoft login origin.',
);
const setupPopupDecision = setup.webContents.windowOpenHandler({ url: 'https://accounts.google.com/signin' });
assert.equal(setupPopupDecision.action, 'allow');
const setupPopup = new FakeBrowserWindow(setupPopupDecision.overrideBrowserWindowOptions);
setup.webContents.emit('did-create-window', setupPopup);
assert.equal(
  setupPopup.webContents.windowOpenHandler({ url: 'javascript:alert(1)' }).action,
  'deny',
  'A setup login popup must not create an unguarded nested window.',
);
setupPopup.destroy();
await new Promise((resolve) => setTimeout(resolve, 30));
const completion = sent.find((entry) => entry.channel === 'comp-crm:oauth-completed');
assert(completion, 'Successful setup scan must emit one completion.');
assert.equal(completion.payload.provider, 'google');
assert.equal(completion.payload.values.GOOGLE_CLIENT_SECRET, 'GOCSPX-abcdefghijk');
assert.equal(setup.destroyed, true, 'Completed setup must close and clean its window.');

assert.throws(
  () => __testUtils.validateRuntimeUrl('https://example.com'),
  (error) => error.code === 'comp_crm_invalid_runtime_url',
);
assert.equal(__testUtils.isFederatedLoginUrl('https://login.microsoftonline.com/common/oauth2/v2.0/authorize'), true);
assert.equal(__testUtils.isFederatedLoginUrl('https://evil.example/login'), false);
assert.equal(__testUtils.isFederatedLoginUrlForProvider('https://accounts.google.com/signin', 'google'), true);
assert.equal(__testUtils.isFederatedLoginUrlForProvider('https://login.microsoftonline.com/common', 'google'), false);
assert.equal(__testUtils.isFederatedLoginUrlForProvider('https://login.microsoftonline.com/common', 'microsoft'), true);

const lifecycle = await controller.startLifecycleBridge();
const transactionId = '123e4567-e89b-42d3-a456-426614174000';
const lifecycleHeaders = {
  'x-cortex-comp-crm-host-token': lifecycle.token,
  'x-cortex-comp-crm-lifecycle-transaction': transactionId,
  'x-cortex-comp-crm-lifecycle-action': 'stop',
};
assert.equal((await fetch(`${lifecycle.url}/prepare`, {
  method: 'POST',
  headers: { ...lifecycleHeaders, 'x-cortex-comp-crm-host-token': '0'.repeat(64) },
})).status, 403, 'Lifecycle requests require the launch-only host token.');
assert.equal((await fetch(`${lifecycle.url}/prepare?unexpected=1`, {
  method: 'POST', headers: lifecycleHeaders,
})).status, 400, 'Lifecycle endpoints reject query-bearing variants.');
assert.equal((await fetch(`${lifecycle.url}/prepare`, {
  method: 'POST', headers: lifecycleHeaders, body: 'unexpected',
})).status, 400, 'Lifecycle endpoints reject request bodies.');
const prepared = await fetch(`${lifecycle.url}/prepare`, { method: 'POST', headers: lifecycleHeaders });
assert.equal(prepared.status, 200);
assert.equal(product.destroyed, true, 'Lifecycle prepare must close the product window before mutation.');
await assert.rejects(
  () => opener(mainEvent),
  (error) => error.code === 'comp_crm_lifecycle_in_progress',
);
const completed = await fetch(`${lifecycle.url}/complete`, { method: 'POST', headers: lifecycleHeaders });
assert.equal(completed.status, 200);
assert.equal(
  (await fetch(`${lifecycle.url}/prepare`, { method: 'POST', headers: lifecycleHeaders })).status,
  409,
  'A terminal transaction ID must never prepare a second mutation.',
);
const mismatchedTerminal = await fetch(`${lifecycle.url}/complete`, {
  method: 'POST',
  headers: { ...lifecycleHeaders, 'x-cortex-comp-crm-lifecycle-action': 'restart' },
});
assert.equal(mismatchedTerminal.status, 409, 'A completed transaction remains bound to its original action.');

assert.equal((await controller.status()).open, false, 'Closing CRM window must clear only window state.');
assert.equal(requests.filter((entry) => entry.init.method === 'POST').length, 1, 'Closing window must not stop runtime.');

await opener(mainEvent);
const restartHeaders = {
  'x-cortex-comp-crm-host-token': lifecycle.token,
  'x-cortex-comp-crm-lifecycle-transaction': '133e4567-e89b-42d3-a456-426614174000',
  'x-cortex-comp-crm-lifecycle-action': 'restart',
};
assert.equal((await fetch(`${lifecycle.url}/prepare`, { method: 'POST', headers: restartHeaders })).status, 200);
assert.equal((await controller.status()).open, false, 'Restart prepare must close the existing product window.');
assert.equal((await fetch(`${lifecycle.url}/complete`, { method: 'POST', headers: restartHeaders })).status, 200);
await new Promise((resolve) => setTimeout(resolve, 25));
assert.equal((await controller.status()).open, true, 'Successful restart must reopen a window that was open before prepare.');

await controller.dispose();
assert.equal(handlers.size, 0, 'Dispose must remove every CRM IPC handler.');

// Lifecycle prepare must win a race against an Open call paused at entitlement.
const raceHandlers = new Map();
const raceIpcMain = {
  handle(channel, handler) { raceHandlers.set(channel, handler); },
  removeHandler(channel) { raceHandlers.delete(channel); },
};
let releaseEntitlement;
const entitlementGate = new Promise((resolve) => { releaseEntitlement = resolve; });
const raceController = createCompCrmController({
  BrowserWindow: FakeBrowserWindow,
  ipcMain: raceIpcMain,
  electronSession,
  shell: { openExternal() {} },
  getMainWindow: () => mainWindow,
  getAppUrl: () => 'http://127.0.0.1:3100',
  platform: 'darwin',
  fetchImpl,
  requireSubscription: () => entitlementGate,
});
const raceLifecycle = await raceController.startLifecycleBridge();
const instanceCountBeforeRace = FakeBrowserWindow.instances.length;
const racingOpen = raceHandlers.get('comp-crm:open')(mainEvent);
const raceHeaders = {
  'x-cortex-comp-crm-host-token': raceLifecycle.token,
  'x-cortex-comp-crm-lifecycle-transaction': '223e4567-e89b-42d3-a456-426614174000',
  'x-cortex-comp-crm-lifecycle-action': 'stop',
};
assert.equal((await fetch(`${raceLifecycle.url}/prepare`, { method: 'POST', headers: raceHeaders })).status, 200);
releaseEntitlement();
await assert.rejects(racingOpen, (error) => error.code === 'comp_crm_lifecycle_in_progress');
assert.equal(FakeBrowserWindow.instances.length, instanceCountBeforeRace, 'A prepared lifecycle barrier must prevent a late Open window.');
await fetch(`${raceLifecycle.url}/abort`, { method: 'POST', headers: raceHeaders });

// A setup window whose initial load loses a lifecycle race must not install a
// timer, emit credentials, or clear a newer flow after it resumes.
let releaseSetupLoad;
FakeBrowserWindow.nextLoadGate = new Promise((resolve) => { releaseSetupLoad = resolve; });
const setupRace = raceHandlers.get('comp-crm:oauth-start')(mainEvent, {
  provider: 'google', mode: 'capture-existing', apiPort: 4401, confirmed: false,
});
const setupRaceHeaders = {
  'x-cortex-comp-crm-host-token': raceLifecycle.token,
  'x-cortex-comp-crm-lifecycle-transaction': '323e4567-e89b-42d3-a456-426614174000',
  'x-cortex-comp-crm-lifecycle-action': 'stop',
};
assert.equal((await fetch(`${raceLifecycle.url}/prepare`, { method: 'POST', headers: setupRaceHeaders })).status, 200);
releaseSetupLoad();
await assert.rejects(setupRace, (error) => error.code === 'comp_crm_oauth_setup_invalid' || error.code === 'comp_crm_oauth_setup_cancelled');
await fetch(`${raceLifecycle.url}/abort`, { method: 'POST', headers: setupRaceHeaders });
await raceController.dispose();

// If Next disappears after prepare, Electron must remain fail-closed until a
// bounded recovery check proves no installer mutation is still running. A
// stale/idle operation is an abort proof, never a success proof.
const recoveryHandlers = new Map();
const recoveryController = createCompCrmController({
  BrowserWindow: FakeBrowserWindow,
  ipcMain: {
    handle(channel, handler) { recoveryHandlers.set(channel, handler); },
    removeHandler(channel) { recoveryHandlers.delete(channel); },
  },
  electronSession,
  shell: { openExternal() {} },
  getMainWindow: () => mainWindow,
  getAppUrl: () => 'http://127.0.0.1:3100',
  platform: 'darwin',
  fetchImpl: async (url, init = {}) => {
    if (String(url).includes('/api/appstore/install?productId=comp-crm')) {
      return new Response(JSON.stringify({
        op: null, state: 'idle', startedAt: null, finishedAt: null,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return fetchImpl(url, init);
  },
  requireSubscription: async () => {},
  lifecycleRecoveryMs: 5,
  lifecycleRecoveryRetryMs: 5,
});
const recoveryLifecycle = await recoveryController.startLifecycleBridge();
const recoveryHeaders = {
  'x-cortex-comp-crm-host-token': recoveryLifecycle.token,
  'x-cortex-comp-crm-lifecycle-transaction': '423e4567-e89b-42d3-a456-426614174000',
  'x-cortex-comp-crm-lifecycle-action': 'install',
};
assert.equal((await fetch(`${recoveryLifecycle.url}/prepare`, { method: 'POST', headers: recoveryHeaders })).status, 200);
await new Promise((resolve) => setTimeout(resolve, 25));
const afterRecoveryHeaders = {
  ...recoveryHeaders,
  'x-cortex-comp-crm-lifecycle-transaction': '523e4567-e89b-42d3-a456-426614174000',
};
assert.equal(
  (await fetch(`${recoveryLifecycle.url}/prepare`, { method: 'POST', headers: afterRecoveryHeaders })).status,
  200,
  'Fresh idle installer proof must release an orphaned lifecycle barrier as aborted.',
);
await fetch(`${recoveryLifecycle.url}/abort`, { method: 'POST', headers: afterRecoveryHeaders });
await recoveryController.dispose();

const windowsHandlers = new Map();
const windowsController = createCompCrmController({
  BrowserWindow: FakeBrowserWindow,
  ipcMain: {
    handle(channel, handler) { windowsHandlers.set(channel, handler); },
    removeHandler(channel) { windowsHandlers.delete(channel); },
  },
  electronSession,
  shell: { openExternal() {} },
  getMainWindow: () => mainWindow,
  getAppUrl: () => 'http://127.0.0.1:3100',
  platform: 'win32',
  fetchImpl,
  requireSubscription: async () => {},
});
const windowsStatus = await windowsHandlers.get('comp-crm:status')(mainEvent);
assert.equal(windowsStatus.supported, false);
assert.equal(windowsStatus.errorCode, 'comp_crm_unsupported_platform');
await assert.rejects(
  () => windowsHandlers.get('comp-crm:open')(mainEvent),
  (error) => error.code === 'comp_crm_unsupported_platform',
);
await windowsController.dispose();

console.log('Comp AI CRM dedicated-window host verified.');

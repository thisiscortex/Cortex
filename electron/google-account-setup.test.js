'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGoogleAccountSetup } = require('./google-account-setup');

const frame = { url: 'http://127.0.0.1:32000' };
const sender = { mainFrame: frame };
const caller = { sender, senderFrame: frame };
const tick = () => new Promise(resolve => setImmediate(resolve));
const fakeProject = 'cortex-google-cloud-test';
const fakeId = '123456-aabbcc.apps.googleusercontent.com';
const fakeSecret = 'GOCSPX-test-only-abcdefghijkl';

function fixture({ url, saved, scan, cookies = [], logFile }) {
  const removed = [];
  const storage = [];
  const savedCalls = [];
  const windows = [];
  const handlers = new Map();
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.hidden = true;
      this.destroyed = false;
      this.webContents = new EventEmitter();
      this.webContents.getURL = () => url;
      this.webContents.setWindowOpenHandler = callback => { this.open = callback; };
      this.webContents.executeJavaScript = scan;
      windows.push(this);
    }
    isDestroyed() { return this.destroyed; }
    loadURL() { return Promise.resolve(); }
    show() { this.hidden = false; }
    hide() { this.hidden = true; }
    focus() {}
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const native = createGoogleAccountSetup({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) },
    getWindow: () => ({ isDestroyed: () => false, webContents: sender }),
    getAppUrl: () => frame.url,
    partition: 'persist:cortex-test',
    electronSession: { fromPartition: () => ({
      cookies: { get: async () => cookies, remove: async (url, name) => { removed.push(`${url}|${name}`); } },
      clearStorageData: async options => { storage.push(options); },
    }) },
    saveClient: async input => savedCalls.push({ method: 'save', input }),
    updateAudience: async input => savedCalls.push({ method: 'update', input }),
    readClientIdentity: async () => saved,
    logFile,
  });
  return { removed, storage, call: (method, event = caller) => handlers.get('google-account-setup:' + method)(event), handlers, windows, savedCalls, native };
}

const handlersCall = (f, method, event, ...args) => f.handlers.get('google-account-setup:' + method)(event, ...args);

test('Google setup denies foreign and subframe callers and never scans sign-in', async () => {
  let scans = 0;
  const f = fixture({ url: 'https://accounts.google.com/v3/signin/identifier', scan: async () => { scans += 1; } });
  try {
    assert.throws(() => f.call('status', { sender, senderFrame: { url: frame.url } }), /google_account_unavailable/);
    await assert.rejects(f.call('start', { sender: {}, senderFrame: frame }), /google_account_unavailable/);
    await f.call('start');
    await tick();
    assert.equal(f.call('status').phase, 'sign-in');
    assert.equal(f.windows[0].hidden, false);
    assert.equal(scans, 0);
    assert.equal(f.windows[0].options.webPreferences.sandbox, true);
    assert.deepEqual(f.windows[0].open({ url: 'https://example.com' }), { action: 'deny' });
  } finally { f.native.dispose(); }
});

test('Google setup permits the Google-owned YouTube sign-in connection check without scanning it', async () => {
  let scans = 0;
  const f = fixture({
    url: 'https://accounts.youtube.com/accounts/CheckConnection?pmpo=https%3A%2F%2Faccounts.google.com',
    scan: async () => { scans += 1; },
  });
  try {
    await f.call('start');
    await tick();
    assert.equal(f.call('status').phase, 'sign-in');
    assert.equal(f.windows[0].hidden, false);
    assert.equal(scans, 0);
  } finally { f.native.dispose(); }
});

test('Google setup hides the console and sends credentials only to the native vault', async () => {
  const f = fixture({ url: 'https://console.cloud.google.com/auth/clients?project=' + fakeProject, scan: async () => ({
    status: 'completed', projectId: fakeProject, audience: 'external-production', values: {
      GOOGLE_CLIENT_ID: fakeId, GOOGLE_CLIENT_SECRET: fakeSecret, ALLOWED_SIGN_IN: 'fixture@example.com',
    },
  }) });
  try {
    const start = await f.call('start');
    assert.equal(start.phase, 'preparing');
    assert.equal(f.windows[0].hidden, true);
    await tick();
    const ready = f.call('status');
    assert.deepEqual(ready, { phase: 'ready', progress: 100, account: 'fixture@example.com' });
    assert.deepEqual(f.savedCalls, [{ method: 'save', input: {
      clientId: fakeId, clientSecret: fakeSecret, projectId: fakeProject, audience: 'external-production', replaceExisting: false,
    } }]);
    assert.equal(JSON.stringify(ready).includes(fakeSecret), false);
    assert.equal(f.windows[0].destroyed, true);
    assert.deepEqual(f.call('acknowledge'), { phase: 'idle', progress: 0 });
  } finally { f.native.dispose(); }
});

test('Google setup preserves an existing vault secret when upgrading audience', async () => {
  const saved = { clientId: fakeId, projectId: fakeProject, audience: 'external-testing' };
  const f = fixture({
    url: 'https://console.cloud.google.com/auth/audience?project=' + fakeProject, saved,
    scan: async () => ({ status: 'completed', projectId: fakeProject, audience: 'external-production', values: {} }),
  });
  try {
    await f.call('start');
    await tick();
    assert.deepEqual(f.savedCalls, [{ method: 'update', input: { ...saved, audience: 'external-production' } }]);
    assert.equal(f.call('status').phase, 'ready');
  } finally { f.native.dispose(); }
});

test('Google setup at the project quota waits for the user to pick one of the listed projects', async () => {
  const pinned = [];
  let staleClientPassedAfterChoice = false;
  const f = fixture({
    url: 'https://console.cloud.google.com/cloud-resource-manager?hl=en',
    saved: { clientId: fakeId, projectId: 'omega-monolith-496807-m5', audience: 'external-testing' },
    scan: async (expression) => {
      // The scan expression ends with its arguments: ("google",[attempts],{options}).
      const attempts = JSON.parse(expression.match(/\("google",(\[[^\]]*\]),\{[^\n]*\}\)$/)?.[1] ?? '[]');
      if (attempts.some(key => key.startsWith('google-project-resolved:'))) {
        staleClientPassedAfterChoice = expression.includes(fakeId);
        pinned.push(...attempts.filter(key => key.startsWith('google-project-resolved:')));
        return { status: 'completed', projectId: 'omega-monolith-496807-m5', audience: 'external-testing', values: {
          GOOGLE_CLIENT_ID: '999999999999-replacementclient.apps.googleusercontent.com',
          GOOGLE_CLIENT_SECRET: 'GOCSPX-replacement-secret',
        } };
      }
      return { status: 'google-project-choice-required', projects: [
        { id: 'omega-monolith-496807-m5', name: 'google-apis\u0007-qfxuap' },
        { id: 'not a project', name: 'x' },
        { id: 'omega-monolith-496807-m5', name: 'duplicate' },
      ] };
    },
  });
  try {
    await f.call('start');
    await tick();
    const choosing = f.call('status');
    assert.deepEqual(choosing, { phase: 'choose-project', progress: 8, projects: [{ id: 'omega-monolith-496807-m5', name: 'google-apis-qfxuap' }] });
    assert.equal(f.windows[0].hidden, true);
    const choose = (id, event = caller) => handlersCall(f, 'choose-project', event, id);
    assert.throws(() => choose('someone-elses-project'), /google_project_invalid/);
    assert.throws(() => choose('omega-monolith-496807-m5', { sender: {}, senderFrame: frame }), /google_account_unavailable/);
    assert.equal(choose('omega-monolith-496807-m5').phase, 'preparing');
    await tick();
    assert.ok(pinned.includes('google-project-resolved:omega-monolith-496807-m5'));
    assert.equal(staleClientPassedAfterChoice, false);
    assert.equal(f.savedCalls[0].input.replaceExisting, true);
    assert.throws(() => choose('omega-monolith-496807-m5'), /google_project_invalid/);
  } finally { f.native.dispose(); }
});

test('Google setup with no usable project ends as project-limit, and a pending choice can be cancelled', async () => {
  const none = fixture({ url: 'https://console.cloud.google.com/cloud-resource-manager?hl=en', scan: async () => ({ status: 'google-project-limit-no-projects' }) });
  try {
    await none.call('start');
    await tick();
    assert.deepEqual(none.call('status'), { phase: 'error', progress: 8, reason: 'project-limit' });
  } finally { none.native.dispose(); }
  const pending = fixture({ url: 'https://console.cloud.google.com/cloud-resource-manager?hl=en', scan: async () => ({
    status: 'google-project-choice-required', projects: [{ id: 'omega-monolith-496807-m5', name: 'x' }],
  }) });
  try {
    await pending.call('start');
    await tick();
    assert.equal(pending.call('status').phase, 'choose-project');
    assert.deepEqual(pending.call('acknowledge'), { phase: 'idle', progress: 0 });
    assert.equal(pending.windows[0].destroyed, true);
  } finally { pending.native.dispose(); }
});

test('Google setup preserves sign-in for a saved client, but fresh connect and explicit clear forget it', async () => {
  const cookies = [
    { domain: '.google.com', name: 'SID', path: '/', secure: true },
    { domain: 'accounts.google.com', name: 'LSID', path: '/', secure: true },
    { domain: 'example.com', name: 'keep', path: '/', secure: false },
  ];
  const f = fixture({ url: 'https://accounts.google.com/v3/signin/identifier', scan: async () => {}, cookies });
  try {
    await f.call('start');
    await tick();
    assert.deepEqual(f.removed, ['https://google.com/|SID', 'https://accounts.google.com/|LSID']);
    assert.ok(f.storage[0].origins.includes('https://accounts.google.com'));
    // While the sign-in window is open an explicit clear leaves the session alone.
    f.removed.length = 0;
    await f.call('clear-session');
    assert.deepEqual(f.removed, []);
    f.windows[0].destroy();
    await f.call('acknowledge');
    await f.call('clear-session');
    assert.equal(f.removed.length, 2);
  } finally { f.native.dispose(); }

  const saved = fixture({
    url: 'https://accounts.google.com/v3/signin/identifier', scan: async () => {}, cookies,
    saved: { clientId: fakeId, projectId: fakeProject, audience: 'external-testing' },
  });
  try {
    await saved.call('start');
    await tick();
    assert.deepEqual(saved.removed, []);
    assert.deepEqual(saved.storage, []);
    saved.windows[0].destroy();
    await saved.call('acknowledge');
    await saved.call('clear-session');
    assert.equal(saved.removed.length, 2);
  } finally { saved.native.dispose(); }
});

test('Google setup follows Google country sign-in hosts but rejects lookalikes', async () => {
  const f = fixture({ url: 'https://accounts.google.com.vn/v3/signin/identifier', scan: async () => {} });
  try {
    await f.call('start');
    await tick();
    const navigate = url => { let blocked = false; f.windows[0].webContents.emit('will-navigate', { preventDefault: () => { blocked = true; } }, url); return blocked; };
    assert.equal(navigate('https://accounts.google.com.vn/signin'), false);
    assert.equal(navigate('https://accounts.google.co.uk/signin'), false);
    assert.equal(navigate('https://accounts.google.de/signin'), false);
    assert.equal(navigate('https://accounts.google.com.evil.com/signin'), true);
  } finally { f.native.dispose(); }
});

test('Google setup writes a support log with steps and outcome but never secrets, accounts or project IDs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'google-setup-log-'));
  const logFile = path.join(dir, 'logs', 'google-setup.log');
  const f = fixture({ logFile, url: 'https://console.cloud.google.com/auth/clients?project=' + fakeProject, scan: async () => ({
    status: 'completed', projectId: fakeProject, audience: 'external-production',
    actionAttempted: 'google-create-project:' + fakeProject, values: {
      GOOGLE_CLIENT_ID: fakeId, GOOGLE_CLIENT_SECRET: fakeSecret, ALLOWED_SIGN_IN: 'fixture@example.com',
    },
  }) });
  try {
    await f.call('start');
    await tick();
    const log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, / start platform=/);
    assert.match(log, / step completed progress=/);
    assert.match(log, / action google-create-project\n/);
    assert.match(log, / credentials-saved audience=external-production reused=false/);
    assert.match(log, / finish ready from=preparing/);
    for (const secret of [fakeSecret, fakeId, fakeProject, 'fixture@example.com']) assert.equal(log.includes(secret), false);
  } finally { f.native.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Google setup log failures never break the flow', async () => {
  const f = fixture({ logFile: '/dev/null/cannot/google-setup.log', url: 'https://console.cloud.google.com/auth/clients', scan: async () => ({ status: 'completed', projectId: fakeProject, audience: 'internal', values: { GOOGLE_CLIENT_ID: fakeId, GOOGLE_CLIENT_SECRET: fakeSecret } }) });
  try {
    await f.call('start');
    await tick();
    assert.equal(f.call('status').phase, 'ready');
  } finally { f.native.dispose(); }
});

test('Google setup hands a step it cannot do to the user, then carries on by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let next = { status: 'waiting-for-google-support-email' };
  const f = fixture({ url: 'https://console.cloud.google.com/auth/overview/create?project=' + fakeProject, scan: async () => next });
  const advance = async (ms) => { for (let done = 0; done < ms; done += 1_350) { t.mock.timers.tick(1_350); await tick(); } };
  try {
    await f.call('start');
    await advance(48_000);
    assert.deepEqual(f.call('status'), { phase: 'assist', progress: 8, reason: 'waiting-for-google-support-email' });
    assert.equal(f.windows[0].hidden, false);
    // No deadline while the user works on it.
    await advance(10 * 60_000);
    assert.equal(f.call('status').phase, 'assist');
    next = { status: 'completed', projectId: fakeProject, audience: 'internal', values: { GOOGLE_CLIENT_ID: fakeId, GOOGLE_CLIENT_SECRET: fakeSecret } };
    await advance(2_700);
    assert.equal(f.call('status').phase, 'ready');
  } finally { f.native.dispose(); }
});

test('Google setup still ends on an organization policy the user cannot click through', async () => {
  const f = fixture({ url: 'https://console.cloud.google.com/auth/overview', scan: async () => ({ status: 'google-account-policy-blocked' }) });
  try {
    await f.call('start');
    await tick();
    assert.equal(f.call('status').reason, 'unsupported:google-account-policy-blocked');
  } finally { f.native.dispose(); }
});

test('Google setup lays the console out at desktop size in a small window, not on sign-in pages', async () => {
  for (const [url, size, expected] of [
    ['https://console.cloud.google.com/projectcreate', [1280, 720], { width: 1440, scale: 1280 / 1440 }],
    ['https://console.cloud.google.com/projectcreate', [1440, 900], null],
    ['https://accounts.google.com/v3/signin/identifier', [800, 600], null],
  ]) {
    const f = fixture({ url, scan: async () => ({ status: 'waiting' }) });
    try {
      await f.call('start');
      const window = f.windows[0];
      let applied = null;
      window.getContentSize = () => size;
      window.webContents.enableDeviceEmulation = options => { applied = { width: options.viewSize.width, scale: options.scale }; };
      window.webContents.emit('did-navigate', {}, url);
      assert.deepEqual(applied, expected);
    } finally { f.native.dispose(); }
  }
});

test('Google setup replaces a client saved for a project that is gone', async () => {
  const f = fixture({
    url: 'https://console.cloud.google.com/auth/clients?project=' + fakeProject,
    saved: { clientId: fakeId, projectId: 'omega-monolith-496807-m5', audience: 'external-testing' },
    scan: async () => ({ status: 'completed', projectId: fakeProject, audience: 'internal', values: { GOOGLE_CLIENT_ID: fakeId, GOOGLE_CLIENT_SECRET: fakeSecret } }),
  });
  try {
    await f.call('start');
    await tick();
    assert.equal(f.savedCalls[0].method, 'save');
    assert.equal(f.savedCalls[0].input.replaceExisting, true);
  } finally { f.native.dispose(); }
});

test('the agent fallback runs on an Internal Browser tab, keeps the Google sign-in and leaves no secrets in status', async () => {
  const tab = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {
      getURL: () => 'https://console.cloud.google.com/auth/clients?project=' + fakeProject,
      executeJavaScript: async () => ({ status: 'completed', projectId: fakeProject, audience: 'internal',
        values: { GOOGLE_CLIENT_ID: fakeId, GOOGLE_CLIENT_SECRET: fakeSecret } }),
    }),
    shown: 0, closed: false,
    isDestroyed() { return this.closed; }, loadURL: () => Promise.resolve(),
    show() { this.shown += 1; }, hide() {}, focus() {}, destroy() { this.closed = true; },
  });
  const cleared = [];
  const saved = [];
  const native = createGoogleAccountSetup({
    BrowserWindow: class { constructor() { throw new Error('must not open a setup window'); } },
    ipcMain: { handle() {}, removeHandler() {} },
    electronSession: { fromPartition: () => ({ cookies: { get: async () => { cleared.push(1); return []; } }, clearStorageData: async () => {} }) },
    readClientIdentity: async () => null,
    saveClient: async input => saved.push(input),
    openBrowserPage: async () => tab,
  });
  try {
    await native.agent.start();
    await tick();
    assert.equal(saved.length, 1);
    assert.equal(tab.shown > 0, true);
    assert.deepEqual(cleared, []);
    assert.deepEqual(native.agent.status(), { phase: 'ready', progress: 100 });
    assert.equal(tab.closed, false, 'the user tab is not closed under them');
    await assert.rejects(native.agent.openConsent('https://example.com/o/oauth2/v2/auth'), /google_consent_unavailable/);
    await native.agent.openConsent('https://accounts.google.com/o/oauth2/v2/auth?client_id=test');
    assert.deepEqual(native.agent.cancel(), { phase: 'idle', progress: 0 });
  } finally { native.dispose(); }
});

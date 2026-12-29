'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createAppSurfaceController } = require('./app-surface-main');

test('file-preview accepts only trusted popup top frame and never delegates other app surfaces', async () => {
  const handlers = new Map();
  const main = { isDestroyed: () => false, webContents: { id: 1, mainFrame: { url: 'http://127.0.0.1:3100/' } } };
  const popup = { id: 2, mainFrame: { url: 'http://127.0.0.1:3100/?cortexWindow=chat-popup&provider=codex&slug=s&sessionId=id' } };
  const event = { sender: popup, senderFrame: popup.mainFrame };
  const originalFetch = global.fetch;
  let requests = 0;
  global.fetch = async () => { requests++; return new Response(JSON.stringify({ error: 'POLICY_BLOCK' }), { status: 403 }); };
  const controller = createAppSurfaceController({
    BrowserWindow: function UnexpectedWindow() { throw new Error('no window expected'); },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) },
    dialog: {}, getAppUrl: () => 'http://127.0.0.1:3100/', getMainWindow: () => main,
    isChatPopupSender: e => e.sender === popup, requireSubscription: async () => {},
  });
  const open = e => handlers.get('appstore-app:open-file-preview')(e, { path: '/home/u/report.docx' });
  try {
    await assert.rejects(open(event), /POLICY_BLOCK/);
    assert.equal(requests, 1, 'registered popup reaches the unchanged core document policy');
    await assert.rejects(open({ ...event, senderFrame: { url: popup.mainFrame.url } }), /can only/);
    await assert.rejects(open({ sender: { id: 3, mainFrame: popup.mainFrame }, senderFrame: popup.mainFrame }), /can only/);
    popup.mainFrame.url = 'https://evil.example/';
    await assert.rejects(open(event), /can only/);
    await assert.rejects(handlers.get('appstore-app:open-surface')(event, { appId: 'probe', surface: 'settings' }), /can only/);
    assert.equal(requests, 1, 'untrusted callers never resolve a path or start a backend');
  } finally { controller.dispose(); global.fetch = originalFetch; }
});

test('App Surface delegates only an own-property wallet-backed opener after entitlement and resolution', async () => {
  const handlers = new Map();
  const calls = [];
  const main = { isDestroyed: () => false, webContents: { id: 7 } };
  const originalFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({
    url: 'http://127.0.0.1:4830/', title: 'W3I Auction', permissions: [],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const controller = createAppSurfaceController({
    BrowserWindow: function UnexpectedWindow() { throw new Error('generic window must not be created'); },
    ipcMain: {
      handle: (name, handler) => handlers.set(name, handler),
      removeHandler: (name) => handlers.delete(name),
    },
    dialog: {},
    getAppUrl: () => 'http://127.0.0.1:3100',
    getMainWindow: () => main,
    requireSubscription: async () => { calls.push('entitlement'); },
    appendInstallLog: (...entry) => { calls.push(['log', ...entry]); },
    surfaceOpeners: {
      'w3i-auction': async (input) => { calls.push(input); return { open: true }; },
    },
  });
  try {
    const result = await handlers.get('appstore-app:open-surface')(
      { sender: main.webContents },
      { appId: 'w3i-auction', surface: 'window' },
    );
    assert.deepEqual(result, { open: true });
    assert.equal(calls[0], 'entitlement');
    assert.equal(calls[1].appId, 'w3i-auction');
    assert.equal(calls[1].resolved.url, 'http://127.0.0.1:4830/');
    assert.deepEqual(calls[2], ['log', 'w3i-auction', 'open', 'window succeeded']);

    await assert.rejects(
      handlers.get('appstore-app:open-surface')(
        { sender: main.webContents },
        { appId: 'constructor', surface: 'window' },
      ),
      /generic window must not be created/,
    );
    assert.deepEqual(calls.at(-1), [
      'log',
      'constructor',
      'open',
      'window failed: generic window must not be created',
    ]);
  } finally {
    controller.dispose();
    global.fetch = originalFetch;
  }
});

test('App Surface reloads a reused Settings window after an app runtime replacement', async () => {
  const handlers = new Map();
  const main = { isDestroyed: () => false, webContents: { id: 7 } };
  const originalFetch = global.fetch;
  let requests = 0;
  global.fetch = async () => {
    requests += 1;
    return new Response(JSON.stringify({
      url: 'http://127.0.0.1:4960/settings/index.html', title: 'Meetily Settings', permissions: [],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const created = [];
  function FakeWindow(options) {
    this.loaded = [];
    this.destroyed = false;
    this.listeners = {};
    this.webContents = { id: 100 + created.length, on: () => {}, setWindowOpenHandler: () => {} };
    this.setMenu = () => {};
    this.on = (event, handler) => { this.listeners[event] = handler; };
    this.once = (event, handler) => { this.listeners[event] = handler; };
    this.isDestroyed = () => this.destroyed;
    this.isMinimized = () => false;
    this.restore = () => {};
    this.show = () => {};
    this.focus = () => {};
    this.setTitle = (value) => { this.title = value; };
    this.loadURL = async (url) => { this.loaded.push(url); };
    this.destroy = () => { this.destroyed = true; };
    created.push(this);
  }
  const controller = createAppSurfaceController({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    dialog: {}, getAppUrl: () => 'http://127.0.0.1:3100', getMainWindow: () => main,
    requireSubscription: async () => {}, appendInstallLog: () => {},
  });
  const openSettings = () => handlers.get('appstore-app:open-surface')(
    { sender: main.webContents }, { appId: 'meetily', surface: 'settings' },
  );
  try {
    await openSettings();
    await openSettings();
    assert.equal(created.length, 1, 'reopening Settings keeps one window');
    assert.equal(requests, 2, 'reopening Settings resolves the current app runtime');
    assert.deepEqual(created[0].loaded, [
      'http://127.0.0.1:4960/settings/index.html',
      'http://127.0.0.1:4960/settings/index.html',
    ], 'same Settings URL reloads after a package replacement');
  } finally {
    controller.dispose();
    global.fetch = originalFetch;
  }
});

/**
 * The file-preview window's three cases.
 *
 * This is the only automated proof of the rule the whole feature rests on: a
 * second click on the document already shown must NOT reload, because a reload
 * tears down the live update stream the app is holding open. Nothing in the
 * route or manifest tests can observe that.
 */
test('App Surface file preview resolves first, retargets one window, and never reloads the shown document', async () => {
  const handlers = new Map();
  const main = { isDestroyed: () => false, webContents: { id: 7, mainFrame: { url: 'http://127.0.0.1:3100/' } } };
  const originalFetch = global.fetch;
  const requested = [];
  let answer = { appId: 'previewer', title: 'Preview', url: 'http://127.0.0.1:4830/doc/a', path: '/home/u/a.docx', permissions: [] };
  global.fetch = async (input, init) => {
    requested.push(JSON.parse(init.body));
    if (answer instanceof Error) {
      return new Response(JSON.stringify({ error: answer.message, code: 'file_preview_path_forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const created = [];
  function FakeWindow(options) {
    this.options = options;
    this.loaded = [];
    this.focused = 0;
    this.title = options.title;
    this.destroyed = false;
    this.listeners = {};
    this.webContents = {
      id: 100 + created.length,
      url: '',
      on: () => {},
      setWindowOpenHandler: () => {},
      getURL: () => this.webContents.url,
    };
    this.setMenu = () => {};
    this.on = (event, handler) => { this.listeners[event] = handler; };
    this.once = (event, handler) => { this.listeners[event] = handler; };
    this.isDestroyed = () => this.destroyed;
    this.destroy = () => { this.destroyed = true; };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.show = () => {};
    this.focus = () => { this.focused += 1; };
    this.setTitle = (value) => { this.title = value; };
    this.loadURL = async (url) => { this.loaded.push(url); this.webContents.url = url; };
    created.push(this);
  }

  const controller = createAppSurfaceController({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    dialog: {},
    getAppUrl: () => 'http://127.0.0.1:3100',
    getMainWindow: () => main,
    requireSubscription: async () => {},
    appendInstallLog: () => {},
  });
  const openPreview = (documentPath) => handlers.get('appstore-app:open-file-preview')(
    { sender: main.webContents, senderFrame: main.webContents.mainFrame }, { path: documentPath },
  );

  try {
    await openPreview('/home/u/a.docx');
    assert.equal(created.length, 1, 'the first document creates one window');
    assert.deepEqual(created[0].loaded, ['http://127.0.0.1:4830/doc/a']);
    assert.equal(created[0].title, 'a.docx — Preview', 'the title names the file and the app');
    assert.equal(created[0].options.webPreferences.sandbox, true);
    assert.equal(created[0].options.webPreferences.contextIsolation, true);
    assert.equal(created[0].options.webPreferences.webviewTag, false);
    // The page renders a third party's document; it must not rename its window.
    created[0].listeners['page-title-updated']({ preventDefault() { this.prevented = true; } });

    // Same document again: focus, no navigation. This is the live stream rule.
    await openPreview('/home/u/a.docx');
    assert.equal(created.length, 1, 'the same document must not open a second window');
    assert.deepEqual(created[0].loaded, ['http://127.0.0.1:4830/doc/a'], 'the shown document must never be reloaded');
    assert.equal(created[0].focused, 1, 'the existing window is focused instead');

    // A different document: one window, navigated — not a second window.
    answer = { ...answer, url: 'http://127.0.0.1:4830/doc/b', path: '/home/u/b.xlsx' };
    await openPreview('/home/u/b.xlsx');
    assert.equal(created.length, 1, 'a second document retargets the window rather than opening another');
    assert.deepEqual(created[0].loaded, ['http://127.0.0.1:4830/doc/a', 'http://127.0.0.1:4830/doc/b']);
    assert.equal(created[0].title, 'b.xlsx — Preview', 'the title follows the document');

    // A refused path creates nothing and leaves the open window untouched.
    answer = new Error('Preview files must be inside the home or temporary directory.');
    await assert.rejects(openPreview('/home/u/evil.docx'), /home or temporary directory/);
    assert.equal(created.length, 1, 'a refused path must not create a window');
    assert.equal(created[0].loaded.length, 2, 'a refused path must not disturb the open document');

    // Only the main renderer may ask.
    await assert.rejects(
      handlers.get('appstore-app:open-file-preview')({ sender: { id: 999 } }, { path: '/home/u/a.docx' }),
      /can only be opened from/,
    );
    assert.equal(requested.length, 4, 'a foreign sender is refused before core is asked to resolve anything');
  } finally {
    controller.dispose();
    global.fetch = originalFetch;
  }
});

test('App Surface reports its own window failures against the app, without the page URL', async () => {
  const handlers = new Map();
  const main = { isDestroyed: () => false, webContents: { id: 7 } };
  const originalFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({
    url: 'http://127.0.0.1:4970/?token=PRIVATE_CANARY', title: 'Probe', permissions: [], version: '1.2.3',
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const contentsListeners = {};
  function FakeWindow() {
    this.webContents = {
      id: 200, on: (event, handler) => { contentsListeners[event] = handler; },
      setWindowOpenHandler: () => {}, isDestroyed: () => false,
    };
    this.setMenu = () => {};
    this.on = () => {};
    this.once = () => {};
    this.isDestroyed = () => false;
    this.loadURL = async () => {};
    this.destroy = () => {};
  }
  const reports = [];
  const controller = createAppSurfaceController({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    dialog: {},
    getAppUrl: () => 'http://127.0.0.1:3100',
    getMainWindow: () => main,
    requireSubscription: async () => {},
    reportAppEvent: (metadata) => { reports.push(metadata); },
  });
  try {
    await handlers.get('appstore-app:open-surface')({ sender: main.webContents }, { appId: 'probe-app', surface: 'window' });
    contentsListeners['render-process-gone']({}, { reason: 'crashed', exitCode: 11 });
    contentsListeners['render-process-gone']({}, { reason: 'clean-exit', exitCode: 0 });
    contentsListeners['did-fail-load']({}, -3, 'aborted', 'http://127.0.0.1:4970/x', true);
    contentsListeners['did-fail-load']({}, -102, 'refused', 'http://127.0.0.1:4970/?q=PRIVATE_CANARY', true);
    contentsListeners.unresponsive();
    assert.deepEqual(reports, [
      { app_id: 'probe-app', app_version: '1.2.3', surface: 'app-window', operation: 'process_crash', reason: 'crashed' },
      { app_id: 'probe-app', app_version: '1.2.3', surface: 'app-window', operation: 'load', exit_code: -102 },
      { app_id: 'probe-app', app_version: '1.2.3', surface: 'app-window', operation: 'unresponsive' },
    ]);
    assert(!JSON.stringify(reports).includes('PRIVATE_CANARY'));
  } finally {
    controller.dispose();
    global.fetch = originalFetch;
  }
});

test('app windows send https links to the Internal Browser and open nothing else', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'app-surface-main.js'), 'utf8');
  const [appWindow, filePreview] = source.split('const resolveFilePreview');
  assert.match(appWindow, /\/\^https:\\\/\\\/\/i\.test\(url\)\) void openLink\(url\);\s*return \{ action: 'deny' \}/);
  assert.doesNotMatch(filePreview, /openLink|openExternal/);
});

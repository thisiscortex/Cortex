'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createInstalledAppController,
  parseSourceDeepLink,
  sourceDeepLink,
  sourceDeepLinkFromArgs,
  __testUtils: { confirmProjectCopyInstall },
} = require('./installed-app-main');
const { resolveProjectDocument, responseFor } = require('./installed-app-store');

function fixtureRecord(id) {
  const hash = 'a'.repeat(64);
  return {
    id,
    title: 'Lifecycle fixture',
    icon: { background: '#6d5dfc', glyph: 'LF' },
    snapshotHash: hash,
    sourceHash: hash,
    source: { provider: 'claude', slug: 'fixture', sessionId: 'session', path: path.join(os.tmpdir(), 'fixture.html'), origin: 'authored' },
    llmProvider: 'claude',
    externalOrigins: [],
    grant: { level: 1, hash, noPromptActions: [] },
    installedAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };
}

test('source-project deep links expose only one product-scoped installed app id', () => {
  const id = '12345678-1234-4123-8123-123456789abc';
  const link = sourceDeepLink(id, 'cortex');
  assert.equal(link, `cortex://source-app/${id}`);
  assert.equal(parseSourceDeepLink(link, 'cortex'), id);
  assert.equal(sourceDeepLinkFromArgs(['Cortex', '--flag', link], 'cortex'), link);
  assert.equal(parseSourceDeepLink(link, 'w3i'), null);
  assert.equal(parseSourceDeepLink(`${link}?slug=secret`, 'cortex'), null);
  assert.equal(parseSourceDeepLink(`cortex://user@source-app/${id}`, 'cortex'), null);
  assert.equal(parseSourceDeepLink('cortex://source-app/not-an-id', 'cortex'), null);
});

test('hosted project protocol serves only bounded project-relative snapshot files', async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-project-protocol-'));
  const root = path.join(fixture, 'installed-apps');
  const id = '52345678-1234-4123-8123-123456789abc';
  const record = fixtureRecord(id);
  const snapshot = path.join(root, 'snapshots', record.snapshotHash);
  try {
    fs.mkdirSync(path.join(snapshot, 'project', 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({ version: 1, apps: [record] }));
    fs.writeFileSync(path.join(snapshot, 'index.html'), '<script type="module" src="/project/app/main.js"></script>');
    fs.writeFileSync(path.join(snapshot, 'project', 'app', 'main.js'), 'window.projectGraph = true;');
    fs.writeFileSync(path.join(snapshot, 'project', 'details.html'), '<h1>Details</h1>');
    fs.writeFileSync(path.join(snapshot, 'manifest.json'), JSON.stringify({
      version: 2,
      projectFiles: [
        { path: 'app/main.js', mime: 'text/javascript' },
        { path: 'details.html', mime: 'text/html' },
      ],
    }));
    const served = responseFor(root, `cortex-installed-app://${id}/project/app/main.js`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(await served.text(), 'window.projectGraph = true;');
    const normalizedEntry = responseFor(root, `cortex-installed-app://${id}/project/../index.html`);
    assert.equal(normalizedEntry.status, 200, 'WHATWG URL normalization may land on the allowed root entry');
    assert.match(await normalizedEntry.text(), /\/project\/app\/main\.js/, 'normalization never becomes a filesystem traversal');
    for (const escaped of [
      `/project/%2e%2e%2findex.html`, `/project/%252e%252e/index.html`, `/project/app%5cmain.js`, `/project/app/missing.js`,
    ]) assert.equal(responseFor(root, `cortex-installed-app://${id}${escaped}`).status, 404, escaped);
    assert.equal(resolveProjectDocument(root, record, 'details.html'), '/project/details.html');
    assert.equal(resolveProjectDocument(root, record, './details.html'), '/project/details.html');
    assert.equal(resolveProjectDocument(root, record, '/project/details.html'), '/project/details.html');
    for (const rejected of ['app/main.js', '../details.html', '%2e%2e/details.html', 'missing.html', 'details.html?unsafe=1']) {
      assert.equal(resolveProjectDocument(root, record, rejected), null, rejected);
    }
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test('hosted windows reuse names, share app identity, focus main, and close independently', async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-multi-window-'));
  const root = path.join(fixture, 'installed-apps');
  const id = '62345678-1234-4123-8123-123456789abc';
  const record = fixtureRecord(id);
  const snapshot = path.join(root, 'snapshots', record.snapshotHash);
  const handlers = new Map();
  const windows = [];
  let focused = null;
  let workspace = null;
  let nextContentsId = 100;

  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.url = null;
      this.contents = Object.assign(new EventEmitter(), {
        id: nextContentsId++,
        setWindowOpenHandler: (handler) => { this.windowOpenHandler = handler; },
      });
      windows.push(this);
    }
    get webContents() { return this.contents; }
    setMenu() {}
    setTitle(value) { this.title = value; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    isFocused() { return focused === this; }
    show() {}
    focus() { focused = this; }
    restore() {}
    async loadURL(url) { this.url = url; this.emit('ready-to-show'); }
    close() {
      if (this.destroyed) return;
      this.emit('close');
      this.destroyed = true;
      if (focused === this) focused = null;
      this.emit('closed');
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      if (focused === this) focused = null;
      this.emit('closed');
    }
  }
  FakeWindow.fromWebContents = (contents) => windows.find((window) => window.contents === contents) || null;

  try {
    fs.mkdirSync(path.join(snapshot, 'project'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({ version: 1, apps: [record] }));
    fs.writeFileSync(path.join(snapshot, 'index.html'), '<h1>Main</h1>');
    const projectFiles = ['details.html', 'second.html', 'third.html', 'fourth.html', 'background.html'];
    for (const file of projectFiles) fs.writeFileSync(path.join(snapshot, 'project', file), `<h1>${file}</h1>`);
    fs.writeFileSync(path.join(snapshot, 'manifest.json'), JSON.stringify({
      version: 2,
      projectFiles: projectFiles.map((file) => ({ path: file, mime: 'text/html' })),
    }));

    const ipcMain = {
      handle: (channel, handler) => handlers.set(channel, handler),
      removeHandler: (channel) => handlers.delete(channel),
    };
    const isolated = {
      protocol: { async handle() {}, async unhandle() {} },
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
    };
    const controller = createInstalledAppController({
      app: { getName: () => 'Cortex Test', isPackaged: true, setAsDefaultProtocolClient: () => true },
      BrowserWindow: FakeWindow,
      dialog: {}, globalShortcut: {}, ipcMain, Menu: {},
      nativeImage: { createFromDataURL: () => ({}) },
      Notification: function Notification() {},
      protocol: { async handle() {}, async unhandle() {} },
      session: { fromPartition: () => isolated },
      shell: { openExternal: async () => {} }, Tray: function Tray() {},
      getAppUrl: () => 'http://127.0.0.1:32000', getMainWindow: () => workspace,
      productProfile: { id: 'cortex', appId: 'com.local.cortex', marketingName: 'Cortex' },
      storageDir: fixture, reconcileLaunchers: false, registerDeepLinks: false,
    });
    await controller.start();
    await controller.open(id);
    const main = windows[0];
    const eventFor = (window) => ({ sender: window.webContents });
    const invoke = (channel, window, input) => handlers.get(channel)(eventFor(window), input);

    const opened = await invoke('installed-app:window-open', main, {
      name: 'details', path: 'details.html', title: 'Details', width: 560, height: 480,
    });
    assert.deepEqual(opened, { open: true, reused: false, name: 'details' });
    assert.equal(windows.length, 2);
    const details = windows[1];
    assert.equal(details.url, `cortex-installed-app://${id}/project/details.html`);
    assert.equal(details.options.webPreferences.partition, main.options.webPreferences.partition);
    assert.equal((await invoke('installed-app:info', details)).windowName, 'details');

    const reused = await invoke('installed-app:window-open', main, { name: 'details', path: 'details.html' });
    assert.deepEqual(reused, { open: true, reused: true, name: 'details' });
    assert.equal(windows.length, 2, 'opening the same name must focus the existing child');
    assert.deepEqual((await invoke('installed-app:window-list', main)).windows.map(({ name }) => name), ['main', 'details']);
    assert.deepEqual(await invoke('installed-app:window-focus', details, { name: 'main' }), { focused: true });
    assert.equal(focused, main);

    await assert.rejects(
      invoke('installed-app:window-open', main, { name: 'main', path: 'details.html' }),
      (error) => error.code === 'INSTALLED_APP_WINDOW_INVALID',
    );
    await assert.rejects(
      invoke('installed-app:window-open', main, { name: 'escape', path: '../details.html' }),
      (error) => error.code === 'INSTALLED_APP_WINDOW_PATH_FORBIDDEN',
    );
    await invoke('installed-app:window-open', main, { name: 'second', path: 'second.html' });
    await invoke('installed-app:window-open', main, { name: 'third', path: 'third.html' });
    await assert.rejects(
      invoke('installed-app:window-open', main, { name: 'fourth', path: 'fourth.html' }),
      (error) => error.code === 'INSTALLED_APP_WINDOW_LIMIT',
    );

    assert.deepEqual(await invoke('installed-app:window-close', main, { name: 'details' }), { closed: true });
    assert.equal(details.destroyed, true);
    await invoke('installed-app:window-close', main, { name: 'second' });
    await invoke('installed-app:window-close', main, { name: 'third' });
    assert.deepEqual((await invoke('installed-app:window-list', main)).windows.map(({ name }) => name), ['main']);

    const started = await invoke('installed-app:background-start', main, { path: 'background.html' });
    assert.deepEqual(started, { running: true, reused: false, path: '/project/background.html' });
    const background = windows.at(-1);
    assert.equal(background.url, `cortex-installed-app://${id}/project/background.html`);
    assert.equal(background.options.show, false);
    assert.equal(background.options.skipTaskbar, true);
    assert.equal(background.options.webPreferences.backgroundThrottling, false);
    assert.match(background.options.webPreferences.preload, /installed-app-background-preload\.js$/);
    assert.equal(background.options.webPreferences.partition, main.options.webPreferences.partition);
    assert.equal((await invoke('installed-app:info', background)).windowName, 'background');
    assert.deepEqual(await invoke('installed-app:background-status', main), { running: true, path: '/project/background.html' });
    assert.deepEqual(await invoke('installed-app:background-start', main, { path: 'background.html' }), {
      running: true, reused: true, path: '/project/background.html',
    });
    assert.equal(windows.at(-1), background, 'starting the same background page must not create another window');
    await assert.rejects(
      invoke('installed-app:background-start', main, { path: '../background.html' }),
      (error) => error.code === 'INSTALLED_APP_BACKGROUND_PATH_FORBIDDEN',
    );
    await assert.rejects(
      invoke('installed-app:background-start', background, { path: 'background.html' }),
      (error) => error.code === 'INSTALLED_APP_FORBIDDEN',
    );

    main.close();
    await Promise.resolve();
    assert.equal(background.destroyed, true, 'the final visible close stops background even without a standalone-shell quit callback');

    // The session apps toolbar reads and ends the same runs, from the workspace only.
    await controller.open(id);
    const reopened = windows.at(-1);
    await invoke('installed-app:window-open', reopened, { name: 'details', path: 'details.html' });
    const child = windows.at(-1);
    await invoke('installed-app:background-start', reopened, { path: 'background.html' });
    const page = windows.at(-1);
    await assert.rejects(async () => invoke('installed-apps:run-states', reopened), (error) => error.code === 'INSTALLED_APP_UI_FORBIDDEN');
    await assert.rejects(async () => invoke('installed-apps:close-runs', reopened, id), (error) => error.code === 'INSTALLED_APP_UI_FORBIDDEN');
    workspace = new FakeWindow({});
    const [state] = (await invoke('installed-apps:run-states', workspace)).apps;
    assert.deepEqual([state.id, state.windows, state.background, state.dev.running], [id, 2, true, false]);
    await invoke('installed-apps:close-runs', workspace, id);
    assert.deepEqual([reopened.destroyed, child.destroyed, page.destroyed], [true, true, true]);
    const [ended] = (await invoke('installed-apps:run-states', workspace)).apps;
    assert.deepEqual([ended.windows, ended.background], [0, false]);
    assert.equal(controller.beginDevShutdown(), null, 'with no dev run, quitting has nothing to wait for');
    controller.dispose();
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('outside Project and Home install requires a native confirmation the renderer cannot forge', async () => {
  const inspection = {
    sourcePath: '/tmp/outside.html',
    location: { projectRoot: '/project', requiresProjectCopy: true },
  };
  let options;
  const cancelled = await confirmProjectCopyInstall({
    inspection,
    input: { path: '/tmp/outside.html', projectCopyConfirmed: true },
    dialog: { async showMessageBox(value) { options = value; return { response: 1 }; } },
    parent: null,
  });
  assert.deepEqual(cancelled, { cancelled: true, body: null });
  assert.equal(options.defaultId, 1, 'Enter must not approve relocation by default');
  assert.deepEqual(options.buttons, ['Save & Install', 'Cancel']);
  assert.equal(options.title, 'Save this app to your project?');
  assert.equal(options.message, 'Cortex needs to save this app in your current project before installing it.');
  assert.equal(options.detail, 'Click “Save & Install” to continue. Your original file will not be changed.');

  const confirmed = await confirmProjectCopyInstall({
    inspection,
    input: { path: '/tmp/outside.html', projectCopyConfirmed: false },
    dialog: { async showMessageBox() { return { response: 0 }; } },
    parent: null,
  });
  assert.deepEqual(confirmed, {
    cancelled: false,
    body: { path: '/tmp/outside.html', projectCopyConfirmed: true },
  });

  let prompted = false;
  const direct = await confirmProjectCopyInstall({
    inspection: { location: { requiresProjectCopy: false } },
    input: { path: '/project/app.html', projectCopyConfirmed: true },
    dialog: { async showMessageBox() { prompted = true; return { response: 0 }; } },
    parent: null,
  });
  assert.equal(prompted, false);
  assert.deepEqual(direct, { cancelled: false, body: { path: '/project/app.html' } });
});

test('closed during load never dereferences destroyed webContents', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-window-'));
  const appRoot = path.join(root, 'installed-apps');
  fs.mkdirSync(appRoot, { recursive: true });
  const id = '12345678-1234-4123-8123-123456789abc';
  fs.writeFileSync(path.join(appRoot, 'index.json'), JSON.stringify({ version: 1, apps: [fixtureRecord(id)] }));

  let created;
  let partitionProtocolReady = false;
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      this.contents = Object.assign(new EventEmitter(), {
        id: 73,
        setWindowOpenHandler() {},
      });
      created = this;
    }
    get webContents() {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      return this.contents;
    }
    setMenu() {}
    setAppDetails(value) { this.appDetails = value; }
    setTitle() {}
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    async loadURL() {
      assert.equal(partitionProtocolReady, true, 'partition protocol must be registered before navigation');
      this.destroyed = true;
      this.emit('closed');
      throw new Error('fixture load failed');
    }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  FakeWindow.fromWebContents = () => created;

  const controller = createInstalledAppController({
    app: { getName: () => 'Cortex Test', isPackaged: true, setAsDefaultProtocolClient: () => true },
    BrowserWindow: FakeWindow,
    dialog: {},
    globalShortcut: {},
    ipcMain: {},
    Menu: {},
    nativeImage: { createFromDataURL: () => ({}) },
    Notification: function Notification() {},
    protocol: {},
    session: { fromPartition: () => ({
      protocol: { async handle() { partitionProtocolReady = true; }, unhandle() {} },
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
    }) },
    shell: { openExternal: async () => {} },
    Tray: function Tray() {},
    getAppUrl: () => 'http://127.0.0.1:32000',
    getMainWindow: () => null,
    productProfile: { id: 'cortex', appId: 'com.local.cortex', marketingName: 'Cortex' },
    storageDir: root,
  });

  await assert.rejects(controller.open(id), /fixture load failed/);
  if (process.platform === 'win32') {
    assert.equal(created.appDetails.appId, `com.local.cortex.installed-app.${id}`);
    assert.equal(created.appDetails.relaunchCommand, `"${process.execPath}" --installed-app-shell=${id}`);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('Windows uninstall clears only the matching owner native profile', { skip: process.platform !== 'win32' }, async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-uninstall-'));
  const appData = path.join(fixture, 'app-data');
  const storageDir = path.join(appData, 'Cortex Development');
  const root = path.join(storageDir, 'installed-apps');
  const id = '12345678-1234-4123-8123-123456789abc';
  const nativeData = path.join(appData, 'Cortex Development Installed Apps', id);
  const otherData = path.join(appData, 'Cortex Installed Apps', id);
  const before = { appData: process.env.APPDATA, token: process.env.ELECTRON_INSTALLED_APPS_TOKEN, dev: process.env.CORTEX_ELECTRON_DEV_INSTANCE, fetch: globalThis.fetch };
  let deleted = false;
  try {
    for (const directory of [root, nativeData, otherData]) fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({ version: 1, apps: [fixtureRecord(id)] }));
    fs.writeFileSync(path.join(nativeData, 'local-state'), 'fixture');
    fs.writeFileSync(path.join(otherData, 'keep'), 'other owner');
    process.env.APPDATA = appData;
    process.env.ELECTRON_INSTALLED_APPS_TOKEN = 'a'.repeat(64);
    process.env.CORTEX_ELECTRON_DEV_INSTANCE = '1';
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), `http://127.0.0.1:32000/api/installed-apps/${id}`);
      assert.equal(options.method, 'DELETE');
      deleted = true;
      return new Response('{}');
    };
    const controller = createInstalledAppController({
      app: { getName: () => 'Cortex Development', isPackaged: false, getPath: () => appData },
      BrowserWindow: {}, dialog: {}, globalShortcut: {}, ipcMain: {}, Menu: {}, nativeImage: {}, Notification: {}, protocol: {},
      session: { fromPartition: () => ({ clearStorageData: async () => {}, flushStorageData() {} }) },
      shell: {}, Tray: {}, getAppUrl: () => 'http://127.0.0.1:32000', getMainWindow: () => null,
      productProfile: { id: 'cortex', appId: 'com.local.cortex', marketingName: 'Cortex' }, storageDir,
    });
    assert.equal(await controller.uninstall(id), true);
    assert(deleted);
    assert(!fs.existsSync(nativeData));
    assert(fs.existsSync(path.join(otherData, 'keep')));
    deleted = false;
    fs.symlinkSync(otherData, nativeData, 'junction');
    await assert.rejects(controller.uninstall(id), /storage is busy or unavailable/);
    assert.equal(deleted, false, 'unsafe storage must not remove the installed record');
    assert(fs.existsSync(path.join(otherData, 'keep')), 'a junction must not erase another owner');
  } finally {
    for (const [name, value] of [['APPDATA', before.appData], ['ELECTRON_INSTALLED_APPS_TOKEN', before.token], ['CORTEX_ELECTRON_DEV_INSTANCE', before.dev]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    globalThis.fetch = before.fetch;
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('only a user close of the final installed-app window requests shell quit', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-user-close-'));
  const appRoot = path.join(root, 'installed-apps');
  fs.mkdirSync(appRoot, { recursive: true });
  const id = '22345678-1234-4123-8123-123456789abc';
  fs.writeFileSync(path.join(appRoot, 'index.json'), JSON.stringify({ version: 1, apps: [fixtureRecord(id)] }));

  let created;
  let quitRequests = 0;
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      this.contents = Object.assign(new EventEmitter(), { id: Math.floor(Math.random() * 10000) + 100, setWindowOpenHandler() {} });
      created = this;
    }
    get webContents() { return this.contents; }
    setMenu() {}
    setTitle() {}
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    show() {}
    focus() {}
    async loadURL() {}
    close() {
      this.emit('close');
      this.destroyed = true;
      this.emit('closed');
    }
    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }
  }
  FakeWindow.fromWebContents = (contents) => created?.contents === contents ? created : null;

  const controller = createInstalledAppController({
    app: { getName: () => 'Cortex Test', isPackaged: true, setAsDefaultProtocolClient: () => true },
    BrowserWindow: FakeWindow,
    dialog: {},
    globalShortcut: {},
    ipcMain: {},
    Menu: {},
    nativeImage: { createFromDataURL: () => ({}) },
    Notification: function Notification() {},
    protocol: {},
    session: { fromPartition: () => ({
      protocol: { async handle() {}, unhandle() {} },
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
    }) },
    shell: { openExternal: async () => {} },
    Tray: function Tray() {},
    getAppUrl: () => 'http://127.0.0.1:32000',
    getMainWindow: () => null,
    productProfile: { id: 'cortex', appId: 'com.local.cortex', marketingName: 'Cortex' },
    storageDir: root,
    onUserClosedLastWindow: () => { quitRequests += 1; },
  });

  await controller.open(id);
  created.destroy();
  await Promise.resolve();
  assert.equal(quitRequests, 0, 'programmatic destroy must not quit a shell that is reopening or disposing');

  await controller.open(id);
  created.close();
  await Promise.resolve();
  assert.equal(quitRequests, 1, 'the final user-closed window requests one shell quit');
  created.emit('closed');
  await Promise.resolve();
  assert.equal(quitRequests, 1, 'duplicate closed events remain idempotent after bindings are gone');

  fs.rmSync(root, { recursive: true, force: true });
});

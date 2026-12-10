'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const {
  createHtmlPreviewController,
  __testUtils: { detectArchmapPath, resolveHtmlPreviewPath },
} = require('./html-preview-main');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-html-preview-'));
  const htmlPath = path.join(root, 'map.html');
  fs.writeFileSync(path.join(root, 'preview.js'), 'window.previewAsset = true;');
  fs.writeFileSync(htmlPath, '<!doctype html><title>Hostile title</title><script src="preview.js"></script><script src="../outside.js"></script>');
  return { root, htmlPath };
}

function fakeElectron() {
  const handlers = new Map();
  const externalUrls = [];
  const instances = [];
  const protocolHandlers = new Map();

  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.id = instances.length + 10;
      this.reloadCount = 0;
      this.visualZoomLimits = null;
      this.zoomMode = null;
      this.zoomFactor = 1;
      this.executedScripts = [];
      this.executeResult = 1.5;
      this.devToolsOptions = [];
      this.windowOpenHandler = null;
    }

    setWindowOpenHandler(handler) {
      this.windowOpenHandler = handler;
    }

    reload() {
      this.reloadCount += 1;
    }

    setVisualZoomLevelLimits(minimum, maximum) {
      this.visualZoomLimits = [minimum, maximum];
      return Promise.resolve();
    }

    setZoomMode(mode) { this.zoomMode = mode; }

    getZoomFactor() { return this.zoomFactor; }
    setZoomFactor(value) { this.zoomFactor = value; }
    executeJavaScript(source) {
      this.executedScripts.push(source);
      return Promise.resolve(this.executeResult);
    }

    openDevTools(options) {
      this.devToolsOptions.push(options);
    }
  }

  class FakeBrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new FakeWebContents();
      this.destroyed = false;
      this.minimized = false;
      this.visible = false;
      this.focused = false;
      this.title = options.title;
      this.loadedUrl = null;
      instances.push(this);
    }

    setMenu() {}
    setTitle(title) { this.title = title; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    restore() { this.minimized = false; }
    show() { this.visible = true; }
    focus() { this.focused = true; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    close() { this.destroy(); }
    async loadURL(url) { this.loadedUrl = url; }
  }

  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
  const shell = {
    async openExternal(url) { externalUrls.push(url); },
  };
  const protocol = {
    async handle(scheme, handler) { protocolHandlers.set(scheme, handler); },
    async unhandle(scheme) { protocolHandlers.delete(scheme); },
  };
  const isolatedSession = {
    protocol,
    setPermissionRequestHandler(handler) { this.permissionRequestHandler = handler; },
    setPermissionCheckHandler(handler) { this.permissionCheckHandler = handler; },
  };
  const electronSession = { fromPartition: () => isolatedSession };
  const mainWindow = {
    isDestroyed: () => false,
    webContents: { id: 1 },
  };

  return { FakeBrowserWindow, electronSession, isolatedSession, ipcMain, shell, mainWindow, handlers, externalUrls, instances, protocolHandlers };
}

test('path validation accepts canonical HTML files at any absolute location', () => {
  const { root, htmlPath } = fixture();
  const htmlDirectory = path.join(root, 'folder.html');
  fs.mkdirSync(htmlDirectory);
  try {
    assert.equal(
      resolveHtmlPreviewPath(path.join(root, 'nested', '..', 'map.html')),
      fs.realpathSync(htmlPath),
    );
    assert.throws(
      () => resolveHtmlPreviewPath(path.join(root, 'map.json')),
      { code: 'HTML_PREVIEW_EXTENSION_FORBIDDEN' },
    );
    assert.throws(
      () => resolveHtmlPreviewPath(path.join(root, 'missing.html')),
      { code: 'HTML_PREVIEW_NOT_FOUND' },
    );
    assert.throws(
      () => resolveHtmlPreviewPath(htmlDirectory),
      { code: 'HTML_PREVIEW_TARGET_FORBIDDEN' },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('path validation rejects symlink HTML even when its target is readable', (t) => {
  const allowed = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-html-preview-allowed-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-html-preview-outside-'));
  const target = path.join(outside, 'outside.html');
  const link = path.join(allowed, 'inside.html');
  fs.writeFileSync(target, '<!doctype html>');
  try {
    fs.symlinkSync(target, link);
  } catch (error) {
    fs.rmSync(allowed, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    t.skip(`symlink unavailable: ${error.message}`);
    return;
  }
  try {
    assert.throws(
      () => resolveHtmlPreviewPath(link),
      { code: 'HTML_PREVIEW_TARGET_FORBIDDEN' },
    );
  } finally {
    fs.rmSync(allowed, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('archmap detection returns only the canonical project .archmap/map.html', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-archmap-detect-'));
  const mapDirectory = path.join(root, '.archmap');
  const mapPath = path.join(mapDirectory, 'map.html');
  try {
    assert.equal(detectArchmapPath(root), null);
    fs.mkdirSync(mapDirectory);
    fs.writeFileSync(mapPath, '<!doctype html>');
    assert.equal(detectArchmapPath(root), fs.realpathSync(mapPath));
    assert.equal(detectArchmapPath(''), null);
    assert.equal(detectArchmapPath(path.join(root, 'missing')), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('controller opens an isolated file window and reuses it on the second request', async () => {
  const { root, htmlPath } = fixture();
  const electron = fakeElectron();
  const controller = createHtmlPreviewController({
    BrowserWindow: electron.FakeBrowserWindow,
    electronSession: electron.electronSession,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getMainWindow: () => electron.mainWindow,
  });
  try {
    await controller.start();
    const invoke = electron.handlers.get('html-preview:open');
    const debug = electron.handlers.get('html-preview:debug');
    const detect = electron.handlers.get('html-preview:detect-archmap');
    assert.equal(typeof invoke, 'function');
    assert.equal(typeof debug, 'function');
    assert.equal(typeof detect, 'function');
    await assert.rejects(
      () => invoke({ sender: { id: 99 } }, { path: htmlPath }),
      { code: 'HTML_PREVIEW_UI_FORBIDDEN' },
    );
    await assert.rejects(
      () => detect({ sender: { id: 99 } }, { cwd: root }),
      { code: 'HTML_PREVIEW_UI_FORBIDDEN' },
    );
    await assert.rejects(
      () => debug({ sender: { id: 99 } }, { path: htmlPath }),
      { code: 'HTML_PREVIEW_UI_FORBIDDEN' },
    );
    assert.deepEqual(await detect({ sender: { id: 1 } }, { cwd: root }), { available: false });
    const archmapDirectory = path.join(root, '.archmap');
    fs.mkdirSync(archmapDirectory);
    const archmapPath = path.join(archmapDirectory, 'map.html');
    fs.writeFileSync(archmapPath, '<!doctype html>');
    assert.deepEqual(await detect({ sender: { id: 1 } }, { cwd: root }), {
      available: true,
      path: fs.realpathSync(archmapPath),
    });

    const canonicalPath = fs.realpathSync(htmlPath);
    const opened = await invoke({ sender: { id: 1 } }, { path: htmlPath });
    assert.deepEqual(opened, { open: true, path: canonicalPath, reused: false });
    assert.equal(electron.instances.length, 1);

    const window = electron.instances[0];
    assert.match(window.loadedUrl, /^cortex-html-preview:\/\/[0-9a-f-]+\/index\.html$/);
    assert.equal(window.options.webPreferences.preload, undefined);
    assert.equal(window.options.webPreferences.contextIsolation, true);
    assert.equal(window.options.webPreferences.nodeIntegration, false);
    assert.equal(window.options.webPreferences.sandbox, true);
    assert.equal(window.options.webPreferences.webviewTag, false);
    assert.equal(window.webContents.zoomMode, 'manual');
    assert.deepEqual(window.webContents.visualZoomLimits, [0.5, 3]);
    window.webContents.zoomFactor = 0.5;
    window.webContents.emit('did-finish-load');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(window.webContents.zoomFactor, 1, 'responsive layout viewport must remain at native 100%');
    assert.equal(window.webContents.executedScripts.length, 1, 'full preview needs one initial fit measurement');
    assert.match(window.webContents.executedScripts[0], /const factor=Math\.max\(\.5,Math\.min\(3/);
    assert.match(window.webContents.executedScripts[0], /body\.style\.transform='scale\('\+factor\+'\)'/);
    assert.doesNotMatch(window.webContents.executedScripts[0], /addEventListener\('wheel'|style\.zoom/);
    assert.equal(window.options.webPreferences.partition, 'cortex-html-preview-partition');
    assert.equal(electron.isolatedSession.permissionCheckHandler(), false);
    let permissionAllowed = true;
    electron.isolatedSession.permissionRequestHandler(null, 'notifications', (allowed) => { permissionAllowed = allowed; });
    assert.equal(permissionAllowed, false);
    const protocolHandler = electron.protocolHandlers.get('cortex-html-preview');
    assert.equal(typeof protocolHandler, 'function');
    const response = await protocolHandler({ url: window.loadedUrl });
    assert.equal(response.status, 200);
    const previewHtml = await response.text();
    assert.match(previewHtml, /Hostile title/);
    const assetName = /\.\/assets\/([a-f0-9]{64}\.js)/.exec(previewHtml)?.[1];
    assert(assetName, 'same-folder assets are captured into the isolated preview snapshot');
    const assetResponse = await protocolHandler({ url: `cortex-html-preview://${new URL(window.loadedUrl).hostname}/assets/${assetName}` });
    assert.equal(assetResponse.status, 200);
    assert.match(await assetResponse.text(), /previewAsset/);
    const outsideResponse = await protocolHandler({ url: `cortex-html-preview://${new URL(window.loadedUrl).hostname}/outside.js` });
    assert.equal(outsideResponse.status, 404, 'relative traversal never becomes a local filesystem read');
    assert.match(response.headers.get('content-security-policy'), /object-src 'none'/);

    const reused = await invoke({ sender: { id: 1 } }, { path: htmlPath });
    assert.deepEqual(reused, { open: true, path: canonicalPath, reused: true });
    assert.equal(electron.instances.length, 1);
    assert.equal(window.webContents.reloadCount, 1);
    assert.equal(window.visible, true);
    assert.equal(window.focused, true);

    const debugged = await debug({ sender: { id: 1 } }, { path: htmlPath });
    assert.deepEqual(debugged, { open: true, path: canonicalPath, reused: true, debug: true });
    assert.equal(window.webContents.reloadCount, 2);
    assert.deepEqual(window.webContents.devToolsOptions, [{ mode: 'detach', activate: true }]);
  } finally {
    controller.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('preview navigation stays on the loaded file and sends only HTTP links outside', async () => {
  const { root, htmlPath } = fixture();
  const electron = fakeElectron();
  const controller = createHtmlPreviewController({
    BrowserWindow: electron.FakeBrowserWindow,
    electronSession: electron.electronSession,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getMainWindow: () => electron.mainWindow,
    isChatPopupSender: event => event.sender.id === 42,
  });
  try {
    await controller.start();
    await electron.handlers.get('html-preview:open')({ sender: { id: 42 } }, { path: htmlPath });
    const window = electron.instances[0];
    const currentUrl = window.loadedUrl;

    const allowed = { prevented: false, preventDefault() { this.prevented = true; } };
    window.webContents.emit('will-navigate', allowed, currentUrl);
    assert.equal(allowed.prevented, false);

    const external = { prevented: false, preventDefault() { this.prevented = true; } };
    window.webContents.emit('will-navigate', external, 'https://example.com/report');
    assert.equal(external.prevented, true);

    const local = { prevented: false, preventDefault() { this.prevented = true; } };
    window.webContents.emit('will-navigate', local, 'file:///etc/hosts');
    assert.equal(local.prevented, true);

    assert.deepEqual(window.webContents.windowOpenHandler({ url: 'https://example.com/new' }), { action: 'deny' });
    assert.deepEqual(window.webContents.windowOpenHandler({ url: currentUrl }), { action: 'deny' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(electron.externalUrls, ['https://example.com/report', 'https://example.com/new']);
  } finally {
    controller.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('preview status reports an open window and close shuts it, main window only', async () => {
  const { root, htmlPath } = fixture();
  const electron = fakeElectron();
  const controller = createHtmlPreviewController({
    BrowserWindow: electron.FakeBrowserWindow,
    electronSession: electron.electronSession,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getMainWindow: () => electron.mainWindow,
  });
  try {
    await controller.start();
    const status = electron.handlers.get('html-preview:status');
    const close = electron.handlers.get('html-preview:close');
    const main = { sender: { id: 1 } };
    await assert.rejects(() => status({ sender: { id: 99 } }, { path: htmlPath }), { code: 'HTML_PREVIEW_UI_FORBIDDEN' });
    await assert.rejects(() => close({ sender: { id: 99 } }, { path: htmlPath }), { code: 'HTML_PREVIEW_UI_FORBIDDEN' });
    assert.deepEqual(await status(main, { path: htmlPath }), { open: false });
    assert.deepEqual(await status(main, { path: 'relative.html' }), { open: false });
    await electron.handlers.get('html-preview:open')(main, { path: htmlPath });
    assert.deepEqual(await status(main, { path: htmlPath }), { open: true });
    assert.deepEqual(await close(main, { path: htmlPath }), { open: false, closed: true });
    assert.equal(electron.instances[0].isDestroyed(), true);
    assert.deepEqual(await status(main, { path: htmlPath }), { open: false });
    assert.deepEqual(await close(main, { path: htmlPath }), { open: false, closed: false });
  } finally {
    controller.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---- window.miniAppCli bridge for pages that use it -------------------------

function cliFixture(html) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-html-preview-cli-'));
  const htmlPath = path.join(root, 'app.html');
  fs.writeFileSync(htmlPath, html);
  return { root, htmlPath };
}

function fakeSdk(calls) {
  return {
    listCliProviders: () => [{ id: 'codex', ephemeral: true, sandboxes: ['read-only'] }],
    createCliAgent: (options) => {
      calls.created.push(options);
      return {
        status: async () => ({ provider: options.provider, available: true }),
        cancel: () => { calls.cancelled += 1; return true; },
        run: async (params, { onEvent }) => { calls.runs.push(params); onEvent({ type: 'delta' }); return { text: 'PONG' }; },
      };
    },
  };
}

function cliController(electron, scratchRoot, calls) {
  return createHtmlPreviewController({
    BrowserWindow: electron.FakeBrowserWindow,
    electronSession: electron.electronSession,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getMainWindow: () => electron.mainWindow,
    cliScratchRoot: scratchRoot,
    cliSdkEntry: path.join(scratchRoot, 'unused.mjs'),
    cliLoadSdk: async () => fakeSdk(calls),
  });
}

test('a page that uses window.miniAppCli gets only the narrow CLI preload, others stay bare', async () => {
  const cli = cliFixture('<script>const c = window.miniAppCli;</script>');
  const plain = cliFixture('<p>hello</p>');
  const electron = fakeElectron();
  const calls = { created: [], runs: [], cancelled: 0 };
  const controller = cliController(electron, path.join(cli.root, 'scratch'), calls);
  try {
    await controller.start();
    const open = electron.handlers.get('html-preview:open');
    await open({ sender: { id: 1 } }, { path: plain.htmlPath });
    await open({ sender: { id: 1 } }, { path: cli.htmlPath });
    const [bare, bridged] = electron.instances;
    assert.equal(bare.options.webPreferences.preload, undefined);
    assert.match(bridged.options.webPreferences.preload, /html-preview-cli-preload\.js$/);
    assert.equal(bridged.options.webPreferences.sandbox, true);
    assert.equal(bridged.options.webPreferences.nodeIntegration, false);
    assert.equal(bridged.options.webPreferences.contextIsolation, true);
  } finally {
    controller.dispose();
    fs.rmSync(cli.root, { recursive: true, force: true });
    fs.rmSync(plain.root, { recursive: true, force: true });
  }
});

test('CLI requests run read-only in a scratch folder and only from the preview top frame', async () => {
  const { root, htmlPath } = cliFixture('<script>connectCli()</script>');
  const electron = fakeElectron();
  const calls = { created: [], runs: [], cancelled: 0 };
  const scratch = path.join(root, 'scratch');
  const controller = cliController(electron, scratch, calls);
  try {
    await controller.start();
    await electron.handlers.get('html-preview:open')({ sender: { id: 1 } }, { path: htmlPath });
    const window = electron.instances[0];
    const url = window.loadedUrl;
    const sent = [];
    const sender = { id: window.webContents.id, mainFrame: { url }, isDestroyed: () => false, send: (...args) => sent.push(args) };
    const frame = sender.mainFrame;
    const request = electron.handlers.get('html-preview-cli:request');

    const reply = await request({ sender, senderFrame: frame }, { method: 'run', params: { prompt: 'alive ?' } });
    assert.deepEqual(reply, { ok: true, result: { text: 'PONG' } });
    assert.deepEqual(calls.runs, [{ prompt: 'alive ?' }]);
    assert.equal(calls.created[0].sandbox, 'read-only');
    assert.equal(calls.created[0].persistSession, false);
    assert.equal(path.dirname(calls.created[0].cwd), scratch);
    assert.deepEqual(sent, [['html-preview-cli:event', { type: 'delta' }]]);

    // Another window, a subframe, a foreign URL: all forbidden.
    const other = await request({ sender: { id: 999, mainFrame: frame }, senderFrame: frame }, { method: 'status', params: {} });
    assert.equal(other.error.code, 'forbidden');
    const sub = await request({ sender, senderFrame: { url } }, { method: 'status', params: {} });
    assert.equal(sub.error.code, 'forbidden');
    const foreign = { url: 'cortex-html-preview://00000000-0000-0000-0000-000000000000/index.html' };
    const wrong = await request({ sender: { ...sender, mainFrame: foreign }, senderFrame: foreign }, { method: 'status', params: {} });
    assert.equal(wrong.error.code, 'forbidden');

    const scratchFolder = calls.created[0].cwd;
    assert.equal(fs.existsSync(scratchFolder), true);
    window.close();
    assert.equal(fs.existsSync(scratchFolder), false, 'scratch folder is removed with the window');
    assert.equal(calls.cancelled, 1);
  } finally {
    controller.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a window without the CLI in its page is refused, and reuse swaps windows when CLI use changes', async () => {
  const { root, htmlPath } = cliFixture('<p>no cli</p>');
  const electron = fakeElectron();
  const calls = { created: [], runs: [], cancelled: 0 };
  const controller = cliController(electron, path.join(root, 'scratch'), calls);
  try {
    await controller.start();
    const open = electron.handlers.get('html-preview:open');
    await open({ sender: { id: 1 } }, { path: htmlPath });
    const first = electron.instances[0];
    const frame = { url: first.loadedUrl };
    const sender = { id: first.webContents.id, mainFrame: frame };
    const refused = await electron.handlers.get('html-preview-cli:request')({ sender, senderFrame: frame }, { method: 'status', params: {} });
    assert.equal(refused.error.code, 'forbidden');

    fs.writeFileSync(htmlPath, '<script>window.miniAppCli</script>');
    const reopened = await open({ sender: { id: 1 } }, { path: htmlPath });
    assert.equal(reopened.reused, false);
    assert.equal(first.destroyed, true);
    assert.match(electron.instances[1].options.webPreferences.preload, /html-preview-cli-preload\.js$/);
  } finally {
    controller.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the provider control lists installed CLIs, persists the choice and steers later runs', async () => {
  const { root, htmlPath } = cliFixture('<script>window.miniAppCli</script>');
  const settingsFile = path.join(root, 'settings', 'html-preview-cli.json');
  const electron = fakeElectron();
  const created = [];
  const sdk = {
    listCliProviders: () => [
      { id: 'codex', label: 'Codex CLI', ephemeral: true },
      { id: 'claude', label: 'Claude CLI', ephemeral: true },
      { id: 'grok', label: 'Grok CLI', ephemeral: false },
    ],
    createCliAgent: (options) => {
      if (options.provider === 'grok') throw Object.assign(new Error('missing'), { code: 'cli_unavailable' });
      created.push(options.provider);
      return {
        status: async () => ({ provider: options.provider }),
        cancel: () => true,
        run: async () => ({ provider: options.provider }),
      };
    },
  };
  const make = () => createHtmlPreviewController({
    BrowserWindow: electron.FakeBrowserWindow,
    electronSession: electron.electronSession,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getMainWindow: () => electron.mainWindow,
    cliScratchRoot: path.join(root, 'scratch'),
    cliLoadSdk: async () => sdk,
    cliSettingsFile: settingsFile,
  });
  let controller = make();
  try {
    await controller.start();
    await electron.handlers.get('html-preview:open')({ sender: { id: 1 } }, { path: htmlPath });
    const window = electron.instances[0];
    const frame = { url: window.loadedUrl };
    const event = { sender: { id: window.webContents.id, mainFrame: frame, isDestroyed: () => false, send() {} }, senderFrame: frame };
    const call = (channel, input) => electron.handlers.get(channel)(event, input);

    const first = await call('html-preview-cli:providers');
    assert.deepEqual(first, {
      selected: null,
      providers: [
        { id: 'codex', label: 'Codex CLI', available: true },
        { id: 'claude', label: 'Claude CLI', available: true },
        { id: 'grok', label: 'Grok CLI', available: false },
      ],
    });
    assert.equal((await call('html-preview-cli:request', { method: 'status', params: {} })).result.provider, 'codex', 'automatic = first installed');

    await call('html-preview-cli:select', { provider: 'claude' });
    assert.equal((await call('html-preview-cli:request', { method: 'status', params: {} })).result.provider, 'claude');
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), { provider: 'claude' });
    await assert.rejects(() => call('html-preview-cli:select', { provider: 'rm -rf' }), { code: 'invalid_request' });

    // Only the preview's own top frame may use either channel.
    const stranger = { sender: { id: 999, mainFrame: frame }, senderFrame: frame };
    await assert.rejects(() => electron.handlers.get('html-preview-cli:select')(stranger, { provider: 'codex' }), { code: 'forbidden' });
    await assert.rejects(() => electron.handlers.get('html-preview-cli:providers')(stranger), { code: 'forbidden' });

    // The choice survives a restart.
    controller.dispose();
    controller = make();
    await controller.start();
    await electron.handlers.get('html-preview:open')({ sender: { id: 1 } }, { path: htmlPath });
    const reopened = electron.instances.at(-1);
    const frame2 = { url: reopened.loadedUrl };
    const event2 = { sender: { id: reopened.webContents.id, mainFrame: frame2, isDestroyed: () => false, send() {} }, senderFrame: frame2 };
    assert.equal((await electron.handlers.get('html-preview-cli:providers')(event2)).selected, 'claude');
  } finally {
    controller.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

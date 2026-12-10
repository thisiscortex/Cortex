'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');

const { createOpenbotController } = require('./openbot-main');

const APP_URL = 'http://localhost:3100/';

/**
 * Just enough Electron to exercise the ask boundary.
 *
 * The window itself is covered by the shape it shares with the Accountant and
 * Crucix controllers; what is new here, and what a mistake in would be quiet, is
 * who may ask the workspace to open a chat and what they may put in it.
 */
function fakeElectron() {
  const handlers = new Map();
  const created = [];

  class FakeWebContents extends EventEmitter {
    constructor(id) {
      super();
      this.id = id;
      this.sent = [];
    }
    send(channel, payload) { this.sent.push({ channel, payload }); }
    setWindowOpenHandler() {}
  }

  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new FakeWebContents(created.length + 10);
      this.destroyed = false;
      this.shown = false;
      this.focused = false;
      created.push(this);
    }
    setMenu() {}
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    restore() {}
    show() { this.shown = true; }
    focus() { this.focused = true; }
    once(event, listener) { if (event === 'ready-to-show') listener(); return this; }
    async loadURL(url) { this.loadedUrl = url; }
    destroy() { this.destroyed = true; }
  }

  return {
    BrowserWindow: FakeWindow,
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler),
      removeHandler: (channel) => handlers.delete(channel),
    },
    shell: { openExternal() {} },
    handlers,
    created,
  };
}

/**
 * Answer `surfaceUrl`'s two probes without touching the network.
 *
 * It really does fetch: the Cortex config, then the OpenBot app's /health.
 * Left alone the test reached whatever happened to be listening on the port
 * the fake `getAppUrl` names — so once the full OpenBot was switched on for
 * real, this asserted against that developer's machine and failed. Both
 * answers are supplied here instead, which also makes the branch testable.
 *
 * `surface` defaults to null, which is a deployment nobody has asked yet.
 */
function stubFetch({ surface = null, available = false, appUrl = 'http://127.0.0.1:3001', healthy = true } = {}) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes('/api/appstore/openbot-config')) {
      return { ok: true, json: async () => ({ config: { surface, intelligence: { available, appUrl } } }) };
    }
    if (url.includes('/health')) return { ok: healthy };
    throw new Error(`unexpected fetch in test: ${url}`);
  };
  return () => { globalThis.fetch = original; };
}

async function openedController(surface) {
  const electron = fakeElectron();
  const mainWindow = new electron.BrowserWindow();
  const controller = createOpenbotController({
    BrowserWindow: electron.BrowserWindow,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getAppUrl: () => APP_URL,
    getMainWindow: () => mainWindow,
    requireAppStoreSubscription: async () => {},
  });
  const restore = stubFetch(surface);
  try {
    await controller.open();
  } finally {
    restore();
  }
  // The dashboard window is the one created after the main window.
  const dashboard = electron.created[electron.created.length - 1];
  return { electron, controller, mainWindow, dashboard };
}

test('the dashboard window loads the Cortex-served page', async () => {
  const { dashboard } = await openedController({ available: false });
  assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot');
});

test('it lands on the full OpenBot once that is chosen and running', async () => {
  const { dashboard } = await openedController({ surface: 'copilot', available: true, healthy: true });
  assert.equal(dashboard.loadedUrl, 'http://127.0.0.1:3001');
});

test('choosing Cortex keeps this window even with the full OpenBot running', async () => {
  // The case the old inference could not express. Somebody may want a
  // CopilotKit key AND this dashboard; before, saving the key took the
  // dashboard away and there was no way to ask for it back.
  const { dashboard } = await openedController({ surface: 'cortex', available: true, healthy: true });
  assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot');
});

test('a deployment nobody has asked yet lands on the dashboard', async () => {
  // Where the first-run screen lives. A key alone is not an answer.
  const { dashboard } = await openedController({ surface: null, available: true, healthy: true });
  assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot');
});

test('a chosen but unhealthy OpenBot falls back to the dashboard', async () => {
  // Chosen is not the same as running, and landing on a dead port would
  // show a browser error where a dashboard belongs.
  const { dashboard } = await openedController({ surface: 'copilot', available: true, healthy: false });
  assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot');
});

test('the settings gear forces Cortex\'s own page even when the app is running', async () => {
  // Turning the full OpenBot on otherwise takes the only door to Cortex's
  // settings, boundaries, activity and workspace with it.
  const electron = fakeElectron();
  const mainWindow = new electron.BrowserWindow();
  const controller = createOpenbotController({
    BrowserWindow: electron.BrowserWindow,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getAppUrl: () => APP_URL,
    getMainWindow: () => mainWindow,
    requireAppStoreSubscription: async () => {},
  });
  const restore = stubFetch({ surface: 'copilot', available: true, healthy: true });
  try {
    const openHandler = electron.handlers.get('openbot-open');
    await openHandler({ sender: mainWindow.webContents }, { surface: 'dashboard' });
    const dashboard = electron.created[electron.created.length - 1];
    assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot/settings');

    // A window already on the app is navigated, not left alone — otherwise the
    // button appears to do nothing.
    dashboard.loadedUrl = 'http://127.0.0.1:3001';
    dashboard.loadedSurface = 'http://127.0.0.1:3001';
    await openHandler({ sender: mainWindow.webContents }, { surface: 'dashboard' });
    assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot/settings');
  } finally {
    restore();
  }
});

test('anything but the dashboard flag is treated as auto', async () => {
  // The flag crosses an IPC boundary; only an exact match may steer the window.
  const electron = fakeElectron();
  const mainWindow = new electron.BrowserWindow();
  createOpenbotController({
    BrowserWindow: electron.BrowserWindow,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getAppUrl: () => APP_URL,
    getMainWindow: () => mainWindow,
    requireAppStoreSubscription: async () => {},
  });
  const restore = stubFetch({ available: false });
  try {
    const openHandler = electron.handlers.get('openbot-open');
    await openHandler({ sender: mainWindow.webContents }, { surface: 'https://evil.example.com' });
    const dashboard = electron.created[electron.created.length - 1];
    assert.equal(dashboard.loadedUrl, 'http://localhost:3100/openbot');
  } finally {
    restore();
  }
});

test('asking opens a chat in the workspace and focuses it', async () => {
  const { electron, mainWindow, dashboard } = await openedController();
  const ask = electron.handlers.get('openbot-ask');
  const result = await ask({ sender: dashboard.webContents }, 'research-bot');

  assert.deepEqual(result, { ok: true });
  assert.equal(mainWindow.shown, true, 'the workspace must be brought forward');
  assert.equal(mainWindow.focused, true);
  assert.equal(mainWindow.webContents.sent.length, 1);
  const [sent] = mainWindow.webContents.sent;
  assert.equal(sent.channel, 'openbot:ask');
  assert.equal(sent.payload.botId, 'research-bot');
  // Computed here, not left for a follow-up call to a Next route: that
  // round trip in front of the draft opening was the actual delay.
  assert.ok(sent.payload.cwd.endsWith(`${require('path').sep}research-bot`), `unexpected cwd: ${sent.payload.cwd}`);
});

test('only the dashboard window may ask', async () => {
  const { electron, mainWindow } = await openedController();
  const ask = electron.handlers.get('openbot-ask');
  // The workspace asking itself is the shape a compromised renderer would use
  // to open drafts in its own session.
  await assert.rejects(
    async () => ask({ sender: mainWindow.webContents }, 'research-bot'),
    /Only the OpenBot window/,
  );
  assert.deepEqual(mainWindow.webContents.sent, []);
});

test('a bot id that is not a plain identifier is refused', async () => {
  const { electron, mainWindow, dashboard } = await openedController();
  const ask = electron.handlers.get('openbot-ask');
  for (const bad of ['../evil', 'has space', '', 'a'.repeat(65), '-leading', 'quote"']) {
    await assert.rejects(
      async () => ask({ sender: dashboard.webContents }, bad),
      /not a usable bot id/,
      `\`${bad}\` should have been refused`,
    );
  }
  assert.deepEqual(mainWindow.webContents.sent, [], 'nothing may reach the workspace');
});

test('entering the app takes the window there, and takes no URL to do it', async () => {
  const { electron, dashboard } = await openedController({ surface: 'copilot', available: true, healthy: true });
  const enter = electron.handlers.get('openbot-enter-app');
  const restore = stubFetch({ surface: 'copilot', available: true, healthy: true });
  try {
    // No argument: where the app is, is the main process's business. A URL
    // from the renderer would be a renderer choosing where this window goes.
    const result = await enter({ sender: dashboard.webContents });
    assert.deepEqual(result, { ok: true, url: 'http://127.0.0.1:3001' });
    assert.equal(dashboard.loadedUrl, 'http://127.0.0.1:3001');
  } finally {
    restore();
  }
});

test('it refuses to move rather than land on a dead port', async () => {
  const { electron, dashboard } = await openedController({ surface: 'copilot', available: true, healthy: true });
  const enter = electron.handlers.get('openbot-enter-app');
  const before = dashboard.loadedUrl;
  for (const [surface, available, healthy] of [['cortex', true, true], ['copilot', false, true], ['copilot', true, false]]) {
    const restore = stubFetch({ surface, available, healthy });
    try {
      const result = await enter({ sender: dashboard.webContents });
      assert.equal(result.ok, false, `${surface}/${available}/${healthy} should not have moved the window`);
      assert.ok(result.error, 'a refusal must say why');
      assert.equal(dashboard.loadedUrl, before, 'the window must not have moved');
    } finally {
      restore();
    }
  }
});

test('only the OpenBot window may enter the app', async () => {
  const { electron, mainWindow } = await openedController({ surface: 'copilot', available: true, healthy: true });
  const enter = electron.handlers.get('openbot-enter-app');
  await assert.rejects(
    async () => enter({ sender: mainWindow.webContents }),
    /Only the OpenBot window/,
  );
});

test('disposing removes every handler it registered', async () => {
  const { electron, controller } = await openedController();
  controller.dispose();
  assert.equal(electron.handlers.has('openbot-ask'), false);
  assert.equal(electron.handlers.has('openbot-open'), false);
  assert.equal(electron.handlers.has('openbot-status'), false);
  assert.equal(electron.handlers.has('openbot-enter-app'), false);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPermissionFlow, appBundlePath, SETTINGS_URLS } = require('./permission-flow-main');

function harness({ platform = 'darwin', accessibility = false, screenStatus = 'denied' } = {}) {
  const windows = [];
  const opened = [];
  const handlers = new Map();
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.events = {};
      this.webContents = {
        send() {}, setWindowOpenHandler() {}, on() {},
        startDrag: (item) => { this.dragged = item; },
      };
      windows.push(this);
    }
    loadFile(_file, { hash }) { this.view = hash; return Promise.resolve(); }
    once() {}
    on(name, listener) { this.events[name] = listener; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.events.closed?.(); }
    show() {}
    showInactive() {}
    focus() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
  }
  const icon = { isEmpty: () => false, resize: () => icon, toDataURL: () => 'data:,' };
  const flow = createPermissionFlow({
    platform,
    BrowserWindow: FakeWindow,
    app: { getName: () => 'Cortex', getPath: () => '/Applications/Cortex.app/Contents/MacOS/Cortex', isPackaged: true },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => handlers.set(name, fn) },
    screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    shell: { openExternal: async (url) => { opened.push(url); } },
    systemPreferences: {
      isTrustedAccessibilityClient: () => accessibility,
      getMediaAccessStatus: () => screenStatus,
    },
    nativeImage: { createThumbnailFromPath: async () => icon },
    appLocale: { t: (key) => key },
  });
  return { flow, windows, opened, handlers };
}

test('appBundlePath resolves only a real .app bundle', () => {
  assert.equal(appBundlePath('/Applications/Cortex.app/Contents/MacOS/Cortex'), '/Applications/Cortex.app');
  assert.equal(appBundlePath('/usr/local/bin/electron'), null);
});

test('a missing target opens its Settings pane with a draggable helper', async (t) => {
  const { flow, windows, opened, handlers } = harness();
  t.after(() => flow.dispose());
  assert.equal(await flow.show('accessibility'), true);
  assert.deepEqual(opened, [SETTINGS_URLS.accessibility]);
  assert.deepEqual(windows.map((win) => win.view), ['main', 'helper']);

  const helper = windows[1];
  assert.equal(helper.options.focusable, false);
  handlers.get('permission-flow:drag')({ sender: helper.webContents });
  assert.equal(helper.dragged.file, '/Applications/Cortex.app');
});

test('other renderers cannot drive the flow', async (t) => {
  const { flow, windows, opened, handlers } = harness();
  t.after(() => flow.dispose());
  await flow.show();
  await handlers.get('permission-flow:allow')({ sender: {} }, 'accessibility');
  assert.deepEqual(opened, []);
  assert.equal(windows.length, 1);
});

test('nothing opens for granted, unknown or non-macOS targets', async () => {
  const granted = harness({ accessibility: true });
  assert.equal(await granted.flow.show('accessibility'), true);
  assert.equal(await granted.flow.show('camera'), false);
  assert.equal(await harness({ platform: 'win32' }).flow.show('accessibility'), false);
  assert.equal(granted.windows.length, 0);
});

test('closing the main window tears the helper down', async () => {
  const { flow, windows } = harness();
  await flow.show('screen-recording');
  windows[0].destroy();
  assert.equal(windows[1].destroyed, true);
});

test('helper-only mode opens Settings and the drag helper, with no main window', async (t) => {
  const { flow, windows, opened } = harness();
  t.after(() => flow.dispose());
  assert.equal(await flow.show('accessibility', { helperOnly: true }), true);
  assert.deepEqual(opened, [SETTINGS_URLS.accessibility]);
  assert.deepEqual(windows.map((win) => win.view), ['helper']);
});

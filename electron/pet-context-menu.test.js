'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { attachPetContextMenu } = require('./pet-context-menu');
const { createDesktopPetController } = require('./pet-main');

class PetWindow extends EventEmitter {
  constructor(bounds = {}) {
    super();
    this.bounds = bounds;
    this.visible = true;
    this.destroyed = false;
    this.webContents = Object.assign(new EventEmitter(), {
      id: 12, mainFrame: {}, send() {}, setWindowOpenHandler() {},
    });
  }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  getBounds() { return this.bounds; }
  setIgnoreMouseEvents() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  async loadURL() {}
  destroy() { this.destroyed = true; this.emit('closed'); }
}

function menuHarness() {
  const menus = [];
  return {
    menus,
    Menu: {
      buildFromTemplate(items) {
        const menu = {
          items, closed: false, popupOptions: null,
          popup(options) { this.popupOptions = options; },
          closePopup() { this.closed = true; this.popupOptions?.callback(); },
        };
        menus.push(menu);
        return menu;
      },
    },
  };
}

function rightClick(win, frame = win.webContents.mainFrame) {
  let prevented = false;
  win.webContents.emit('context-menu', { preventDefault() { prevented = true; } }, { frame });
  assert.equal(prevented, true);
}

test('native Close Pet persists disabled state, notifies settings, and can be re-enabled', async () => {
  const { Menu, menus } = menuHarness();
  let pet;
  let saved;
  let changed;
  let restored = false;
  const display = { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } };
  const controller = createDesktopPetController({
    BrowserWindow: class extends PetWindow { constructor(bounds) { super(bounds); pet = this; } },
    Menu,
    ipcMain: { handle() {}, removeHandler() {} },
    screen: { getAllDisplays: () => [display], getDisplayNearestPoint: () => display },
    getAppUrl: () => 'http://localhost:3000',
    getMainWindow: () => null,
    restoreMainWindow: async () => { restored = true; },
    userDataDir: '/tmp',
    fs: {
      readFileSync: () => JSON.stringify({ version: 2, enabled: true }),
      writeFileSync: (_path, contents) => { saved = JSON.parse(contents); },
      renameSync() {}, chmodSync() {},
    },
    onChanged: (value) => { changed = value; },
  });
  try {
    await controller.start();
    rightClick(pet);
    const menu = menus[0];
    assert.deepEqual(menu.items.map((item) => item.label), ['Close Pet']);
    assert.equal(menu.popupOptions.window, pet);
    menu.items[0].click();
    await Promise.resolve();
    assert.equal(pet.destroyed, true);
    assert.equal(saved.enabled, false);
    assert.equal(changed.settings.enabled, false);
    assert.equal(changed.open, false);
    assert.equal(restored, false, 'closing the pet must not recover the workspace');
    assert.equal((await controller.start()).open, false, 'startup honors the saved close preference');
    assert.equal((await controller.updateSettings({ enabled: true })).open, true);
    assert.equal(saved.enabled, true);
  } finally {
    controller.dispose();
  }
});

test('native pet menus dismiss during capture, coordinate movement, close, and replacement', () => {
  for (const event of ['hide', 'move', 'closed']) {
    const win = new PetWindow();
    const { Menu, menus } = menuHarness();
    attachPetContextMenu({ window: win, Menu, closePet: async () => {} });
    rightClick(win);
    rightClick(win);
    assert.equal(menus[0].closed, true, 'reopening dismisses the old menu');
    assert.equal(menus[1].closed, false);
    win.emit(event);
    assert.equal(menus[1].closed, true, event);
  }
});

test('hidden pets and foreign frames cannot open a native pet menu', () => {
  const win = new PetWindow();
  const { Menu, menus } = menuHarness();
  attachPetContextMenu({ window: win, Menu, closePet: async () => {} });
  rightClick(win, {});
  win.visible = false;
  rightClick(win);
  assert.equal(menus.length, 0);
});

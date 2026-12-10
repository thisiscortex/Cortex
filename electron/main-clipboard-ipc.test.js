'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { MAX_CLIPBOARD_WRITE_CHARS, registerMainClipboardIpc } = require('./main-clipboard-ipc');

function setup() {
  const handlers = new Map();
  const mainFrame = {};
  const webContents = { mainFrame };
  const state = { text: 'existing' };
  registerMainClipboardIpc({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    clipboard: {
      readText: async () => state.text,
      writeText: async (text) => {
        if (state.writeError) throw state.writeError;
        state.text = text;
      },
    },
    getMainWindow: () => ({ isDestroyed: () => false, webContents }),
  });
  return { handlers, state, event: { sender: webContents, senderFrame: mainFrame }, webContents };
}

test('the workspace top frame reads and writes the system clipboard', async () => {
  const { handlers, state, event } = setup();
  assert.equal(await handlers.get('clipboard:read')(event), 'existing');
  assert.equal(await handlers.get('clipboard:write')(event, 'copied'), true);
  assert.equal(state.text, 'copied');
});

test('other windows and subframes are refused', async () => {
  const { handlers, state, event, webContents } = setup();
  const senders = [{ sender: {}, senderFrame: {} }, { sender: webContents, senderFrame: {} }];
  for (const denied of senders) {
    assert.throws(() => handlers.get('clipboard:read')(denied), /Only the Cortex workspace/);
    await assert.rejects(handlers.get('clipboard:write')(denied, 'x'), /Only the Cortex workspace/);
  }
  assert.equal(await handlers.get('clipboard:read')(event), 'existing');
  assert.equal(state.text, 'existing');
});

test('non-string and oversized writes are refused', async () => {
  const { handlers, state, event } = setup();
  await assert.rejects(handlers.get('clipboard:write')(event, 42), /invalid/);
  await assert.rejects(handlers.get('clipboard:write')(event, 'x'.repeat(MAX_CLIPBOARD_WRITE_CHARS + 1)), /invalid/);
  assert.equal(state.text, 'existing');
});

test('a failed system write reaches the caller', async () => {
  const { handlers, state, event } = setup();
  state.writeError = new Error('pasteboard unavailable');
  await assert.rejects(handlers.get('clipboard:write')(event, 'copied'), /pasteboard unavailable/);
});

test('the workspace preload does not take clipboard from the electron module', () => {
  const source = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
  const [, imports] = /const \{([^}]*)\} = require\('electron'\)/.exec(source);
  assert.doesNotMatch(imports, /clipboard/);
  assert.match(source, /ipcRenderer\.invoke\('clipboard:write', text\)/);
});

test('the workspace writes a decodable image and refuses empty or undecodable bytes', async () => {
  const handlers = new Map();
  const mainFrame = {};
  const webContents = { mainFrame };
  const written = [];
  registerMainClipboardIpc({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    clipboard: { readText: () => '', writeText: () => {}, write: async (items) => { written.push(...items); } },
    ClipboardItem: class { constructor(items) { this.items = items; } },
    nativeImage: { createFromBuffer: (buffer) => ({ isEmpty: () => buffer.length < 4 }) },
    getMainWindow: () => ({ isDestroyed: () => false, webContents }),
  });
  const event = { sender: webContents, senderFrame: mainFrame };
  const write = handlers.get('clipboard:write-image');
  assert.equal(await write(event, new Uint8Array([1, 2, 3, 4, 5]).buffer), true);
  assert.equal(written.length, 1);
  assert.equal(written[0].items['image/png'].type, 'image/png');
  await assert.rejects(async () => write(event, new ArrayBuffer(0)), /invalid/);
  await assert.rejects(async () => write(event, 'text'), /invalid/);
  await assert.rejects(async () => write(event, new Uint8Array([1, 2]).buffer), /decoded/);
  await assert.rejects(async () => write({ sender: {}, senderFrame: null }, new ArrayBuffer(8)), /Only the Cortex workspace/);
});

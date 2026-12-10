'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCameraCaptureLease } = require('./camera-capture-lease');
const { createDopamineMobileLinkController, BEGIN_CHANNEL, END_CHANNEL } = require('./dopamine-mobile-link-main');

function harness({ platform = 'darwin', status = 'granted', ask = true } = {}) {
  const handlers = new Map();
  const ipcMain = {
    handle: (channel, fn) => handlers.set(channel, fn),
    removeHandler: (channel) => handlers.delete(channel),
  };
  const owner = { isDestroyed: () => false, webContents: { id: 5 } };
  const lease = createCameraCaptureLease();
  const asked = [];
  const controller = createDopamineMobileLinkController({
    ipcMain,
    getMainWindow: () => owner,
    cameraCaptureLease: lease,
    platform,
    systemPreferences: {
      getMediaAccessStatus: () => status,
      askForMediaAccess: async (kind) => { asked.push(kind); return ask; },
    },
  });
  return { handlers, lease, controller, asked };
}

const main = { sender: { id: 5 } };
const other = { sender: { id: 9 } };

test('grants a lease to the main window when macOS already allows the camera', async () => {
  const { handlers, lease } = harness();
  assert.equal(await handlers.get(BEGIN_CHANNEL)(main), 'granted');
  assert.equal(lease.allows({ id: 5 }), true);
  await handlers.get(END_CHANNEL)(main);
  assert.equal(lease.allows({ id: 5 }), false);
});

test('asks macOS when undetermined and denies without a lease when refused', async () => {
  const granted = harness({ status: 'not-determined', ask: true });
  assert.equal(await granted.handlers.get(BEGIN_CHANNEL)(main), 'granted');
  assert.deepEqual(granted.asked, ['camera']);

  const refused = harness({ status: 'not-determined', ask: false });
  assert.equal(await refused.handlers.get(BEGIN_CHANNEL)(main), 'denied');
  assert.equal(refused.lease.allows({ id: 5 }), false);
});

test('a denied macOS permission never takes a lease or re-prompts', async () => {
  const { handlers, lease, asked } = harness({ status: 'denied' });
  assert.equal(await handlers.get(BEGIN_CHANNEL)(main), 'denied');
  assert.equal(lease.allows({ id: 5 }), false);
  assert.deepEqual(asked, []);
});

test('other renderers cannot begin or end a lease', async () => {
  const { handlers, lease } = harness();
  await assert.rejects(() => Promise.resolve().then(() => handlers.get(BEGIN_CHANNEL)(other)), /workspace window/);
  await handlers.get(BEGIN_CHANNEL)(main);
  assert.throws(() => handlers.get(END_CHANNEL)(other), /workspace window/);
  assert.equal(lease.allows({ id: 5 }), true);
});

test('non-macOS platforms defer to the OS and dispose removes the handlers', async () => {
  const { handlers, controller, asked } = harness({ platform: 'win32', status: 'denied' });
  assert.equal(await handlers.get(BEGIN_CHANNEL)(main), 'granted');
  assert.deepEqual(asked, []);
  controller.dispose();
  assert.equal(handlers.size, 0);
});

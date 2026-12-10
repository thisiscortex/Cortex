'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createSweetOnboardingController } = require('./sweet-onboarding-main');

function setup() {
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweet-onboarding-'));
  const handlers = new Map();
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) };
  const mainWindow = { isDestroyed: () => false, webContents: { id: 7 } };
  const controller = createSweetOnboardingController({ ipcMain, getMainWindow: () => mainWindow, storageDir });
  return { storageDir, handlers, controller };
}

test('Sweet onboarding is offered once and remembers the answer', async () => {
  const { storageDir, handlers, controller } = setup();
  const event = { sender: { id: 7 } };
  assert.deepEqual(await handlers.get('sweet-onboarding-status')(event), { shown: false, choice: null });
  assert.deepEqual(await handlers.get('sweet-onboarding-mark')(event, 'jarvis'), { shown: true, choice: 'jarvis' });
  const saved = JSON.parse(fs.readFileSync(path.join(storageDir, 'sweet-onboarding.json'), 'utf8'));
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.choice, 'jarvis');
  // A fresh controller over the same data directory keeps the popup closed.
  controller.dispose();
  const again = createSweetOnboardingController({
    ipcMain: { handle: () => {}, removeHandler: () => {} },
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
    storageDir,
  });
  assert.deepEqual(again.status(), { shown: true, choice: 'jarvis' });
  assert.equal(handlers.size, 0);
});

test('Sweet onboarding rejects unknown choices, other senders, and corrupt records', async () => {
  const { storageDir, handlers, controller } = setup();
  await assert.rejects(async () => handlers.get('sweet-onboarding-mark')({ sender: { id: 7 } }, 'install'), /Unknown/);
  assert.throws(() => handlers.get('sweet-onboarding-status')({ sender: { id: 99 } }), /workspace window/);
  fs.writeFileSync(path.join(storageDir, 'sweet-onboarding.json'), '{not json');
  assert.deepEqual(controller.status(), { shown: false, choice: null });
  controller.dispose();
});

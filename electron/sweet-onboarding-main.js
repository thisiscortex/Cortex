'use strict';

const fsDefault = require('fs');
const path = require('path');

const SCHEMA_VERSION = 1;
const RECORD_FILE = 'sweet-onboarding.json';
const CHOICES = new Set(['jarvis', 'text', 'dashboard', 'skip']);

// First-run Sweet Wallet onboarding is offered once per W3I data directory.
// The record is not secret: it only says the popup was shown and how the user
// answered. Whether Sweet is already signed in is decided by the renderer.
function createSweetOnboardingController({ ipcMain, getMainWindow, storageDir, fs = fsDefault }) {
  if (!ipcMain || !storageDir) throw new Error('Sweet onboarding requires IPC and a storage directory.');
  const root = path.resolve(storageDir);
  const recordPath = path.join(root, RECORD_FILE);

  const read = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
      if (saved?.schemaVersion !== SCHEMA_VERSION || !CHOICES.has(saved.choice)) return null;
      return { shownAt: typeof saved.shownAt === 'string' ? saved.shownAt : null, choice: saved.choice };
    } catch {
      return null;
    }
  };

  const persist = (choice) => {
    fs.mkdirSync(root, { recursive: true });
    const temp = `${recordPath}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ schemaVersion: SCHEMA_VERSION, shownAt: new Date().toISOString(), choice }));
    fs.renameSync(temp, recordPath);
  };

  const status = () => {
    const record = read();
    return { shown: !!record, choice: record?.choice ?? null };
  };

  const assertMainWindowSender = (event) => {
    const owner = getMainWindow?.();
    if (!owner || owner.isDestroyed() || event.sender.id !== owner.webContents.id) {
      const error = new Error('Sweet onboarding can only be answered from the workspace window.');
      error.code = 'SWEET_ONBOARDING_FORBIDDEN';
      throw error;
    }
  };

  ipcMain.handle('sweet-onboarding-status', (event) => { assertMainWindowSender(event); return status(); });
  ipcMain.handle('sweet-onboarding-mark', (event, choice) => {
    assertMainWindowSender(event);
    if (!CHOICES.has(choice)) throw new Error('Unknown Sweet onboarding choice.');
    persist(choice);
    return status();
  });

  return {
    status,
    dispose() {
      ipcMain.removeHandler('sweet-onboarding-status');
      ipcMain.removeHandler('sweet-onboarding-mark');
    },
  };
}

module.exports = { createSweetOnboardingController };

'use strict';

const electron = require('electron');

const BEGIN_CHANNEL = 'dopamine-link-camera-begin';
const END_CHANNEL = 'dopamine-link-camera-end';
const LEASE_TTL_MS = 120_000;

// Lets the renderer scan the Dopamine pairing QR with the camera. The camera is only usable while
// a short lease is held (see camera-capture-lease.js); the renderer ends it as soon as a code is
// read, the dialog closes, or the TTL passes.
function createDopamineMobileLinkController({
  ipcMain,
  getMainWindow,
  cameraCaptureLease,
  systemPreferences = electron.systemPreferences,
  platform = process.platform,
}) {
  if (!ipcMain || !cameraCaptureLease) throw new Error('Dopamine Mobile link requires IPC and a camera lease.');

  const assertMainWindowSender = (event) => {
    const owner = getMainWindow?.();
    if (!owner || owner.isDestroyed() || event.sender.id !== owner.webContents.id) {
      const error = new Error('The camera can only be used from the workspace window.');
      error.code = 'DOPAMINE_LINK_FORBIDDEN';
      throw error;
    }
  };

  // macOS asks once per app; Windows and Linux are governed by the OS privacy settings.
  const ensureOsCameraAccess = async () => {
    if (platform !== 'darwin' || !systemPreferences?.getMediaAccessStatus) return 'granted';
    const status = systemPreferences.getMediaAccessStatus('camera');
    if (status === 'granted') return 'granted';
    if (status === 'not-determined') {
      return (await systemPreferences.askForMediaAccess('camera')) ? 'granted' : 'denied';
    }
    return 'denied';
  };

  ipcMain.handle(BEGIN_CHANNEL, async (event) => {
    assertMainWindowSender(event);
    if (await ensureOsCameraAccess() !== 'granted') return 'denied';
    cameraCaptureLease.begin(event.sender.id, LEASE_TTL_MS);
    return 'granted';
  });

  ipcMain.handle(END_CHANNEL, (event) => {
    assertMainWindowSender(event);
    cameraCaptureLease.end(event.sender.id);
    return true;
  });

  return {
    dispose() {
      ipcMain.removeHandler(BEGIN_CHANNEL);
      ipcMain.removeHandler(END_CHANNEL);
    },
  };
}

module.exports = { createDopamineMobileLinkController, BEGIN_CHANNEL, END_CHANNEL };

'use strict';

// "Debug" for a Cortex Builder session's development app: open the dev app's
// own UI (its loopback Next server, e.g. http://127.0.0.1:31000) in one Cortex
// window with DevTools attached — the Builder counterpart of a Mini app's
// "Debug with DevTools" HTML preview. The dev app is a separate Electron
// process, so its own window's DevTools are out of reach from here.
//
// Only the Cortex workspace window may ask, only for a loopback http origin,
// and the debug window cannot navigate away from that origin or open others.

function loopbackOrigin(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return null; }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) return null;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  return url.origin;
}

function createBuilderDevDebugController({ BrowserWindow, ipcMain, getMainWindow, partition = 'builder-dev-debug' }) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || typeof getMainWindow !== 'function') {
    throw new Error('Builder dev debugging requires Electron window, IPC and main-window services.');
  }
  let debugWindow = null;

  const assertMainWindowSender = (event) => {
    const mainWindow = getMainWindow();
    const trustedTopFrame = !event.senderFrame || event.senderFrame === event.sender?.mainFrame;
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id || !trustedTopFrame) {
      const error = new Error('The development app can only be debugged from the Cortex workspace.');
      error.code = 'BUILDER_DEV_DEBUG_FORBIDDEN';
      throw error;
    }
  };

  const open = async (rawUrl) => {
    const origin = loopbackOrigin(rawUrl);
    if (!origin) {
      const error = new Error('The development app address must be a local http address.');
      error.code = 'BUILDER_DEV_DEBUG_URL_INVALID';
      throw error;
    }
    if (!debugWindow || debugWindow.isDestroyed()) {
      debugWindow = new BrowserWindow({
        width: 1280,
        height: 820,
        title: 'Cortex development app — Debug',
        autoHideMenuBar: true,
        webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false },
      });
      const contents = debugWindow.webContents;
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-navigate', (event, target) => {
        if (loopbackOrigin(target) !== loopbackOrigin(contents.getURL())) event.preventDefault();
      });
      debugWindow.on('closed', () => { debugWindow = null; });
    }
    await debugWindow.loadURL(origin);
    debugWindow.show();
    debugWindow.focus();
    debugWindow.webContents.openDevTools({ mode: 'detach', activate: true });
    return { url: origin, debug: true };
  };

  return {
    start() {
      ipcMain.handle('builder-dev:debug', async (event, input) => {
        assertMainWindowSender(event);
        return open(input?.url);
      });
    },
    dispose() {
      ipcMain.removeHandler('builder-dev:debug');
      if (debugWindow && !debugWindow.isDestroyed()) debugWindow.destroy();
      debugWindow = null;
    },
  };
}

module.exports = { createBuilderDevDebugController, loopbackOrigin };

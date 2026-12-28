'use strict';

/**
 * Electron owner for the Call Assistant app window. Like the Accountant, it owns
 * only the window: the Next routes stay the owners of setup and call state.
 */
function createCallAssistantWindow({ BrowserWindow, ipcMain, getAppUrl, getMainWindow }) {
  let appWindow = null;
  const alive = () => !!appWindow && !appWindow.isDestroyed();
  const appOrigin = () => new URL(getAppUrl()).origin;

  const isSender = (event) => {
    if (!alive()) return false;
    const frame = event?.senderFrame;
    try {
      return event.sender === appWindow.webContents && frame === appWindow.webContents.mainFrame
        && new URL(frame.url).origin === appOrigin();
    } catch {
      return false;
    }
  };

  const open = async () => {
    if (alive()) {
      if (appWindow.isMinimized()) appWindow.restore();
      appWindow.show();
      appWindow.focus();
      return;
    }
    const window = new BrowserWindow({
      width: 720,
      height: 820,
      minWidth: 520,
      minHeight: 600,
      title: 'Call Assistant',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#111111',
      webPreferences: {
        preload: require('node:path').join(__dirname, 'call-assistant-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    appWindow = window;
    window.setMenu(null);
    window.on('page-title-updated', (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === appOrigin()) return;
      } catch {
        // Treat malformed navigation targets as unsafe.
      }
      event.preventDefault();
    });
    window.once('ready-to-show', () => { if (!window.isDestroyed()) window.show(); });
    window.on('closed', () => { if (appWindow === window) appWindow = null; });
    await window.loadURL(new URL('/call-assistant', getAppUrl()).toString());
  };

  ipcMain.handle('call-assistant:open', async (event) => {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || event.sender.id !== main.webContents.id) {
      throw new Error('Call Assistant can only be opened from the Cortex workspace.');
    }
    await open();
  });

  return {
    isSender,
    dispose() {
      ipcMain.removeHandler('call-assistant:open');
      if (alive()) appWindow.destroy();
      appWindow = null;
    },
  };
}

module.exports = { createCallAssistantWindow };

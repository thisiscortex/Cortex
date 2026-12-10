'use strict';
// Standalone shell for a Cortex mini app: one window that opens the built app
// (dist/, produced by cortex:build). Written once by Cortex Builder; it is part
// of this project and yours to change. window.cortexApp (Cortex's bridge) is not
// available here, so an app must feature-detect it. AI goes through
// window.miniAppCli, which talks to the agent CLI on this computer.

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, shell } = require('electron');
const { registerMiniAppCli } = require('./cortex-cli.cjs');

registerMiniAppCli();

function readEntry() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cortex-miniapp.json'), 'utf8'));
    if (typeof manifest.entry === 'string' && manifest.entry) return manifest.entry;
  } catch { /* no manifest: the default entry */ }
  return 'index.html';
}

function createWindow() {
  const win = new BrowserWindow({
    width: 480,
    height: 640,
    minWidth: 320,
    minHeight: 400,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  // Links leave the app instead of navigating the window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    }
  });
  void win.loadFile(path.join(__dirname, '..', 'dist', readEntry()));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

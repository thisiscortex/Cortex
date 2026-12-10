'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function createProjectOpenWith({ ipcMain, shell, getMainWindow, platform = process.platform, home = os.homedir(), stat = fs.stat, realpath = fs.realpath, run = promisify(execFile) }) {
  const apps = platform === 'darwin' ? [
    { id: 'vscode', label: 'Visual Studio Code', paths: ['/Applications/Visual Studio Code.app', path.join(home, 'Applications/Visual Studio Code.app')] },
    { id: 'iterm2', label: 'iTerm2', paths: ['/Applications/iTerm.app', path.join(home, 'Applications/iTerm.app')] },
    { id: 'finder', label: 'Finder', paths: ['/System/Library/CoreServices/Finder.app'] },
  ] : [{ id: 'file-manager', label: platform === 'win32' ? 'File Explorer' : 'File Manager', paths: [] }];

  function assertSender(event) {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || event.sender !== main.webContents
      || (event.senderFrame && event.senderFrame !== main.webContents.mainFrame)) {
      throw new Error('Only the Cortex workspace can open a project.');
    }
  }
  async function installedPath(app) {
    for (const candidate of app.paths) {
      try { if ((await stat(candidate)).isDirectory()) return candidate; } catch { /* Not installed here. */ }
    }
    return null;
  }
  async function list(event) {
    assertSender(event);
    const entries = await Promise.all(apps.map(async app => (
      !app.paths.length || await installedPath(app) ? { id: app.id, label: app.label } : null
    )));
    return entries.filter(Boolean);
  }
  async function open(event, input) {
    assertSender(event);
    const app = apps.find(candidate => candidate.id === input?.app);
    if (!app || typeof input?.cwd !== 'string' || !path.isAbsolute(input.cwd) || /[\0\r\n]/.test(input.cwd)) {
      throw new Error('Choose an installed app and an absolute project directory.');
    }
    const cwd = await realpath(input.cwd);
    if (!(await stat(cwd)).isDirectory()) throw new Error('The project directory is no longer available.');
    if (app.paths.length) {
      const appPath = await installedPath(app);
      if (!appPath) throw new Error(`${app.label} is no longer installed.`);
      // Fixed executable and argv: folder names never become shell code.
      await run('/usr/bin/open', ['-a', appPath, cwd], { timeout: 10_000 });
    } else {
      const error = await shell.openPath(cwd);
      if (error) throw new Error(error);
    }
    return { ok: true };
  }
  ipcMain.handle('project-open-with:list', list);
  ipcMain.handle('project-open-with:open', open);
  return { list, open };
}

module.exports = { createProjectOpenWith };

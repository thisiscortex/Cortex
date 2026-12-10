'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createProjectOpenWith } = require('./project-open-with');

test('Open with lists installed apps, rechecks paths, and never runs folder text as shell code', async () => {
  const mainFrame = {};
  const webContents = { mainFrame };
  const event = { sender: webContents, senderFrame: mainFrame };
  const installed = new Set(['/Applications/Visual Studio Code.app', '/System/Library/CoreServices/Finder.app']);
  const cwd = '/tmp/project with spaces $(touch unwanted)';
  const calls = [];
  const controller = createProjectOpenWith({
    ipcMain: { handle() {} }, shell: {}, platform: 'darwin', home: '/Users/test',
    getMainWindow: () => ({ isDestroyed: () => false, webContents }),
    stat: async value => { if (installed.has(value) || value === cwd) return { isDirectory: () => true }; throw new Error('Missing'); },
    realpath: async value => value,
    run: async (...args) => { calls.push(args); },
  });
  assert.deepEqual(await controller.list(event), [{ id: 'vscode', label: 'Visual Studio Code' }, { id: 'finder', label: 'Finder' }]);
  await controller.open(event, { app: 'vscode', cwd });
  assert.deepEqual(calls[0], ['/usr/bin/open', ['-a', '/Applications/Visual Studio Code.app', cwd], { timeout: 10000 }]);
  installed.delete('/Applications/Visual Studio Code.app');
  await assert.rejects(controller.open(event, { app: 'vscode', cwd }), /no longer installed/);
  await assert.rejects(controller.open(event, { app: 'iterm2', cwd }), /no longer installed/);
  await assert.rejects(controller.open(event, { app: 'shell', cwd }), /Choose an installed app/);
  await assert.rejects(controller.open(event, { app: 'finder', cwd: '-danger' }), /absolute project directory/);
  await assert.rejects(controller.open({ ...event, senderFrame: {} }, { app: 'finder', cwd }), /Only the Cortex workspace/);
  await assert.rejects(controller.list({ sender: {}, senderFrame: mainFrame }), /Only the Cortex workspace/);
  assert.equal(calls.length, 1);
});

test('non-mac platforms use the system file manager and propagate open errors', async () => {
  const webContents = {};
  const controller = createProjectOpenWith({
    ipcMain: { handle() {} }, platform: 'linux', getMainWindow: () => ({ isDestroyed: () => false, webContents }),
    stat: async () => ({ isDirectory: () => true }), realpath: async value => value,
    shell: { openPath: async () => 'Could not open folder' },
  });
  assert.deepEqual(await controller.list({ sender: webContents }), [{ id: 'file-manager', label: 'File Manager' }]);
  await assert.rejects(controller.open({ sender: webContents }, { app: 'file-manager', cwd: '/tmp/project' }), /Could not open folder/);
});

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { test } = require('node:test');

test('Electron startup leaves STT dormant, and a trusted local voice request starts it', async () => {
  const originalSpawn = childProcess.spawn;
  const calls = [];
  childProcess.spawn = (...args) => {
    calls.push(args);
    throw new Error('fixture: child process suppressed');
  };
  let createVoiceController;
  try {
    ({ createVoiceController } = require('./voice-main.js'));
  } finally {
    childProcess.spawn = originalSpawn;
  }

  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
  const appUrl = 'http://127.0.0.1:3100';
  const controller = createVoiceController({
    ipcMain,
    getAppUrl: () => appUrl,
    scriptsDir: __dirname,
    pythonBin: process.execPath,
    sttRuntimeDir: '/fixture/not-installed',
  });
  try {
    await controller.start();
    assert.equal(calls.length, 0, 'starting the bridge must not spawn a model or probe');
    assert.equal(controller.status().state, 'stopped');
    assert.equal((await handlers.get('voice:get-status')({ senderFrame: { url: appUrl } })).state, 'stopped');
    await assert.rejects(
      handlers.get('voice:get-status')({ senderFrame: { url: 'https://example.invalid' } }),
      /only available to the Cortex renderer/i,
    );

    const connection = await handlers.get('voice:get-connection')({ senderFrame: { url: appUrl } });
    assert.ok(calls.length > 0, 'local voice request must probe and start the configured runtime');
    assert.equal(connection.status.state, 'unavailable');
    assert.equal(connection.status.code, 'launch_failed');
    assert.match(connection.url, /^ws:\/\/127\.0\.0\.1:\d+\/voice$/);
    assert.equal(typeof connection.token, 'string');
  } finally {
    await controller.dispose();
  }
});

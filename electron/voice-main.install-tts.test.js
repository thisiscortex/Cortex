const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

test('trusted TTS setup reuses one download and reattaches progress after navigation', async () => {
  const originalSpawn = childProcess.spawn;
  childProcess.spawn = () => { throw new Error('TTS setup fixture must not start a native child'); };
  let createVoiceController;
  try { ({ createVoiceController } = require('./voice-main.js')); }
  finally { childProcess.spawn = originalSpawn; }
  const origin = 'http://127.0.0.1:3100';
  const handlers = new Map();
  let release;
  let downloads = 0;
  let verifiedProfiles = 0;
  const firstEvents = [];
  const rejoinedEvents = [];
  const controller = createVoiceController({
    ipcMain: {
      handle: (name, fn) => handlers.set(name, fn),
      removeHandler: (name) => handlers.delete(name),
    },
    getAppUrl: () => origin,
    scriptsDir: '/fixture/cortex/scripts',
    platform: 'darwin',
    runtimeInstaller: async (component, { onProgress, qualify }) => {
      assert.equal(component, 'tts');
      downloads += 1;
      onProgress({ stage: 'runtime_download', component, receivedBytes: 75, totalBytes: 300 });
      await new Promise((resolve) => { release = resolve; });
      await qualify({ root: '/fixture/runtime', python: '/fixture/python', script: '/fixture/tts_pocket.py' });
      return { state: 'ready' };
    },
    pocketProvisioner: async (_runtime, { bundledAssets, onProgress }) => {
      verifiedProfiles += 1;
      assert.equal(bundledAssets, path.join('/fixture/cortex/scripts', 'voice-assets'));
      onProgress({ stage: 'model_download', component: 'tts', receivedBytes: 150, totalBytes: 200 });
      onProgress({ stage: 'ready', component: 'tts' });
      return { state: 'ready' };
    },
  });
  const trusted = { senderFrame: { url: origin }, sender: { isDestroyed: () => false, send: (_channel, event) => firstEvents.push(event) } };
  try {
    await controller.start();
    await assert.rejects(handlers.get('voice:install-tts')({ senderFrame: { url: 'https://untrusted.invalid' } }), /only available to the Cortex renderer/);
    const first = handlers.get('voice:install-tts')(trusted);
    const status = await handlers.get('voice:get-tts-install-status')({ senderFrame: { url: origin } });
    assert.equal(status.state, 'installing');
    assert.equal(status.progress.stage, 'runtime_download');
    const second = handlers.get('voice:install-tts')({
      senderFrame: { url: origin },
      sender: { isDestroyed: () => false, send: (_channel, event) => rejoinedEvents.push(event) },
    });
    assert.equal(rejoinedEvents[0]?.receivedBytes, 75);
    release();
    const results = await Promise.all([first, second]);
    assert.deepEqual(results.map((item) => item.state), ['ready', 'ready']);
    assert.equal(downloads, 1);
    assert.equal(verifiedProfiles, 1);
    assert.ok(firstEvents.some((item) => item.stage === 'model_download'));
    assert.ok(rejoinedEvents.some((item) => item.stage === 'ready'));
    assert.equal((await handlers.get('voice:get-tts-install-status')({ senderFrame: { url: origin } })).state, 'idle');
  } finally { await controller.dispose(); }
});

test('Windows TTS setup stays renderer-only, shares one install and reports native progress', async () => {
  const { createVoiceController } = require('./voice-main');
  const handlers = new Map();
  const events = [];
  let release;
  let installs = 0;
  const origin = 'http://127.0.0.1:3100';
  const controller = createVoiceController({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: (name) => handlers.delete(name) },
    getAppUrl: () => origin, scriptsDir: path.resolve('scripts'), platform: 'win32',
    runtimeInstaller: () => { throw new Error('Windows must not use the Mac artifact installer'); },
    windowsPocketInstaller: async ({ scriptsDir, onProgress }) => {
      assert.equal(scriptsDir, path.resolve('scripts'));
      installs++;
      onProgress({ component: 'tts', stage: 'package' });
      await new Promise((resolve) => { release = resolve; });
      onProgress({ component: 'tts', stage: 'ready' });
      return { state: 'ready', platform: 'win32' };
    },
  });
  const trusted = { senderFrame: { url: origin }, sender: { isDestroyed: () => false, send: (_channel, value) => events.push(value) } };
  try {
    await controller.start();
    await assert.rejects(handlers.get('voice:install-tts')({ senderFrame: { url: 'https://untrusted.invalid' } }));
    assert.equal(installs, 0);
    const first = handlers.get('voice:install-tts')(trusted);
    const second = handlers.get('voice:install-tts')(trusted);
    assert.equal((await handlers.get('voice:get-tts-install-status')(trusted)).progress.stage, 'package');
    release();
    assert.deepEqual(await Promise.all([first, second]), [{ state: 'ready', platform: 'win32' }, { state: 'ready', platform: 'win32' }]);
    assert.equal(installs, 1);
    assert.ok(events.some((value) => value.stage === 'ready'));
    assert.equal((await handlers.get('voice:get-tts-install-status')(trusted)).state, 'idle');
  } finally { await controller.dispose(); }
});

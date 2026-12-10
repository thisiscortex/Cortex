'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { revealCuaDriverPermission, ACCESSIBILITY_SETTINGS_URL } = require('./cua-driver-permissions');

function fakeOpenExternal(calls) {
  return async (url) => { calls.push(url); };
}

test('non-macOS never touches the native SDK or opens a settings link', async () => {
  const opened = [];
  const result = await revealCuaDriverPermission('accessibility', fakeOpenExternal(opened), {
    platform: 'win32',
    loadNative: async () => { throw new Error('must not be called on non-macOS'); },
  });
  assert.equal(result, false);
  assert.deepEqual(opened, []);
});

test('accessibility already granted: no settings link is opened', async () => {
  const opened = [];
  const result = await revealCuaDriverPermission('accessibility', fakeOpenExternal(opened), {
    platform: 'darwin',
    loadNative: async () => ({
      requestMacOSPermissions: () => ({ accessibility: true, screenRecording: false }),
      openMacOSScreenRecordingSettings: async () => { throw new Error('must not be called'); },
    }),
  });
  assert.equal(result, true);
  assert.deepEqual(opened, []);
});

test('accessibility still denied after the native request: falls back to the settings URL', async () => {
  const opened = [];
  const result = await revealCuaDriverPermission('accessibility', fakeOpenExternal(opened), {
    platform: 'darwin',
    loadNative: async () => ({
      requestMacOSPermissions: () => ({ accessibility: false, screenRecording: false }),
      openMacOSScreenRecordingSettings: async () => { throw new Error('must not be called for the accessibility target'); },
    }),
  });
  assert.equal(result, true);
  assert.deepEqual(opened, [ACCESSIBILITY_SETTINGS_URL]);
});

test('screen recording still denied: opens the dedicated native settings deep link, not the static URL', async () => {
  const opened = [];
  let deepLinkCalls = 0;
  const result = await revealCuaDriverPermission('screen-recording', fakeOpenExternal(opened), {
    platform: 'darwin',
    loadNative: async () => ({
      requestMacOSPermissions: () => ({ accessibility: true, screenRecording: false }),
      openMacOSScreenRecordingSettings: async () => { deepLinkCalls += 1; },
    }),
  });
  assert.equal(result, true);
  assert.equal(deepLinkCalls, 1);
  assert.deepEqual(opened, [], 'screen recording never falls back to shell.openExternal');
});

test('screen recording already granted: neither fallback runs', async () => {
  const opened = [];
  let deepLinkCalls = 0;
  const result = await revealCuaDriverPermission('screen-recording', fakeOpenExternal(opened), {
    platform: 'darwin',
    loadNative: async () => ({
      requestMacOSPermissions: () => ({ accessibility: true, screenRecording: true }),
      openMacOSScreenRecordingSettings: async () => { deepLinkCalls += 1; },
    }),
  });
  assert.equal(result, true);
  assert.equal(deepLinkCalls, 0);
  assert.deepEqual(opened, []);
});

test('a native-binding failure falls back to the accessibility settings URL rather than throwing', async () => {
  const opened = [];
  const result = await revealCuaDriverPermission('accessibility', fakeOpenExternal(opened), {
    platform: 'darwin',
    loadNative: async () => { throw new Error('native module missing on this platform'); },
  });
  assert.equal(result, true);
  assert.deepEqual(opened, [ACCESSIBILITY_SETTINGS_URL]);
});

test('a native-binding failure for screen-recording has no static-URL fallback and reports false', async () => {
  const opened = [];
  const result = await revealCuaDriverPermission('screen-recording', fakeOpenExternal(opened), {
    platform: 'darwin',
    loadNative: async () => { throw new Error('native module missing on this platform'); },
  });
  assert.equal(result, false);
  assert.deepEqual(opened, []);
});

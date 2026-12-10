'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  WINDOWS_CALL_AUDIO_ENDPOINTS,
  WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
  WINDOWS_CALL_AUDIO_VOICEMEETER_ENDPOINTS,
  WINDOWS_CALL_AUDIO_DRIVER_ID,
  WINDOWS_CALL_AUDIO_PROBE_SCRIPT,
  reduceProbeOutput,
  parseWindowsCallAudioProbeOutput,
  readWindowsCallAudioStatus,
  runWindowsCallAudioProbe,
  parseRouteResult,
  createWindowsCallAudioRoute,
} = require('./local-concierge-windows-call-audio');

const READY = WINDOWS_CALL_AUDIO_ENDPOINTS
  .map((endpoint) => `${endpoint.name}|${endpoint.direction}`)
  .join('\r\n');

test('Windows call audio probe accepts only the four exact active endpoint pairs', () => {
  assert.equal(WINDOWS_CALL_AUDIO_DRIVER_ID, 'cortex-call-audio-windows-v1');
  assert.match(WINDOWS_CALL_AUDIO_PROBE_SCRIPT, /BCDE0395-E52F-467C-8E3D-C4579291692E/);
  assert.match(WINDOWS_CALL_AUDIO_PROBE_SCRIPT, /0BD7A1BE-7A1A-44DB-8397-CC5392387B5E/);
  assert.equal(parseWindowsCallAudioProbeOutput(READY), true);
  assert.equal(parseWindowsCallAudioProbeOutput(`${READY}\r\nCortex Phone Mic|output`), false);
  assert.equal(parseWindowsCallAudioProbeOutput('Cortex AI Voice|output\r\nCortex Phone Mic|input'), false);
  assert.equal(parseWindowsCallAudioProbeOutput('Cortex AI Voice|output\r\nBlackHole 2ch|input\r\nCortex Call Output|output\r\nCortex Call Capture|input'), false);
});

test('Windows audio status reduces only fixed endpoint names and reports missing legs', () => {
  const partial = reduceProbeOutput('Cortex AI Voice|output\r\nCortex Call Capture|input', 'win32');
  assert.deepEqual(partial, {
    schemaVersion: 1,
    platform: 'win32',
    ready: false,
    reason: 'missing_endpoints',
    missing: ['Cortex Phone Mic', 'Cortex Call Output'],
  });
  const unknown = reduceProbeOutput(`${READY}\r\nVB-Audio Virtual Cable|input`, 'win32');
  assert.deepEqual(unknown, {
    schemaVersion: 1,
    platform: 'win32',
    ready: true,
    reason: 'ready',
    missing: [],
  });
  assert.equal(Object.prototype.hasOwnProperty.call(unknown, 'endpointIds'), false);
});

test('Voicemeeter Banana development profile accepts the two isolated virtual buses', () => {
  const ready = WINDOWS_CALL_AUDIO_VOICEMEETER_ENDPOINTS
    .map((endpoint) => `${endpoint.name}|${endpoint.direction}`)
    .join('\r\n');
  assert.equal(reduceProbeOutput(`${ready}\r\nRealtek(R) Audio|output`, 'win32', WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER).ready, true);
  assert.deepEqual(
    reduceProbeOutput(ready.replace('Voicemeeter Out B2', 'missing'), 'win32', WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER).missing,
    ['Cortex Call Capture'],
  );
  assert.equal(reduceProbeOutput(ready, 'win32').ready, false);
});

test('Windows call audio probe is inert off Windows and reduces native output to a boolean', async () => {
  let called = false;
  assert.equal(await runWindowsCallAudioProbe({
    platform: 'darwin',
    execFileImpl: () => { called = true; },
  }), false);
  assert.equal(called, false);

  const result = await runWindowsCallAudioProbe({
    platform: 'win32',
    execFileImpl: (_command, _args, _options, callback) => callback(null, READY, ''),
  });
  assert.equal(result, true);

  const status = await readWindowsCallAudioStatus({
    platform: 'win32',
    execFileImpl: (_command, _args, _options, callback) => callback(null, 'Cortex AI Voice|output\r\n', ''),
  });
  assert.equal(status.ready, false);
  assert.deepEqual(status.missing, ['Cortex Phone Mic', 'Cortex Call Output', 'Cortex Call Capture']);
});

test('Windows call audio probe rejects command errors and oversized output', async () => {
  assert.equal(await runWindowsCallAudioProbe({
    platform: 'win32',
    execFileImpl: (_command, _args, _options, callback) => callback(new Error('probe failed'), READY, ''),
  }), false);
  assert.equal(await runWindowsCallAudioProbe({
    platform: 'win32',
    execFileImpl: (_command, _args, _options, callback) => callback(null, `${READY}${'x'.repeat(16 * 1024)}`, ''),
  }), false);
});

test('Windows communications route keeps the prior defaults private and restores them', async () => {
  const calls = [];
  const engine = { ensureReady: async () => ({ ready: true }), dispose: async () => undefined };
  const routeResult = {
    ok: true,
    beforeOutputConsole: 'private-output-console-id',
    beforeOutputMultimedia: 'private-output-multimedia-id',
    beforeOutputCommunications: 'private-output-communications-id',
    beforeInputConsole: 'private-input-console-id',
    beforeInputMultimedia: 'private-input-multimedia-id',
    beforeInputCommunications: 'private-input-communications-id',
    selectedOutput: 'selected-output-id',
    selectedInput: 'selected-input-id',
    currentOutputConsole: 'selected-output-id',
    currentOutputMultimedia: 'selected-output-id',
    currentOutputCommunications: 'selected-output-id',
    currentInputConsole: 'selected-input-id',
    currentInputMultimedia: 'selected-input-id',
    currentInputCommunications: 'selected-input-id',
  };
  const route = createWindowsCallAudioRoute({
    platform: 'win32',
    engine,
    profile: WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
    execFileImpl: (_command, _args, options, callback) => {
      calls.push(options.env.CORTEX_WINDOWS_CALL_AUDIO_ROUTE_MODE);
      callback(null, JSON.stringify(routeResult), '');
    },
  });
  assert.deepEqual(await route.probe(), { ready: true, phase: 'ready', reason: 'ready' });
  assert.deepEqual(route.status(), { active: true, ready: true });
  assert.equal(await route.restoreActive(), true);
  assert.deepEqual(calls, ['prepare', 'restore']);
  assert.equal(JSON.stringify(await route.probe()).includes('private-'), false);
  await route.dispose();
});

test('Windows communications route defaults fail closed without the explicit VoiceMeeter profile', async () => {
  let called = false;
  const route = createWindowsCallAudioRoute({
    platform: 'win32',
    engine: { ensureReady: async () => { called = true; return { ready: true }; } },
    execFileImpl: () => { called = true; },
  });
  assert.deepEqual(await route.probe(), {
    ready: false,
    phase: 'route',
    reason: 'windows_call_audio_profile_not_selected',
  });
  assert.equal(called, false);
});

test('Windows communications route preserves the VoiceMeeter engine failure reason', async () => {
  let routeCommandCalled = false;
  const route = createWindowsCallAudioRoute({
    platform: 'win32',
    profile: WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
    engine: { ensureReady: async () => ({ ready: false, reason: 'dll_missing' }) },
    execFileImpl: () => { routeCommandCalled = true; },
  });
  assert.deepEqual(await route.probe(), {
    ready: false,
    phase: 'route',
    reason: 'windows_call_audio_engine_dll_missing',
  });
  assert.equal(routeCommandCalled, false);
});

test('Windows communications route parser rejects unbounded or incomplete native output', () => {
  assert.equal(parseRouteResult(JSON.stringify({
    ok: true,
    beforeOutputConsole: '', beforeOutputMultimedia: '', beforeOutputCommunications: '',
    beforeInputConsole: '', beforeInputMultimedia: '', beforeInputCommunications: '',
    selectedOutput: '', selectedInput: '',
    currentOutputConsole: '', currentOutputMultimedia: '', currentOutputCommunications: '',
    currentInputConsole: '', currentInputMultimedia: '', currentInputCommunications: '',
  }), 'win32').ready, true);
  assert.equal(parseRouteResult('not-json', 'win32').ready, false);
  assert.equal(parseRouteResult('x'.repeat(16 * 1024 + 1), 'win32').ready, false);
});

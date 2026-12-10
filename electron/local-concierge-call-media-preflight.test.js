'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const {
  CALL_MEDIA_INPUT_LABEL,
  CALL_MEDIA_OUTPUT_LABEL,
  CALL_MEDIA_PREFLIGHT_PHASES,
  CALL_MEDIA_PREFLIGHT_RENDERER_SOURCE,
  runCallMediaPreflightInRenderer,
  createLocalConciergeCallMediaPreflight,
} = require('./local-concierge-call-media-preflight');

const APP_URL = 'http://localhost:3100';
const PERMISSION_INPUT_LABEL = 'BlackHole 2ch';
const IDLE_BLACKHOLE = async () => ({ ready: true, blocker: null });

function rendererRuntime({
  devices = [
    { kind: 'audioinput', label: CALL_MEDIA_INPUT_LABEL, deviceId: 'private-input-id' },
    { kind: 'audiooutput', label: CALL_MEDIA_OUTPUT_LABEL, deviceId: 'private-output-id' },
  ],
  deviceSnapshots = null,
  captureError = null,
  permissionError = null,
  permissionDeviceId = 'private-permission-id',
  permissionGroupId = '',
  trackLabel = CALL_MEDIA_INPUT_LABEL,
  sinkErrorAt = null,
  loopbackSignal = true,
  nativeToneReady = true,
} = {}) {
  const calls = [];
  let enumerationIndex = 0;
  let nativeToneRequested = false;
  const track = {
    label: trackLabel,
    stop() { calls.push(['stop']); },
  };
  const permissionTrack = {
    label: '',
    getSettings() {
      return {
        deviceId: permissionDeviceId,
        ...(permissionGroupId ? { groupId: permissionGroupId } : {}),
      };
    },
    stop() { calls.push(['permission-stop']); },
  };
  const audio = {
    muted: false,
    async setSinkId(value) {
      calls.push(['sink', value]);
      if ((sinkErrorAt === 'select' && value) || (sinkErrorAt === 'restore' && !value)) {
        throw new Error('private sink failure');
      }
    },
    play() { calls.push(['play']); },
  };
  class TestAudioContext {
    createMediaStreamSource() {
      return {
        connect() {},
        disconnect() {},
      };
    }

    createAnalyser() {
      return {
        fftSize: 32,
        getByteTimeDomainData(samples) {
          samples.fill(128);
          if (nativeToneRequested && loopbackSignal) samples[0] = 132;
        },
        disconnect() {},
      };
    }

    async resume() {}

    async close() {}
  }
  return {
    calls,
    runtime: {
      navigator: {
        mediaDevices: {
          async enumerateDevices() {
            calls.push(['enumerate']);
            if (Array.isArray(deviceSnapshots)) {
              const snapshot = deviceSnapshots[Math.min(enumerationIndex, deviceSnapshots.length - 1)];
              enumerationIndex += 1;
              return snapshot;
            }
            return devices;
          },
          async getUserMedia(constraints) {
            calls.push(['capture', constraints]);
            if (constraints?.audio?.deviceId?.exact === 'default') {
              if (permissionError) throw permissionError;
              return {
                getTracks: () => [permissionTrack],
                getAudioTracks: () => [permissionTrack],
              };
            }
            if (captureError) throw captureError;
            return {
              getTracks: () => [track],
              getAudioTracks: () => [track],
            };
          },
        },
      },
      document: {
        createElement(name) {
          calls.push(['element', name]);
          return audio;
        },
      },
      AudioContext: TestAudioContext,
      captureReady: async () => {
        calls.push(['capture-ready']);
        nativeToneRequested = true;
        return nativeToneReady;
      },
      setTimeout,
      clearTimeout,
    },
  };
}

function liveWebContents({
  url = `${APP_URL}/`,
  result = { ready: true, phase: 'ready' },
  destroyed = false,
  loading = false,
  onExecute = null,
} = {}) {
  let currentUrl = url;
  const calls = [];
  return {
    calls,
    setURL(value) { currentUrl = value; },
    isDestroyed: () => destroyed,
    isLoadingMainFrame: () => loading,
    getURL: () => currentUrl,
    async executeJavaScript(...args) {
      calls.push(args);
      if (onExecute) return onExecute(this);
      return result;
    },
  };
}

function audioRouteHarness({ prepareError = null, restoreError = null, restoreActiveError = null } = {}) {
  const calls = [];
  const lease = Object.freeze({ fixtureLease: true });
  return {
    calls,
    route: {
      async prepare() {
        calls.push(['prepare']);
        if (prepareError) throw prepareError;
        return lease;
      },
      async restore(value) {
        calls.push(['restore', value]);
        if (restoreError) throw restoreError;
      },
      async restoreActive() {
        calls.push(['restore-active']);
        if (restoreActiveError) throw restoreActiveError;
      },
    },
  };
}

test('fixed renderer proof captures exact BlackHole input, requests the native tone only after capture is live, and restores a silent sink', async () => {
  const { runtime, calls } = rendererRuntime();
  const result = await runCallMediaPreflightInRenderer(runtime);

  assert.deepEqual(result, { ready: true, phase: 'ready' });
  assert.deepEqual(calls[0], ['enumerate']);
  assert.deepEqual(calls[1], ['capture', {
    video: false,
    audio: {
      deviceId: { exact: 'private-input-id' },
      echoCancellation: { exact: false },
      noiseSuppression: { exact: false },
      autoGainControl: { exact: false },
    },
  }]);
  assert.deepEqual(calls.slice(2), [
    ['capture-ready'],
    ['stop'],
    ['element', 'audio'],
    ['sink', 'private-output-id'],
    ['sink', ''],
  ]);
  assert.equal(calls.some(([kind]) => kind === 'play'), false);
  assert.equal(JSON.stringify(result).includes('private-'), false);
  assert.equal(CALL_MEDIA_PREFLIGHT_RENDERER_SOURCE.includes('console.'), false);
});

test('hidden labels bind Chromium default and real BlackHole 2ch by group before exact capture', async () => {
  const hidden = [
    { kind: 'audioinput', label: '', deviceId: 'default' },
    { kind: 'audiooutput', label: '', deviceId: 'private-hidden-output' },
  ];
  const revealed = [
    {
      kind: 'audioinput',
      label: 'Default - BlackHole 2ch (Virtual)',
      deviceId: 'default',
      groupId: 'blackhole-2ch-group',
    },
    {
      kind: 'audioinput',
      label: 'BlackHole 2ch (Virtual)',
      deviceId: 'private-permission-id',
      groupId: 'blackhole-2ch-group',
    },
    { kind: 'audioinput', label: 'BlackHole 16ch (Virtual)', deviceId: 'private-input-id' },
    { kind: 'audiooutput', label: 'BlackHole 2ch (Virtual)', deviceId: 'private-output-id' },
  ];
  const { runtime, calls } = rendererRuntime({
    deviceSnapshots: [hidden, revealed],
    permissionDeviceId: 'default',
    permissionGroupId: 'blackhole-2ch-group',
    trackLabel: 'BlackHole 16ch (Virtual)',
  });

  assert.deepEqual(await runCallMediaPreflightInRenderer(runtime), { ready: true, phase: 'ready' });
  assert.deepEqual(calls.slice(0, 4), [
    ['enumerate'],
    ['capture', {
      video: false,
      audio: {
        deviceId: { exact: 'default' },
        echoCancellation: { exact: false },
        noiseSuppression: { exact: false },
        autoGainControl: { exact: false },
      },
    }],
    ['enumerate'],
    ['permission-stop'],
  ]);
  assert.deepEqual(calls[4], ['capture', {
    video: false,
    audio: {
      deviceId: { exact: 'private-input-id' },
      echoCancellation: { exact: false },
      noiseSuppression: { exact: false },
      autoGainControl: { exact: false },
    },
  }]);
  assert.deepEqual(calls[5], ['capture-ready']);
  assert.equal(calls.some(([kind]) => kind === 'play'), false);
});

test('permission bootstrap rejects failed or non-BlackHole default binding and stops every obtained stream', async () => {
  const hidden = [{ kind: 'audioinput', label: '', deviceId: 'default' }];
  const denied = rendererRuntime({
    devices: hidden,
    permissionError: new Error('private permission failure'),
  });
  assert.deepEqual(await runCallMediaPreflightInRenderer(denied.runtime), {
    ready: false,
    phase: 'permission',
  });
  assert.equal(denied.calls.filter(([kind]) => kind === 'enumerate').length, 1);
  assert.equal(denied.calls.filter(([kind]) => kind === 'permission-stop').length, 0);

  const blankDefault = rendererRuntime({
    deviceSnapshots: [hidden, hidden],
    permissionDeviceId: '',
  });
  assert.deepEqual(await runCallMediaPreflightInRenderer(blankDefault.runtime), {
    ready: false,
    phase: 'permission',
  });
  assert.equal(blankDefault.calls.filter(([kind]) => kind === 'permission-stop').length, 1);
  assert.equal(blankDefault.calls.filter(([kind]) => kind === 'enumerate').length, 2);

  const wrongDefault = rendererRuntime({
    deviceSnapshots: [hidden, [
      { kind: 'audioinput', label: PERMISSION_INPUT_LABEL, deviceId: 'private-permission-id' },
    ]],
    permissionDeviceId: 'private-physical-id',
  });
  assert.deepEqual(await runCallMediaPreflightInRenderer(wrongDefault.runtime), {
    ready: false,
    phase: 'permission',
  });
  assert.equal(wrongDefault.calls.filter(([kind]) => kind === 'permission-stop').length, 1);
  assert.equal(wrongDefault.calls.filter(([kind]) => kind === 'enumerate').length, 2);

  const wrongDefaultGroup = rendererRuntime({
    deviceSnapshots: [hidden, [
      {
        kind: 'audioinput',
        label: 'System Default Microphone',
        deviceId: 'default',
        groupId: 'physical-group',
      },
      {
        kind: 'audioinput',
        label: 'BlackHole 2ch (Virtual)',
        deviceId: 'private-permission-id',
        groupId: 'blackhole-group',
      },
    ]],
    permissionDeviceId: 'default',
    permissionGroupId: 'physical-group',
  });
  assert.deepEqual(await runCallMediaPreflightInRenderer(wrongDefaultGroup.runtime), {
    ready: false,
    phase: 'permission',
  });
  assert.equal(wrongDefaultGroup.calls.filter(([kind]) => kind === 'permission-stop').length, 1);

  const duplicateRealBlackHole = rendererRuntime({
    deviceSnapshots: [hidden, [
      { kind: 'audioinput', label: 'Alias may be localized', deviceId: 'default', groupId: 'bh-group' },
      { kind: 'audioinput', label: PERMISSION_INPUT_LABEL, deviceId: 'bh-a', groupId: 'bh-group' },
      { kind: 'audioinput', label: 'BlackHole 2ch (Virtual)', deviceId: 'bh-b', groupId: 'bh-group' },
    ]],
    permissionDeviceId: 'default',
    permissionGroupId: 'bh-group',
  });
  assert.deepEqual(await runCallMediaPreflightInRenderer(duplicateRealBlackHole.runtime), {
    ready: false,
    phase: 'permission',
  });
  assert.equal(duplicateRealBlackHole.calls.filter(([kind]) => kind === 'permission-stop').length, 1);
});

test('renderer proof rejects labels still missing or ambiguous after permission bootstrap and bounds later failures', async () => {
  const hidden = [{ kind: 'audioinput', label: '', deviceId: 'default' }];
  const missingInput = rendererRuntime({ deviceSnapshots: [hidden, [
    { kind: 'audioinput', label: PERMISSION_INPUT_LABEL, deviceId: 'private-permission-id' },
    { kind: 'audiooutput', label: CALL_MEDIA_OUTPUT_LABEL, deviceId: 'private-output-id' },
  ]] });
  assert.deepEqual(await runCallMediaPreflightInRenderer(missingInput.runtime), {
    ready: false,
    phase: 'input',
  });
  assert.equal(missingInput.calls.filter(([kind]) => kind === 'enumerate').length, 2);
  assert.equal(missingInput.calls.filter(([kind]) => kind === 'permission-stop').length, 1);

  const duplicateOutput = rendererRuntime({ deviceSnapshots: [hidden, [
    { kind: 'audioinput', label: PERMISSION_INPUT_LABEL, deviceId: 'private-permission-id' },
    { kind: 'audioinput', label: CALL_MEDIA_INPUT_LABEL, deviceId: 'private-input-id' },
    { kind: 'audiooutput', label: CALL_MEDIA_OUTPUT_LABEL, deviceId: 'private-output-1' },
    { kind: 'audiooutput', label: CALL_MEDIA_OUTPUT_LABEL, deviceId: 'private-output-2' },
  ]] });
  assert.deepEqual(await runCallMediaPreflightInRenderer(duplicateOutput.runtime), {
    ready: false,
    phase: 'output',
  });
  assert.equal(duplicateOutput.calls.filter(([kind]) => kind === 'enumerate').length, 2);
  assert.equal(duplicateOutput.calls.filter(([kind]) => kind === 'permission-stop').length, 1);

  const captureFailure = rendererRuntime({ captureError: new Error('private capture failure') });
  assert.deepEqual(await runCallMediaPreflightInRenderer(captureFailure.runtime), {
    ready: false,
    phase: 'capture',
  });
  assert.equal(JSON.stringify(await runCallMediaPreflightInRenderer(
    rendererRuntime({ sinkErrorAt: 'select' }).runtime,
  )).includes('private'), false);
});

test('renderer proof stops a mismatched capture and fails closed when sink restore cannot be proven', async () => {
  const mismatch = rendererRuntime({ trackLabel: 'Unexpected input' });
  assert.deepEqual(await runCallMediaPreflightInRenderer(mismatch.runtime), {
    ready: false,
    phase: 'capture',
  });
  assert.equal(mismatch.calls.filter(([kind]) => kind === 'stop').length, 1);

  const restoreFailure = rendererRuntime({ sinkErrorAt: 'restore' });
  assert.deepEqual(await runCallMediaPreflightInRenderer(restoreFailure.runtime), {
    ready: false,
    phase: 'restore',
  });
  assert.equal(restoreFailure.calls.some(([kind]) => kind === 'play'), false);
  assert.ok(restoreFailure.calls.filter(([kind]) => kind === 'sink').length >= 3);
});

test('renderer proof rejects a silent native BlackHole 16ch signal before selecting the AI sink', async () => {
  const silent = rendererRuntime({ loopbackSignal: false });
  assert.deepEqual(await runCallMediaPreflightInRenderer(silent.runtime), {
    ready: false,
    phase: 'signal',
  });
  assert.equal(silent.calls.filter(([kind]) => kind === 'stop').length, 1);
  assert.deepEqual(silent.calls.find(([kind]) => kind === 'capture-ready'), ['capture-ready']);
  assert.equal(silent.calls.some(([kind]) => kind === 'sink'), false);
});

test('renderer proof rejects a native-tone handshake failure before selecting the AI sink', async () => {
  const rejected = rendererRuntime({ nativeToneReady: false });
  assert.deepEqual(await runCallMediaPreflightInRenderer(rejected.runtime), {
    ready: false,
    phase: 'signal',
  });
  assert.equal(rejected.calls.filter(([kind]) => kind === 'stop').length, 1);
  assert.equal(rejected.calls.some(([kind]) => kind === 'sink'), false);
});

test('main owner executes only in the live loaded exact-origin main renderer and returns a bounded result', async () => {
  let preflight;
  let toneStarts = 0;
  let toneStops = 0;
  const main = liveWebContents({
    async onExecute() {
      assert.equal(await preflight.captureReady(), true);
      return { ready: true, phase: 'ready' };
    },
  });
  const audioRoute = audioRouteHarness();
  preflight = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: audioRoute.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    startLoopbackTone: async () => {
      toneStarts += 1;
      return Object.freeze({
        stop: async () => {
          toneStops += 1;
          return true;
        },
      });
    },
    platform: 'darwin',
  });
  assert.deepEqual(await preflight(), { ready: true, phase: 'ready' });
  assert.equal(main.calls.length, 1);
  assert.equal(main.calls[0][0], CALL_MEDIA_PREFLIGHT_RENDERER_SOURCE);
  assert.equal(main.calls[0][1], true);
  assert.equal(toneStarts, 1);
  assert.equal(toneStops, 1);
  assert.equal(await preflight.captureReady(), false);
  assert.deepEqual(audioRoute.calls, [['prepare'], ['restore', { fixtureLease: true }]]);

  for (const candidate of [
    liveWebContents({ url: 'http://127.0.0.1:3100/' }),
    liveWebContents({ destroyed: true }),
    liveWebContents({ loading: true }),
  ]) {
    const blockedRoute = audioRouteHarness();
    const blocked = createLocalConciergeCallMediaPreflight({
      getMainWebContents: () => candidate,
      getAppUrl: () => APP_URL,
      systemAudioRoute: blockedRoute.route,
      blackHoleUsageGuard: IDLE_BLACKHOLE,
      platform: 'darwin',
    });
    assert.deepEqual(await blocked(), { ready: false, phase: 'renderer' });
    assert.equal(candidate.calls.length, 0);
    assert.deepEqual(blockedRoute.calls, []);
  }
});

test('main owner rejects navigation races and malformed renderer data without reflecting it', async () => {
  const navigated = liveWebContents({
    onExecute(contents) {
      contents.setURL('https://example.com/private');
      return { ready: true, phase: 'ready' };
    },
  });
  const racedRoute = audioRouteHarness();
  const raced = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => navigated,
    getAppUrl: () => APP_URL,
    systemAudioRoute: racedRoute.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'darwin',
  });
  assert.deepEqual(await raced(), { ready: false, phase: 'renderer' });
  assert.equal(racedRoute.calls.at(-1)[0], 'restore');

  const malformed = liveWebContents({
    result: { ready: false, phase: 'capture', deviceId: 'private-device-id' },
  });
  const malformedRoute = audioRouteHarness();
  const rejected = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => malformed,
    getAppUrl: () => APP_URL,
    systemAudioRoute: malformedRoute.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'darwin',
  });
  const result = await rejected();
  assert.deepEqual(result, { ready: false, phase: 'renderer' });
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('every readiness call executes a fresh proof and unsupported hosts never enter renderer', async () => {
  let count = 0;
  const main = liveWebContents({
    onExecute() {
      count += 1;
      return count === 1
        ? { ready: false, phase: 'capture' }
        : { ready: true, phase: 'ready' };
    },
  });
  const audioRoute = audioRouteHarness();
  const preflight = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: audioRoute.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'darwin',
  });
  assert.deepEqual(await preflight(), { ready: false, phase: 'capture' });
  assert.deepEqual(await preflight(), { ready: true, phase: 'ready' });
  assert.equal(count, 2);

  const unsupported = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: audioRoute.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'win32',
  });
  assert.deepEqual(await unsupported(), { ready: false, phase: 'renderer' });
  assert.equal(count, 2);
  assert.deepEqual(audioRoute.calls.map(([operation]) => operation), [
    'prepare', 'restore', 'prepare', 'restore',
  ]);
  assert.deepEqual(CALL_MEDIA_PREFLIGHT_PHASES, [
    'renderer', 'guard', 'contention', 'route', 'devices', 'permission', 'input', 'output', 'capture', 'signal', 'sink', 'restore', 'ready',
  ]);
});

test('main owner blocks confirmed BlackHole contention before restoring the route', async () => {
  const main = liveWebContents();
  const audioRoute = audioRouteHarness();
  const preflight = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: audioRoute.route,
    blackHoleUsageGuard: async () => ({ ready: false, blocker: 'blackhole_in_use' }),
    platform: 'darwin',
  });
  assert.deepEqual(await preflight(), { ready: false, phase: 'contention' });
  assert.deepEqual(audioRoute.calls.map(([operation]) => operation), ['prepare', 'restore']);
});

test('main owner restores route failures and never reports renderer readiness after restore failure', async () => {
  const main = liveWebContents();
  const prepareFailure = audioRouteHarness({ prepareError: new Error('private prepare failure') });
  const blocked = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: prepareFailure.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'darwin',
  });
  assert.deepEqual(await blocked(), { ready: false, phase: 'route' });
  assert.deepEqual(prepareFailure.calls.map(([operation]) => operation), ['prepare', 'restore-active']);
  assert.equal(main.calls.length, 0);

  const restoreFailure = audioRouteHarness({ restoreError: new Error('private restore failure') });
  const notReady = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: restoreFailure.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'darwin',
  });
  assert.deepEqual(await notReady(), { ready: false, phase: 'restore' });
});

test('concurrent readiness callers share one route lease and one renderer execution', async () => {
  let releaseExecution;
  const executionGate = new Promise((resolve) => { releaseExecution = resolve; });
  const main = liveWebContents({
    async onExecute() {
      await executionGate;
      return { ready: true, phase: 'ready' };
    },
  });
  const audioRoute = audioRouteHarness();
  const preflight = createLocalConciergeCallMediaPreflight({
    getMainWebContents: () => main,
    getAppUrl: () => APP_URL,
    systemAudioRoute: audioRoute.route,
    blackHoleUsageGuard: IDLE_BLACKHOLE,
    platform: 'darwin',
  });

  const first = preflight();
  const second = preflight();
  releaseExecution();
  assert.deepEqual(await Promise.all([first, second]), [
    { ready: true, phase: 'ready' },
    { ready: true, phase: 'ready' },
  ]);
  assert.equal(main.calls.length, 1);
  assert.deepEqual(audioRoute.calls.map(([operation]) => operation), ['prepare', 'restore']);
});

test('Electron main injects the same bounded system route into preflight and Phone automation', () => {
  const source = readFileSync(require.resolve('./main.js'), 'utf8');
  assert.match(source, /const callSystemAudioRoute = phoneHostOptions\?\.automatedPhoneEnabled\s*&& phoneHostOptions\.phonePlatform === 'darwin'\s*\? createMacosSystemAudioRoute\(\{/);
  assert.match(source, /commandTimeoutMs: 1_500/);
  assert.equal((source.match(/systemAudioRoute: callSystemAudioRoute/g) || []).length, 2);
  assert.match(source, /phoneAutomation,\s*mediaPreflight:/);
  assert.match(source, /probeTimeoutMs: phoneHostOptions\.automatedPhoneEnabled \? 60_000/);
  assert.match(source, /hangupTimeoutMs: phoneHostOptions\.automatedPhoneEnabled \? 60_000/);
  assert.match(source, /CORTEX_LOCAL_CONCIERGE_DEV_CALL_MEDIA_SELF_TEST_ON_LAUNCH/);
  assert.match(source, /\[local-concierge-call-media-self-test\] phase=\$\{result\.phase\}/);
});

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createSpotlightDialer } = require('./local-concierge-spotlight-dial');
const { createVoiceReadyGate } = require('./local-concierge-voice-ready');
const { createMacosFaceTimeAutomationRunner } = require('./local-concierge-facetime-automation');
const {
  createMacosContinuityAssistedAdapter, sealMacosContinuityDialCapability,
} = require('./local-concierge-macos');

function harness({ result = 'entered' } = {}) {
  const calls = [];
  let text = 'what the user had copied';
  const clipboard = {
    readText: () => text,
    writeText: (value) => { text = value; calls.push(`clipboard:${value}`); },
    write: (value) => { text = value.text; calls.push('clipboard:restored'); },
  };
  const execFile = (file, args, options, done) => { calls.push(file); done(null, `${result}\n`); };
  return { dialer: createSpotlightDialer({ clipboard, execFile }), calls, clipboardText: () => text };
}

test('puts the tel: link on the clipboard for the key run and restores it', async () => {
  const { dialer, calls, clipboardText } = harness();
  await dialer.dial('+84901234567');
  assert.deepEqual(calls, ['clipboard:tel:+84901234567', '/usr/bin/osascript', 'clipboard:restored']);
  assert.equal(clipboardText(), 'what the user had copied');
});

test('reports a Spotlight that does not open, and still restores the clipboard', async () => {
  const { dialer, clipboardText } = harness({ result: 'not_open' });
  await assert.rejects(dialer.dial('+84901234567'), { code: 'spotlight_not_open' });
  assert.equal(clipboardText(), 'what the user had copied');
});

test('the voice gate accepts a signal before or after the wait, and times out', async () => {
  const gate = createVoiceReadyGate();
  gate.signal('a');
  assert.equal(await gate.wait('a', { timeoutMs: 10 }), true);
  const later = gate.wait('b', { timeoutMs: 1_000 });
  gate.signal('b');
  assert.equal(await later, true);
  assert.equal(await gate.wait('c', { timeoutMs: 5 }), false);
});

function spotlightAdapter(order, ready) {
  const key = Buffer.alloc(32, 7).toString('base64url');
  const operation = { operationId: 'operation-1', campaignId: 'campaign-1', attemptId: 'attempt-1', candidateId: 'candidate-1' };
  const phoneAutomation = {
    probe: async () => ({}),
    prepareForExternalDial: async () => { order.push('audio'); return { ok: true, state: 'ready' }; },
    release: async () => { order.push('release'); },
    monitor: () => new Promise(() => {}),
    monitorEnd: async () => ({}),
    hangup: async () => ({ ok: true, state: 'ended' }),
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: key,
    openExternal: async () => { order.push('open-external'); },
    automatedPhoneEnabled: true,
    automatedDialStrategy: 'spotlight',
    phoneAutomation,
    spotlightDialer: { dial: async () => { order.push('dial'); } },
    voiceReady: { wait: async () => { order.push('voice'); return ready; } },
    wifiReadiness: async () => ({ ready: true }),
    mediaPreflight: async () => ({ ready: true, phase: 'ready' }),
  });
  const dialCapability = sealMacosContinuityDialCapability({
    capabilityKey: key,
    payload: { ...operation, phone: '+84901234567',
      expiresAt: new Date(Date.now() + 60_000).toISOString(), nonce: Buffer.alloc(24, 9).toString('base64url') },
  });
  return () => adapter.dial({ protocolVersion: 1, operation, dialCapability, report: () => {} });
}

test('dials only after the audio route and the voice are ready', async () => {
  const order = [];
  const result = await spotlightAdapter(order, true)();
  assert.equal(result.state, 'dialing');
  assert.deepEqual(order, ['audio', 'voice', 'dial']);
});

test('a voice that never connects places no call and restores the audio', async () => {
  const order = [];
  const result = await spotlightAdapter(order, false)();
  assert.equal(result.state, 'unknown');
  assert.deepEqual(order, ['audio', 'voice', 'release']);
});

test('the FaceTime runner restores the route when FaceTime is not set up', async () => {
  const restored = [];
  const route = {
    probe: async () => ({ inputAvailable: true, outputAvailable: true }),
    prepare: async () => ({ id: 1 }),
    restore: async () => { restored.push(true); },
  };
  const spawn = () => {
    const { EventEmitter } = require('node:events');
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    child.stdin = { end: () => setImmediate(() => {
      child.stdout.emit('data', '{"ok":true,"inputAvailable":false,"outputAvailable":true,"currentCall":"idle"}');
      child.emit('exit', 0);
    }) };
    return child;
  };
  const runner = createMacosFaceTimeAutomationRunner({
    systemAudioRoute: route, spawn, execFile: (file, args, options, done) => done(null),
  });
  assert.deepEqual(await runner.prepareForExternalDial(), { ok: false, code: 'facetime_not_ready' });
  assert.equal(restored.length, 1);
});

test('the microphone check asks Cortex helper only, and says no without it', async () => {
  const { createMacosSystemAudioRoute } = require('./local-concierge-system-audio-route');
  const asked = [];
  const route = (present) => createMacosSystemAudioRoute({
    fs: { existsSync: (file) => present && file.endsWith('cortex-audio-switch') },
    execFile: (file, args, options, done) => { asked.push(args.join(' ')); done(null, '1\n'); },
  });
  assert.equal(await route(true).inputInUse(), true);
  assert.equal(await route(false).inputInUse(), false);
  assert.deepEqual(asked, ['-r -t input']);
});

test('macOS 27 and Macs without the Phone app dial from Spotlight', () => {
  const { usesSpotlightDialing } = require('./local-concierge-macos');
  const phoneApp = { existsSync: () => true };
  const noPhoneApp = { existsSync: () => false };
  assert.equal(usesSpotlightDialing({ fs: phoneApp, release: '27.0.0' }), true);
  assert.equal(usesSpotlightDialing({ fs: noPhoneApp, release: '23.6.0' }), true);
  assert.equal(usesSpotlightDialing({ fs: phoneApp, release: '25.0.0' }), false);
});

test('the Spotlight preflight reads CoreAudio and never drives Phone', async () => {
  const { createMacosPhoneAutomationRunner } = require('./local-concierge-phone-automation');
  let released = false;
  let busy = false;
  const forbidden = () => { throw new Error('Phone must not be driven'); };
  const runner = createMacosPhoneAutomationRunner({
    audioOnlyPreflight: true,
    spawn: forbidden,
    execFile: forbidden,
    systemAudioRoute: {
      probe: async () => ({ inputAvailable: true, outputAvailable: true }),
      prepare: async () => ({ restore: async () => { released = true; } }),
      restore: async () => { released = true; },
      restoreActive: async () => { released = true; },
      callAudioActive: async () => busy,
    },
  });
  assert.equal((await runner.probe()).currentCall, 'idle');
  assert.deepEqual(await runner.prepareForExternalDial(), { ok: true, state: 'ready' });
  assert.equal(released, false);
  await runner.release();
  busy = true;
  assert.equal((await runner.probe()).currentCall, 'busy');
  assert.equal((await runner.prepareForExternalDial()).ok, false);
});

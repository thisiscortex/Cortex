'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
  validateAdapterContract,
  validateAdapterObservation,
} = require('./local-concierge-protocol');
const {
  sealMacosContinuityDialCapability,
} = require('./local-concierge-macos');
const {
  WINDOWS_PHONE_LINK_APP_ID,
  WINDOWS_PHONE_LINK_PACKAGE,
  createWindowsPhoneLinkAssistedAdapter,
  createWindowsPhoneLinkAdapter,
} = require('./local-concierge-windows');
const {
  createWindowsCallAudioRoute,
} = require('./local-concierge-windows-call-audio');
const { createWindowsInboundRuntime } = require('./local-concierge-windows-inbound-runtime');
const {
  WINDOWS_INBOUND_WATCHER_SCRIPT,
  createWindowsInboundWatcher,
} = require('./local-concierge-windows-inbound-watcher');
const { createWindowsInboundStateStore } = require('./local-concierge-windows-inbound-state');

const NOW = Date.parse('2026-08-17T00:00:00.000Z');
const CAPABILITY_KEY = Buffer.alloc(32, 7).toString('base64url');
const PHONE = '+84901234567';
const OPERATION = Object.freeze({
  operationId: 'operation-windows-handoff-001',
  campaignId: 'campaign-windows-handoff-001',
  attemptId: 'attempt-windows-handoff-001',
  candidateId: 'candidate-windows-handoff-001',
});

function seal(nonce = Buffer.alloc(24, 9).toString('base64url')) {
  return sealMacosContinuityDialCapability({
    capabilityKey: CAPABILITY_KEY,
    payload: {
      ...OPERATION,
      phone: PHONE,
      expiresAt: new Date(NOW + 60_000).toISOString(),
      nonce,
    },
    randomBytes: () => Buffer.alloc(12, 4),
  });
}

function command(dialCapability, report = () => undefined) {
  return {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    operation: OPERATION,
    dialCapability,
    action: 'manual_external_handoff',
    report,
  };
}

test('Phone Link assisted readiness is Windows-only and does not advertise automatic dialing', async () => {
  const adapter = createWindowsPhoneLinkAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
  });
  assert.deepEqual(validateAdapterContract(adapter), {
    valid: true,
    adapterId: 'windows-phone-link-assisted-handoff-v1',
  });
  const readiness = await adapter.probe();
  assert.equal(readiness.supportLevel, 'assisted');
  assert.equal(readiness.dialMode, 'disabled');
  assert.deepEqual(readiness.rows, [
    { key: 'supported_os', status: 'pass' },
    { key: 'adapter_contract', status: 'pass' },
    { key: 'call_app', status: 'pass' },
  ]);
  assert.equal(WINDOWS_PHONE_LINK_PACKAGE, 'Microsoft.YourPhone');
  assert.equal(WINDOWS_PHONE_LINK_APP_ID, 'Microsoft.YourPhone_8wekyb3d8bbwe!App');
  assert.equal(JSON.stringify(readiness).includes(PHONE), false);
});

test('one Phone Link handoff opens exactly one strict tel URI and exposes no target', async () => {
  const opened = [];
  const reports = [];
  const adapter = createWindowsPhoneLinkAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    probePhoneLink: async () => true,
    openExternal: async (uri) => { opened.push(uri); },
  });
  const result = await adapter.handoff(command(seal(), (value) => reports.push(value)));
  assert.deepEqual(result, { state: 'handoff_dispatched', evidenceKind: 'external_handoff_requested' });
  assert.deepEqual(validateAdapterObservation(result), result);
  assert.deepEqual(opened, [`tel:${PHONE}`]);
  assert.deepEqual(reports, [result]);
  assert.equal(JSON.stringify(result).includes(PHONE), false);
});

test('Phone Link handoff is single-use and fails closed when the app or platform is unavailable', async () => {
  const opened = [];
  const unavailable = createWindowsPhoneLinkAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    probePhoneLink: async () => false,
    openExternal: async (uri) => { opened.push(uri); },
  });
  assert.deepEqual(await unavailable.handoff(command('v1.invalid.invalid.invalid')), {
    state: 'blocked',
    evidenceKind: 'adapter_blocked',
    blocker: { code: 'native_app_not_ready', action: 'contact_support' },
  });
  assert.deepEqual(opened, []);

  const adapter = createWindowsPhoneLinkAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    probePhoneLink: async () => true,
    openExternal: async (uri) => { opened.push(uri); },
  });
  const token = seal(Buffer.alloc(24, 8).toString('base64url'));
  await adapter.handoff(command(token));
  await assert.rejects(
    () => adapter.handoff(command(token)),
    (error) => error.code === 'windows_phone_link_capability_replayed',
  );

  const nonWindows = createWindowsPhoneLinkAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'darwin',
    now: () => NOW,
    probePhoneLink: async () => true,
    openExternal: async (uri) => { opened.push(uri); },
  });
  assert.deepEqual(await nonWindows.handoff(command('v1.invalid.invalid.invalid')), {
    state: 'blocked',
    evidenceKind: 'adapter_blocked',
    blocker: { code: 'unsupported_platform', action: 'contact_support' },
  });
});

test('Windows automated adapter requires the fixed UIA/audio proof and keeps the target in the sealed capability', async () => {
  const reports = [];
  const calls = [];
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => { throw new Error('manual handoff must not run'); },
    phoneAutomation: {
      probe: async () => ({ ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' }),
      dial: async (phone) => { calls.push(['dial', phone]); return { ok: true, state: 'dialing' }; },
      monitor: async () => ({ ok: true, state: 'connected' }),
      monitorEnd: async () => ({ ok: true, state: 'ended' }),
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => ({ ok: true, state: 'ended' }),
      dispose: async () => undefined,
    },
    audioRoute: {
      probe: async () => ({ ready: true, phase: 'ready' }),
      prepare: async () => ({}),
      restoreActive: async () => true,
      dispose: async () => undefined,
    },
  });
  const readiness = await adapter.probe();
  assert.equal(readiness.supportLevel, 'automated');
  assert.equal(readiness.dialMode, 'automated');
  const result = await adapter.dial({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    operation: OPERATION,
    dialCapability: seal(Buffer.alloc(24, 10).toString('base64url')),
    report: (value) => reports.push(value),
  });
  assert.deepEqual(result, { state: 'dialing', evidenceKind: 'dial_requested' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['dial', PHONE]]);
  assert.equal(JSON.stringify(reports).includes(PHONE), false);
  await adapter.dispose();
});

test('Windows observer timeout performs one bounded native End cleanup', async () => {
  const reports = [];
  let monitorEndCalls = 0;
  let hangupCalls = 0;
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
    phoneAutomation: {
      probe: async () => ({ ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' }),
      dial: async () => ({ ok: true, state: 'dialing' }),
      monitor: async () => ({ ok: true, state: 'connected' }),
      monitorEnd: async () => {
        monitorEndCalls += 1;
        return { ok: false, code: 'phone_end_timeout', state: 'connected' };
      },
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => {
        hangupCalls += 1;
        return { ok: true, state: 'ended' };
      },
      dispose: async () => undefined,
    },
    audioRoute: {
      probe: async () => ({ ready: true, phase: 'ready' }),
      prepare: async () => ({}),
      restoreActive: async () => true,
      dispose: async () => undefined,
    },
  });
  await adapter.dial({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    operation: OPERATION,
    dialCapability: seal(Buffer.alloc(24, 13).toString('base64url')),
    report: (value) => reports.push(value),
  });
  for (let index = 0; index < 20 && hangupCalls === 0; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(monitorEndCalls, 1);
  assert.equal(hangupCalls, 1, 'observer timeout must press End instead of leaving the call unknown');
  assert.deepEqual(reports.at(-1), { state: 'ended', evidenceKind: 'idle_observed' });
  await adapter.dispose();
});

test('Windows Stop presses Phone Link End without waiting for the monitorEnd observer', async () => {
  let monitorEntered;
  let releaseMonitor;
  const monitorStarted = new Promise((resolve) => { monitorEntered = resolve; });
  const monitorRelease = new Promise((resolve) => { releaseMonitor = resolve; });
  const order = [];
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
    phoneAutomation: {
      probe: async () => ({ ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' }),
      dial: async () => ({ ok: true, state: 'dialing' }),
      monitor: async () => {
        monitorEntered();
        await monitorRelease;
        return { ok: true, state: 'connected' };
      },
      monitorEnd: async () => {
        order.push('monitorEnd');
        return { ok: true, state: 'ended' };
      },
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => {
        order.push('hangup');
        return { ok: true, state: 'ended' };
      },
      dispose: async () => undefined,
    },
    audioRoute: {
      probe: async () => ({ ready: true, phase: 'ready' }),
      prepare: async () => ({}),
      restoreActive: async () => true,
      dispose: async () => undefined,
    },
  });

  const report = () => undefined;
  const dialResult = await adapter.dial({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    operation: OPERATION,
    dialCapability: seal(Buffer.alloc(24, 12).toString('base64url')),
    report,
  });
  assert.deepEqual(dialResult, { state: 'dialing', evidenceKind: 'dial_requested' });
  await monitorStarted;

  const stop = await Promise.race([
    adapter.hangup({
      protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
      operation: OPERATION,
      reason: 'user_stop',
      report,
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('hangup waited for monitorEnd')), 250)),
  ]);
  assert.deepEqual(stop, { state: 'ended', evidenceKind: 'idle_observed' });
  assert.deepEqual(order, ['hangup']);
  releaseMonitor();
  await adapter.dispose();
});

test('Windows automated adapter preserves a bounded Phone Link digit-entry failure', async () => {
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
    phoneAutomation: {
      probe: async () => ({ ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' }),
      dial: async () => ({ ok: false, code: 'phone_accumulator_update_timeout', state: 'idle' }),
      monitor: async () => ({ ok: false, code: 'phone_connection_timeout', state: 'idle' }),
      monitorEnd: async () => ({ ok: true, state: 'ended' }),
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => ({ ok: true, state: 'ended' }),
      dispose: async () => undefined,
    },
    audioRoute: {
      probe: async () => ({ ready: true, phase: 'ready' }),
      prepare: async () => ({}),
      restoreActive: async () => true,
      dispose: async () => undefined,
    },
  });
  const result = await adapter.dial({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    operation: OPERATION,
    dialCapability: seal(Buffer.alloc(24, 11).toString('base64url')),
    report: () => undefined,
  });
  assert.deepEqual(result, {
    state: 'unknown',
    evidenceKind: 'adapter_state_unknown',
    blocker: { code: 'phone_accumulator_update_timeout', action: 'take_over' },
  });
  await adapter.dispose();
});

test('Windows automated readiness captures a non-empty Phone Link dialer without bypassing dial cleanup', async () => {
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
    phoneAutomation: {
      probe: async () => ({ ok: false, keypad: true, connectedCard: true, accumulatorEmpty: false, currentCall: 'idle', state: 'idle' }),
      dial: async () => ({ ok: false, code: 'phone_accumulator_not_empty', state: 'idle' }),
      monitor: async () => ({ ok: false, code: 'phone_connection_timeout', state: 'idle' }),
      monitorEnd: async () => ({ ok: true, state: 'ended' }),
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => ({ ok: true, state: 'ended' }),
      dispose: async () => undefined,
    },
    audioRoute: {
      probe: async () => ({ ready: true, phase: 'ready' }),
      prepare: async () => ({}),
      restoreActive: async () => true,
      dispose: async () => undefined,
    },
  });
  const readiness = await adapter.probe();
  assert.deepEqual(readiness.rows.find((row) => row.key === 'automation'), { key: 'automation', status: 'pass' });
  await adapter.dispose();
});

test('Windows automated readiness names the missing explicit audio profile instead of OS permission aliases', async () => {
  const audioRoute = createWindowsCallAudioRoute({
    platform: 'win32',
    engine: { ensureReady: async () => { throw new Error('must not run without the profile'); } },
    execFileImpl: () => { throw new Error('must not run without the profile'); },
  });
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
    phoneAutomation: {
      probe: async () => ({ ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall: 'idle', state: 'idle' }),
      dial: async () => ({ ok: true, state: 'dialing' }),
      monitor: async () => ({ ok: true, state: 'connected' }),
      monitorEnd: async () => ({ ok: true, state: 'ended' }),
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => ({ ok: true, state: 'ended' }),
      dispose: async () => undefined,
    },
    audioRoute,
  });
  const readiness = await adapter.probe();
  const audioRows = readiness.rows.filter((row) => ['microphone', 'output', 'capture', 'audio_route', 'self_test'].includes(row.key));
  assert.deepEqual(audioRows.map((row) => row.blocker?.code), [
    'windows_call_audio_profile_not_selected',
    'windows_call_audio_profile_not_selected',
    'windows_call_audio_profile_not_selected',
    'windows_call_audio_profile_not_selected',
    'windows_call_audio_profile_not_selected',
  ]);
  assert.equal(audioRows.some((row) => row.blocker?.code.endsWith('_permission_required')), false);
  await adapter.dispose();
});

test('Windows readiness never restores the audio route unless idle is proven', async () => {
  let currentCall = 'busy';
  let restoreCount = 0;
  const adapter = createWindowsPhoneLinkAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    automatedPhoneEnabled: true,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
    phoneAutomation: {
      probe: async () => ({ ok: true, keypad: true, connectedCard: true, accumulatorEmpty: true, currentCall, state: currentCall === 'idle' ? 'idle' : currentCall === 'busy' ? 'ringing' : 'unknown' }),
      dial: async () => ({ ok: true, state: 'dialing' }),
      monitor: async () => ({ ok: true, state: 'connected' }),
      monitorEnd: async () => ({ ok: true, state: 'ended' }),
      reconcileIdle: async () => ({ ok: true, state: 'ended' }),
      hangup: async () => ({ ok: true, state: 'ended' }),
      dispose: async () => undefined,
    },
    audioRoute: {
      probe: async () => ({ ready: false, phase: 'route' }),
      prepare: async () => null,
      restoreActive: async () => { restoreCount += 1; return true; },
      dispose: async () => undefined,
    },
  });

  await adapter.probe();
  assert.equal(restoreCount, 0);
  currentCall = 'unknown';
  await adapter.probe();
  assert.equal(restoreCount, 0);
  currentCall = 'idle';
  await adapter.probe();
  assert.equal(restoreCount, 1);
  await adapter.dispose();
});

test('Windows command validation rejects non-plain objects', async () => {
  const adapter = createWindowsPhoneLinkAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    platform: 'win32',
    now: () => NOW,
    probePhoneLink: async () => true,
    openExternal: async () => undefined,
  });
  const forged = Object.assign(Object.create({ inherited: true }), command(seal()));
  await assert.rejects(
    () => adapter.handoff(forged),
    (error) => error?.code === 'windows_phone_link_handoff_invalid',
  );
});

test('Windows inbound runtime prepares muted media before its one answer action', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-'));
  let listener = null;
  let answerCount = 0;
  let restoreCount = 0;
  let hangupCount = 0;
  let noteNotifications = 0;
  const preparationOrder = [];
  const reports = [];
  const watcher = {
    start() {}, stop() {},
    subscribe(next) { listener = next; return () => { listener = null; }; },
  };
  const runtime = createWindowsInboundRuntime({
    platform: 'win32',
    stateStore: { read: () => ({ enabled: true }), write() {}, wasCorrupt: () => false },
    watcher,
    controller: {
      reserveInbound(operation) { reports.push(['reserve', operation]); },
      reportInbound(operation, observation, options) { reports.push(['report', observation, options]); },
    },
    phoneAutomation: {
      async answerInbound() { answerCount += 1; return { ok: true, state: 'connected', proof: 'windows_calls_talking' }; },
      async observeInbound() { return { ok: true, state: 'connected', proof: 'windows_call_object_active' }; },
      async hangup() { hangupCount += 1; return { ok: true, state: 'ended' }; },
    },
    audioRoute: {
      async prepare() { preparationOrder.push('audio_route'); return { input: 'sealed', output: 'sealed' }; },
      async restoreActive() { restoreCount += 1; return true; },
    },
    mediaWindow: { async ensure() { preparationOrder.push('media_window'); }, destroy() {} },
    notifyNoteSaved() { noteNotifications += 1; },
    auditPath: path.join(directory, 'audit.ndjson'),
  });
  try {
    await runtime.initialize();
    listener({ state: 'idle', sequence: 1 });
    listener({ state: 'incoming', sequence: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    const [pending] = runtime.pending();
    assert.ok(pending);
    assert.deepEqual(preparationOrder, ['audio_route', 'media_window']);
    assert.equal(answerCount, 0, 'ring observation cannot answer before media readiness');
    await runtime.reportMediaState({ sessionId: pending.campaignId, state: 'media_connected' });
    assert.equal(answerCount, 1);
    assert.equal(runtime.pending()[0].nativeConnected, true);
    assert.deepEqual(reports.map((entry) => entry[0]), ['reserve', 'report', 'report']);
    await runtime.complete({ sessionId: pending.campaignId });
    assert.equal(hangupCount, 1);
    assert.equal(restoreCount, 1);
    assert.equal(runtime.state().service, 'watching');
    runtime.noteSaved({ sessionId: pending.campaignId, noteId: `2026-08-19-1200-${pending.campaignId}.md` });
    assert.equal(noteNotifications, 1);
  } finally {
    await runtime.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows inbound runtime keeps the agent alive until the retained answered call proves it ended', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-answer-transition-'));
  let listener = null;
  let reserveCount = 0;
  let retainedObservation = 'connected';
  let retainedObservationCount = 0;
  let resolveAnswer;
  const answerResult = new Promise((resolve) => { resolveAnswer = resolve; });
  const runtime = createWindowsInboundRuntime({
    platform: 'win32',
    stateStore: { read: () => ({ enabled: true }), write() {}, wasCorrupt: () => false },
    watcher: {
      start() {}, stop() {},
      subscribe(next) { listener = next; return () => { listener = null; }; },
    },
    controller: {
      reserveInbound() { reserveCount += 1; },
      reportInbound() {},
    },
    phoneAutomation: {
      async answerInbound() { return answerResult; },
      async observeInbound() {
        retainedObservationCount += 1;
        return retainedObservation === 'ended'
          ? { ok: true, state: 'ended' }
          : { ok: true, state: 'connected', proof: 'windows_call_object_active' };
      },
      async hangup() { return { ok: true, state: 'ended' }; },
    },
    audioRoute: {
      async prepare() { return { input: 'sealed', output: 'sealed' }; },
      async restoreActive() { return true; },
    },
    mediaWindow: { async ensure() {}, destroy() {} },
    auditPath: path.join(directory, 'audit.ndjson'),
  });
  try {
    await runtime.initialize();
    listener({ state: 'idle', sequence: 1 });
    listener({ state: 'incoming', sequence: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    const [pending] = runtime.pending();
    assert.ok(pending);

    const reporting = runtime.reportMediaState({ sessionId: pending.campaignId, state: 'media_connected' });
    assert.equal(runtime.state().callPhase, 'answering');
    listener({ state: 'idle', sequence: 3 });
    listener({ state: 'incoming', sequence: 4 });
    assert.equal(reserveCount, 1, 'the toast transition cannot admit the same physical ring twice');
    assert.equal(runtime.state().callPhase, 'answering');

    resolveAnswer({ ok: true, state: 'connected', proof: 'windows_calls_talking' });
    await reporting;
    assert.equal(runtime.state().callPhase, 'connected');
    assert.equal(runtime.pending()[0].nativeConnected, true);
    listener({ state: 'idle', sequence: 5 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(retainedObservationCount, 1);
    assert.equal(runtime.state().callPhase, 'connected', 'watcher idle cannot end a retained live call');
    listener({ state: 'busy', sequence: 6 });
    assert.equal(runtime.state().callPhase, 'connected', 'renewed native activity cancels the retained-call recheck');

    retainedObservation = 'ended';
    listener({ state: 'idle', sequence: 7 });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(retainedObservationCount, 2);
    assert.equal(runtime.state().activeCall, false, 'only the retained object ended state may release media');
    const audit = fs.readFileSync(path.join(directory, 'audit.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(audit.at(-1)?.status, 'caller_hung_up');
    assert.equal(audit.at(-1)?.cleanup, 'verified');
  } finally {
    await runtime.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows inbound runtime retries a deferred ring reservation without duplicating an accepted ring', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-retry-'));
  let listener = null;
  let reserveCount = 0;
  let prepareCount = 0;
  const runtime = createWindowsInboundRuntime({
    platform: 'win32',
    stateStore: { read: () => ({ enabled: true }), write() {}, wasCorrupt: () => false },
    watcher: {
      start() {}, stop() {},
      subscribe(next) { listener = next; return () => { listener = null; }; },
    },
    controller: {
      reserveInbound() {
        reserveCount += 1;
        if (reserveCount === 1) throw Object.assign(new Error('busy'), { code: 'operation_busy' });
      },
      reportInbound() {},
    },
    phoneAutomation: { async answerInbound() {}, async observeInbound() { return { ok: false, state: 'unknown', code: 'unavailable' }; }, async hangup() {} },
    audioRoute: {
      async prepare() { prepareCount += 1; throw new Error('unavailable'); },
      async restoreActive() { return true; },
    },
    mediaWindow: { async ensure() {}, destroy() {} },
    auditPath: path.join(directory, 'audit.ndjson'),
  });
  try {
    await runtime.initialize();
    listener({ state: 'idle', sequence: 1 });
    listener({ state: 'incoming', sequence: 2 });
    assert.equal(reserveCount, 1);
    assert.deepEqual(runtime.pending(), []);

    listener({ state: 'incoming', sequence: 3 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reserveCount, 2, 'an incoming heartbeat retries a temporarily busy interlock');
    assert.equal(prepareCount, 1);
    assert.deepEqual(runtime.pending(), []);

    listener({ state: 'incoming', sequence: 4 });
    assert.equal(reserveCount, 2, 'an accepted physical ring stays claimed after media setup fails');

    listener({ state: 'idle', sequence: 5 });
    listener({ state: 'incoming', sequence: 6 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reserveCount, 3, 'an idle observation opens admission for the next physical ring');
  } finally {
    await runtime.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows inbound runtime releases an ambiguous answer only after verified hangup cleanup', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-cleanup-'));
  let listener = null;
  let interlocked = false;
  let reserveCount = 0;
  let hangupCount = 0;
  const reports = [];
  const runtime = createWindowsInboundRuntime({
    platform: 'win32',
    stateStore: { read: () => ({ enabled: true }), write() {}, wasCorrupt: () => false },
    watcher: {
      start() {}, stop() {},
      subscribe(next) { listener = next; return () => { listener = null; }; },
    },
    controller: {
      reserveInbound() {
        reserveCount += 1;
        if (interlocked) throw Object.assign(new Error('busy'), { code: 'operation_busy' });
        interlocked = true;
      },
      reportInbound(_operation, observation) {
        reports.push(observation);
        if (observation.state === 'ended') interlocked = false;
      },
    },
    phoneAutomation: {
      async answerInbound() { return { ok: false, state: 'idle', code: 'phone_connection_timeout' }; },
      async observeInbound() { return { ok: false, state: 'unknown', code: 'unavailable' }; },
      async hangup() { hangupCount += 1; return { ok: true, state: 'ended' }; },
    },
    audioRoute: {
      async prepare() { return { input: 'sealed', output: 'sealed' }; },
      async restoreActive() { return true; },
    },
    mediaWindow: { async ensure() {}, destroy() {} },
    auditPath: path.join(directory, 'audit.ndjson'),
  });
  try {
    await runtime.initialize();
    listener({ state: 'idle', sequence: 1 });
    listener({ state: 'incoming', sequence: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    const [first] = runtime.pending();
    assert.ok(first);

    await runtime.reportMediaState({ sessionId: first.campaignId, state: 'media_connected' });
    assert.equal(hangupCount, 1);
    assert.equal(reports.at(-1)?.state, 'ended');
    assert.equal(runtime.state().service, 'watching');

    listener({ state: 'idle', sequence: 3 });
    listener({ state: 'incoming', sequence: 4 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reserveCount, 2);
    assert.ok(runtime.pending()[0], 'the next physical ring is admitted after verified cleanup');
  } finally {
    await runtime.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows inbound watcher accepts a fresh child sequence after restart', async () => {
  const children = [];
  const watcher = createWindowsInboundWatcher({
    platform: 'win32',
    spawn() {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.kill = () => child.emit('exit');
      children.push(child);
      return child;
    },
  });
  const observations = [];
  const unsubscribe = watcher.subscribe((observation) => observations.push(observation));
  try {
    watcher.start();
    children[0].stdout.write('{"state":"idle","sequence":1}\n');
    await new Promise((resolve) => setImmediate(resolve));
    children[0].emit('exit');
    watcher.start();
    children[1].stdout.write('{"state":"idle","sequence":1}\n');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(observations.map(({ state, sequence }) => [state, sequence]), [
      ['idle', 1],
      ['degraded', 2],
      ['idle', 3],
    ]);
  } finally {
    watcher.stop();
    unsubscribe();
  }
});

test('Windows inbound watcher recognizes only the reviewed Phone Link notification toast', () => {
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$NotificationHostProcessNames = @\('ShellExperienceHost', 'ShellHost', 'explorer', 'PhoneExperienceHost'\)/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$IncomingAppName = 'Calls'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$IncomingTitle = 'Incoming Call'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$IncomingSource = 'via Phone Link'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$IncomingAnswerName = 'Accept on PC'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$IncomingMessageName = 'Message'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$IncomingDeclineName = 'Decline'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /System\.Runtime\.WindowsRuntime/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /UserNotificationListener/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneCallManager/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneCallStore/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /Windows\.ApplicationModel\.Calls\.PhoneLine/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function WindowsCallActivity/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /GetAllActivePhoneCalls/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /OperationStatus/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$status -eq 'Talking'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$status -eq 'Held'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$status -eq 'Dialing'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$status -eq 'Incoming'/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /phone_inbound_calls_ambiguous/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /Microsoft\.YourPhone_8wekyb3d8bbwe/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function HasIncomingCallNotificationText/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function HasIncomingCallNotification/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /GetNotificationsAsync/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function FindIncomingCallToast/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /CortexInboundNotificationWindows/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /EnumWindows/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /AutomationElement\]::FromHandle/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function NotificationWindows\(\) \{ return @\(NativeWindowsForProcessIds/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function NormalizedName/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /-replace '\\s\+', ' '/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function RawDescendants/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /TreeWalker\]::RawViewWalker/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$MaxRawTraversalNodes = 1024/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$MaxRawTraversalDepth = 24/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /function SupportsInvoke/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /TryGetCurrentPattern\(\[System\.Windows\.Automation\.InvokePattern\]::Pattern/);
  assert.match(WINDOWS_INBOUND_WATCHER_SCRIPT, /foreach \(\$window in @\(NotificationWindows\)\)/);
  const toastStart = WINDOWS_INBOUND_WATCHER_SCRIPT.indexOf('function RawDescendants($root)');
  const toastEnd = WINDOWS_INBOUND_WATCHER_SCRIPT.indexOf('\nfunction HasDuration', toastStart);
  const toastBody = WINDOWS_INBOUND_WATCHER_SCRIPT.slice(toastStart, toastEnd);
  assert.doesNotMatch(toastBody, /ControlViewWalker|ControlType\]::Button/);
  assert.doesNotMatch(WINDOWS_INBOUND_WATCHER_SCRIPT, /\$AnswerIds|\$DeclineIds|Answer call/);
});

test('Windows inbound runtime does not watch until audio readiness passes', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-readiness-'));
  let starts = 0;
  const runtime = createWindowsInboundRuntime({
    platform: 'win32',
    stateStore: { read: () => ({ enabled: true }), write() {}, wasCorrupt: () => false },
    watcher: { start() { starts += 1; }, stop() {}, subscribe() { return () => {}; } },
    controller: { reserveInbound() {}, reportInbound() {} },
    phoneAutomation: { async answerInbound() {}, async observeInbound() { return { ok: false, state: 'unknown', code: 'unavailable' }; }, async hangup() {} },
    audioRoute: { async prepare() {}, async restoreActive() { return true; } },
    mediaWindow: { async ensure() {}, destroy() {} },
    readinessProbe: async () => ({ ready: false, code: 'windows_call_audio_engine_setup_failed' }),
    auditPath: path.join(directory, 'audit.ndjson'),
  });
  try {
    const state = await runtime.initialize();
    assert.equal(starts, 0);
    assert.equal(state.service, 'enabled_not_ready');
    assert.equal(state.blockerCode, 'windows_call_audio_engine_setup_failed');
  } finally {
    await runtime.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows inbound persisted authority defaults off and recovers corrupt state off', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-state-'));
  const filePath = path.join(directory, 'inbound.json');
  const store = createWindowsInboundStateStore({ filePath, now: () => NOW });
  try {
    assert.equal(store.read().enabled, false);
    assert.equal(store.wasCorrupt(), false);
    assert.equal(store.write(true).enabled, true);
    assert.equal(store.read().enabled, true);
    fs.writeFileSync(filePath, '{"version":999,"enabled":true}\n');
    assert.equal(store.read().enabled, false);
    assert.equal(store.wasCorrupt(), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

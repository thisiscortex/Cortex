'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
  validateAdapterContract,
  validateAdapterObservation,
} = require('./local-concierge-protocol');
const { createLocalConciergeCallController } = require('./local-concierge-main');
const {
  MACOS_CONTINUITY_CAPABILITY_AAD,
  MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT,
  MACOS_PHONE_APP_PATHS,
  LocalConciergeMacosAdapterError,
  sealMacosContinuityDialCapability,
  createMacosContinuityAssistedAdapter,
} = require('./local-concierge-macos');
const { createMacosPhoneAutomationRunner } = require('./local-concierge-phone-automation');

const NOW = Date.parse('2026-08-13T00:00:00.000Z');
const CAPABILITY_KEY = Buffer.alloc(32, 7).toString('base64url');
const PHONE = '+84901234567';
const OPERATION = Object.freeze({
  operationId: 'operation-macos-handoff-001',
  campaignId: 'campaign-macos-handoff-001',
  attemptId: 'attempt-macos-handoff-001',
  candidateId: 'candidate-macos-handoff-001',
});
const READY_MEDIA_PREFLIGHT = async () => ({ ready: true, phase: 'ready' });
const READY_WIFI = async () => ({ ready: true });

function payload(overrides = {}) {
  return {
    ...OPERATION,
    phone: PHONE,
    expiresAt: new Date(NOW + 60_000).toISOString(),
    nonce: Buffer.alloc(24, 9).toString('base64url'),
    ...overrides,
  };
}

function seal(input = {}) {
  return sealMacosContinuityDialCapability({
    capabilityKey: CAPABILITY_KEY,
    payload: payload(input.payload),
    randomBytes: () => Buffer.alloc(12, 4),
  });
}

function fakeFs(installed = true) {
  const calls = [];
  return {
    calls,
    existsSync(target) {
      calls.push(target);
      return installed && target === MACOS_PHONE_APP_PATHS[0];
    },
  };
}

function fakeSystemAudioRoute() {
  let lease = null;
  return {
    async probe() { return { inputAvailable: true, outputAvailable: true }; },
    async prepare() { lease = {}; return lease; },
    async restore(candidate) { if (candidate === lease) lease = null; },
    async restoreActive() { lease = null; },
  };
}

function command(dialCapability, report = () => undefined, overrides = {}) {
  return {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    operation: OPERATION,
    dialCapability,
    action: 'manual_external_handoff',
    report,
    ...overrides,
  };
}

function expectCode(action, code) {
  return assert.rejects(
    action,
    (error) => error instanceof LocalConciergeMacosAdapterError && error.code === code,
  );
}

function independentlyDecrypt(token) {
  const [version, ivText, ciphertextText, tagText] = token.split('.');
  assert.equal(version, 'v1');
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(CAPABILITY_KEY, 'base64url'), Buffer.from(ivText, 'base64url'));
  decipher.setAAD(Buffer.from('cortex.local-concierge.macos-continuity.v1', 'utf8'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64url')),
    decipher.final(),
  ]).toString('utf8'));
}

test('seals the documented AES-256-GCM capability format with fixed scope and AAD', () => {
  const token = seal();
  const segments = token.split('.');
  assert.deepEqual(segments.map((_, index) => index), [0, 1, 2, 3]);
  assert.equal(segments[0], MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT.version);
  assert.equal(Buffer.from(segments[1], 'base64url').length, MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT.ivBytes);
  assert.equal(Buffer.from(segments[3], 'base64url').length, MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT.tagBytes);
  assert.equal(MACOS_CONTINUITY_CAPABILITY_AAD, 'cortex.local-concierge.macos-continuity.v1');
  assert.deepEqual(independentlyDecrypt(token), payload());
  assert.equal(token.includes(PHONE), false, 'the opaque capability must not carry a visible target');
});

test('Phone.app probe is injected/conservative and satisfies the native adapter contract without ordinary dial readiness', async () => {
  const fs = fakeFs(true);
  const opened = [];
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs,
    platform: 'darwin',
    now: () => NOW,
    openExternal: async (...args) => { opened.push(args); },
  });
  assert.deepEqual(validateAdapterContract(adapter), {
    valid: true,
    adapterId: 'macos-phone-continuity-assisted-handoff-v1',
  });
  const readiness = await adapter.probe();
  assert.equal(readiness.supportLevel, 'assisted');
  assert.equal(readiness.dialMode, 'disabled', 'manual handoff must not advertise an ordinary assisted dial path');
  assert.equal(readiness.currentCall, 'unknown');
  assert.deepEqual(readiness.rows, [
    { key: 'supported_os', status: 'pass' },
    { key: 'adapter_contract', status: 'pass' },
    { key: 'call_app', status: 'pass' },
  ]);
  assert.deepEqual(fs.calls, [MACOS_PHONE_APP_PATHS[0]]);
  assert.equal(JSON.stringify(readiness).includes(PHONE), false);

  assert.deepEqual(await adapter.dial(command(seal())), {
    state: 'blocked',
    evidenceKind: 'adapter_blocked',
    blocker: { code: 'policy_disabled', action: 'contact_support' },
  });
  assert.deepEqual(await adapter.hangup({}), {
    state: 'blocked',
    evidenceKind: 'adapter_blocked',
    blocker: { code: 'policy_disabled', action: 'contact_support' },
  });
  assert.deepEqual(opened, [], 'ordinary dial/hangup must never invoke an external call surface');
});

test('inbound caller-ended confirmation restores the route without an End Call action', async () => {
  const calls = [];
  const phoneAutomation = {
    async probe() { return { ok: true, keypad: true, inputAvailable: true, outputAvailable: true, currentCall: 'idle' }; },
    async dial() { throw new Error('dial must not run for inbound release'); },
    async monitor() { throw new Error('monitor must not run for inbound release'); },
    async answer() {
      calls.push('answer');
      return { ok: true, state: 'connected' };
    },
    monitorEnd({ signal }) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('monitor cancelled')), { once: true });
      });
    },
    async release() {
      calls.push('release');
      return { ok: true, state: 'ended' };
    },
    async hangup() {
      calls.push('hangup');
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });

  assert.equal((await controller.answer(OPERATION)).state, 'connected');
  const released = await controller.releaseInbound(OPERATION);
  assert.equal(released.state, 'ended');
  assert.deepEqual(calls, ['answer', 'release']);
});

test('one explicit handoff decrypts one exact target, reports only external handoff, and invokes exact tel URI once', async () => {
  const fs = fakeFs(true);
  const opened = [];
  const reports = [];
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs,
    platform: 'darwin',
    now: () => NOW,
    openExternal: async (...args) => { opened.push(args); },
  });
  const result = await adapter.handoff(command(seal(), (value) => reports.push(value)));
  assert.deepEqual(result, { state: 'handoff_dispatched', evidenceKind: 'external_handoff_requested' });
  assert.deepEqual(validateAdapterObservation(result), result);
  assert.deepEqual(reports, [result]);
  assert.deepEqual(opened, [[`tel:${PHONE}`]], 'the adapter may send exactly one strict tel URI to Electron shell');
  assert.equal(JSON.stringify(result).includes(PHONE), false);
});

test('rejects invalid, expired, tampered, replayed, and cross-scope capabilities without opening a target', async () => {
  const fs = fakeFs(true);
  const opened = [];
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs,
    platform: 'darwin',
    now: () => NOW,
    openExternal: async (...args) => { opened.push(args); },
  });

  const token = seal();
  await expectCode(
    () => adapter.handoff(command(token, () => undefined, {
      operation: { ...OPERATION, candidateId: 'candidate-macos-handoff-002' },
    })),
    'macos_capability_scope_invalid',
  );
  await expectCode(
    () => adapter.handoff(command(seal({ payload: { expiresAt: new Date(NOW - 1).toISOString() } }))),
    'macos_capability_expired',
  );
  const parts = token.split('.');
  parts[2] = `${parts[2].slice(0, -1)}${parts[2].endsWith('A') ? 'B' : 'A'}`;
  await expectCode(() => adapter.handoff(command(parts.join('.'))), 'macos_capability_invalid');

  const replayToken = seal({ payload: { nonce: Buffer.alloc(24, 6).toString('base64url') } });
  await adapter.handoff(command(replayToken));
  await expectCode(() => adapter.handoff(command(replayToken)), 'macos_capability_replayed');
  assert.deepEqual(opened, [[`tel:${PHONE}`]], 'only the first valid single-use handoff may reach shell');
});

test('missing Phone.app or non-macOS returns a bounded blocker before any target decryption or external launch', async () => {
  for (const input of [
    { platform: 'darwin', installed: false, code: 'native_app_not_ready' },
    { platform: 'linux', installed: true, code: 'unsupported_platform' },
  ]) {
    const fs = fakeFs(input.installed);
    const opened = [];
    const adapter = createMacosContinuityAssistedAdapter({
      capabilityKey: CAPABILITY_KEY,
      fs,
      platform: input.platform,
      now: () => NOW,
      openExternal: async (...args) => { opened.push(args); },
    });
    const result = await adapter.handoff(command('v1.not-a-valid-capability.token.tag'));
    assert.deepEqual(result, {
      state: 'blocked',
      evidenceKind: 'adapter_blocked',
      blocker: { code: input.code, action: 'contact_support' },
    });
    assert.deepEqual(opened, []);
  }
});

test('integrates with the controller handoff path while making no dial/ringing/connected claim', async () => {
  const fs = fakeFs(true);
  const opened = [];
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs,
    platform: 'darwin',
    now: () => NOW,
    openExternal: async (...args) => { opened.push(args); },
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
  });
  const events = [];
  controller.subscribe((event) => events.push(event));

  const result = await controller.handoff({ ...OPERATION, dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 5).toString('base64url') } }) });
  assert.equal(result.state, 'handoff_dispatched');
  assert.equal(result.active, false);
  assert.equal(result.blocksNewCalls, false);
  assert.deepEqual(events.map((event) => [event.state, event.evidenceKind]), [
    ['preparing', 'controller_started'],
    ['handoff_dispatched', 'external_handoff_requested'],
  ]);
  assert.equal(events.some((event) => ['awaiting_user_dial', 'dialing', 'ringing', 'connected'].includes(event.state)), false);
  assert.deepEqual(opened, [[`tel:${PHONE}`]]);
});

test('automated readiness requires a fresh renderer media proof before Phone probe, target open, or dial mutation', async () => {
  let mediaCount = 0;
  let phoneProbeCount = 0;
  let phoneDialCount = 0;
  const phoneAutomation = {
    async probe() {
      phoneProbeCount += 1;
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial() { phoneDialCount += 1; return { ok: true, state: 'dialing' }; },
    async monitor() { return { ok: true, state: 'ended' }; },
    async monitorEnd() { return { ok: true, state: 'ended' }; },
    async hangup() { return { ok: true, state: 'ended' }; },
  };
  const wifiBlocked = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: async () => ({ ready: false }),
    phoneAutomation,
    mediaPreflight: async () => {
      mediaCount += 1;
      return { ready: true, phase: 'ready' };
    },
  });
  const noWifi = await wifiBlocked.probe();
  assert.deepEqual(noWifi.rows.find((row) => row.key === 'connectivity'), {
    key: 'connectivity',
    status: 'fail',
    blocker: { code: 'connectivity_unavailable', action: 'restore_connectivity' },
  });
  assert.equal(mediaCount, 0, 'Wi-Fi must be proven before Chromium media is touched');
  assert.equal(phoneProbeCount, 0, 'Wi-Fi must be proven before Phone is activated');

  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: async () => {
      mediaCount += 1;
      return mediaCount === 1
        ? { ready: false, phase: 'capture' }
        : { ready: true, phase: 'ready' };
    },
  });

  const blocked = await adapter.probe();
  assert.equal(blocked.rows.length, 15, 'media failure must preserve the fixed readiness row set');
  assert.deepEqual(blocked.rows.find((row) => row.key === 'capture'), {
    key: 'capture',
    status: 'fail',
    blocker: { code: 'audio_route_unavailable', action: 'retry_later' },
  });
  assert.equal(phoneProbeCount, 0, 'Phone must not activate when the renderer proof is not ready');

  const silentLoopback = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: async () => ({ ready: false, phase: 'signal' }),
  });
  const silent = await silentLoopback.probe();
  assert.equal(silent.rows.find((row) => row.key === 'microphone')?.status, 'pass');
  assert.equal(silent.rows.find((row) => row.key === 'output')?.status, 'pass');
  assert.equal(silent.rows.find((row) => row.key === 'capture')?.status, 'pass');
  assert.deepEqual(silent.rows.find((row) => row.key === 'audio_route'), {
    key: 'audio_route',
    status: 'fail',
    blocker: { code: 'audio_route_unavailable', action: 'retry_later' },
  });
  assert.equal(phoneProbeCount, 0, 'a silent virtual loopback must not activate Phone');

  const ready = await adapter.probe();
  assert.equal(ready.rows.find((row) => row.key === 'audio_route')?.status, 'pass');
  assert.equal(mediaCount, 2, 'a later readiness must rerun rather than reuse the failure');
  assert.equal(phoneProbeCount, 1);

  const alwaysBlocked = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: async () => ({ ready: false, phase: 'renderer' }),
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter: alwaysBlocked,
    compatibilityPolicy: () => true,
  });
  const result = await controller.dial({
    ...OPERATION,
    // Deliberately not a sealed capability: blocked readiness must prevent
    // the adapter from opening/decrypting any target-bearing capability.
    dialCapability: 'not-a-sealed-target',
  });
  assert.equal(result.state, 'blocked');
  assert.equal(result.active, false);
  assert.equal(phoneDialCount, 0);
});

test('readiness launches Phone immediately, before Wi-Fi or media preflight gate the rest of the check', async () => {
  let ensureAppOpenCount = 0;
  let wifiCount = 0;
  let mediaCount = 0;
  const order = [];
  const phoneAutomation = {
    ensureAppOpen: async () => {
      ensureAppOpenCount += 1;
      // A real fresh launch settles for a moment before resolving. Mirror
      // that delay here so a caller that (incorrectly) fired this in the
      // background instead of awaiting it would observe wifiReadiness()
      // starting first -- this delay is what makes that ordering bug
      // observable instead of passing by coincidence.
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push('ensureAppOpen');
      return true;
    },
    async probe() {
      return { ok: true, keypad: true, inputAvailable: true, outputAvailable: true, currentCall: 'idle' };
    },
    async dial() { return { ok: true, state: 'dialing' }; },
    async monitor() { return { ok: true, state: 'ended' }; },
    async monitorEnd() { return { ok: true, state: 'ended' }; },
    async hangup() { return { ok: true, state: 'ended' }; },
  };
  const wifiBlocked = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: async () => { wifiCount += 1; order.push('wifiReadiness'); return { ready: false }; },
    phoneAutomation,
    mediaPreflight: async () => { mediaCount += 1; return { ready: true, phase: 'ready' }; },
  });
  const noWifi = await wifiBlocked.probe();
  assert.equal(noWifi.rows.find((row) => row.key === 'connectivity')?.status, 'fail');
  // A cold Phone previously only started launching once Wi-Fi AND media
  // preflight both already passed, inside phoneAutomation.probe(). A slow or
  // failing gate meant Phone never even started -- await ensureAppOpen
  // before either gate runs, so Phone gets the maximum possible head start
  // and is given its settle delay before anything else proceeds.
  assert.equal(ensureAppOpenCount, 1, 'Phone must start launching even when Wi-Fi blocks the rest of readiness');
  assert.equal(wifiCount, 1);
  assert.equal(mediaCount, 0, 'Wi-Fi must still be proven before Chromium media is touched');
  assert.deepEqual(order, ['ensureAppOpen', 'wifiReadiness'],
    'ensureAppOpen must be awaited to completion before Wi-Fi readiness runs, not merely fired in the background');

  // ensureAppOpen is fire-and-forget and best-effort: a rejection must never
  // fail or block the rest of readiness.
  const rejecting = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation: {
      ...phoneAutomation,
      ensureAppOpen: async () => { throw new Error('launch failed'); },
    },
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const ready = await rejecting.probe();
  assert.equal(ready.rows.find((row) => row.key === 'automation')?.status, 'pass');
});

test('a probe that fails to run at all is reported as native_app_not_ready, never as missing Accessibility permission or audio routes', async () => {
  const phoneAutomation = {
    // A timeout, crash, or any other automation error surfaces here as a
    // rejection -- the caller never learns *why* the probe did not
    // complete, only that it did not.
    async probe() { throw new Error('phone_automation_timeout_keypad'); },
    async dial() { throw new Error('must not dial without readiness'); },
    async monitor() { throw new Error('must not monitor without readiness'); },
    async monitorEnd() { throw new Error('must not monitor without readiness'); },
    async hangup() { throw new Error('must not hang up without readiness'); },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('external launch must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: async () => ({ ready: true, phase: 'ready' }),
  });
  const readiness = await adapter.probe();
  assert.deepEqual(readiness.rows.find((row) => row.key === 'call_app'), { key: 'call_app', status: 'pass' });
  assert.deepEqual(readiness.rows.find((row) => row.key === 'automation'), {
    key: 'automation',
    status: 'fail',
    blocker: { code: 'native_app_not_ready', action: 'retry_later' },
  });
  assert.deepEqual(readiness.rows.find((row) => row.key === 'microphone'), {
    key: 'microphone',
    status: 'fail',
    blocker: { code: 'native_app_not_ready', action: 'retry_later' },
  });
  assert.deepEqual(readiness.rows.find((row) => row.key === 'output'), {
    key: 'output',
    status: 'fail',
    blocker: { code: 'native_app_not_ready', action: 'retry_later' },
  });
});

test('automated Phone path dials the sealed target, observes connection, and verifies exact hangup without exposing the number', async () => {
  const fs = fakeFs(true);
  const calls = [];
  let resolveMonitor;
  const phoneAutomation = {
    async probe() {
      calls.push(['probe']);
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial(phone) {
      calls.push(['dial', phone]);
      return { ok: true, state: 'dialing' };
    },
    monitor() {
      calls.push(['monitor']);
      return new Promise((resolve) => { resolveMonitor = resolve; });
    },
    monitorEnd({ signal }) {
      calls.push(['monitorEnd']);
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('end monitor cancelled')), { once: true });
      });
    },
    async hangup() {
      calls.push(['hangup']);
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs,
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('manual handoff must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  assert.deepEqual(validateAdapterContract(adapter), {
    valid: true,
    adapterId: 'macos-phone-accessibility-automated-dev-v1',
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: ({ adapterId, tuple }) => (
      adapterId === 'macos-phone-accessibility-automated-dev-v1'
      && tuple.platform === 'darwin'
      && tuple.appBuild === 'phone-automation-dev-v1'
    ),
  });
  const publicEvents = [];
  controller.subscribe((event) => publicEvents.push(event));
  const dialed = await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 11).toString('base64url') } }),
  });
  assert.equal(dialed.state, 'dialing');
  assert.equal(dialed.active, true);
  assert.deepEqual(calls.slice(0, 3), [['probe'], ['dial', PHONE], ['monitor']]);
  resolveMonitor({ ok: true, state: 'connected' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.status().state, 'connected');

  const ended = await controller.hangup({ ...OPERATION, reason: 'user_stop' });
  assert.equal(ended.state, 'ended');
  assert.equal(ended.active, false);
  assert.deepEqual(calls.at(-1), ['hangup']);
  assert.equal(JSON.stringify({ dialed, ended, publicEvents }).includes(PHONE), false);
  assert.deepEqual(publicEvents.map((event) => event.state), [
    'preparing',
    'dialing',
    'connected',
    'ending',
    'ended',
  ]);
});

test('automated tel dialing prepares exact audio first and waits for observed connection before lifecycle proof', async () => {
  const calls = [];
  const opened = [];
  let resolveMonitor;
  const phoneAutomation = {
    async probe() {
      calls.push(['probe']);
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async prepareForExternalDial() {
      calls.push(['prepare']);
      return { ok: true, state: 'ready' };
    },
    async dial() {
      calls.push(['keypad']);
      throw new Error('the Keypad fallback must not run after a successful tel request');
    },
    monitor() {
      calls.push(['monitor']);
      return new Promise((resolve) => { resolveMonitor = resolve; });
    },
    monitorEnd({ signal }) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('end monitor cancelled')), { once: true });
      });
    },
    async hangup() {
      calls.push(['hangup']);
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async (uri) => { opened.push(uri); },
    automatedPhoneEnabled: true,
    automatedDialStrategy: 'tel',
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });
  const events = [];
  controller.subscribe((event) => events.push(event));

  const dialed = await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 31).toString('base64url') } }),
  });
  assert.equal(dialed.state, 'dialing');
  assert.deepEqual(calls, [['probe'], ['prepare'], ['monitor']]);
  assert.deepEqual(opened, [`tel:${PHONE}`]);
  assert.equal(events.some((event) => event.state === 'connected'), false,
    'a resolved OS URL request is never connection evidence');

  resolveMonitor({ ok: true, state: 'connected' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.status().state, 'connected');
  assert.equal(JSON.stringify({ dialed, events }).includes(PHONE), false);

  const ended = await controller.hangup({ ...OPERATION, reason: 'cleanup' });
  assert.equal(ended.state, 'ended');
  assert.equal(calls.some(([name]) => name === 'keypad'), false);
});

test('a rejected automatic tel request remains interlocked and never retries through Keypad', async () => {
  let keypadCalls = 0;
  let hangupCalls = 0;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async prepareForExternalDial() { return { ok: true, state: 'ready' }; },
    async dial() { keypadCalls += 1; return { ok: true, state: 'dialing' }; },
    async monitor() { throw new Error('monitor must not start after a rejected handoff'); },
    async monitorEnd() { throw new Error('end monitor must not start after a rejected handoff'); },
    async hangup() {
      hangupCalls += 1;
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('OS handoff failed after an ambiguous boundary'); },
    automatedPhoneEnabled: true,
    automatedDialStrategy: 'tel',
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });

  const result = await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 32).toString('base64url') } }),
  });
  assert.equal(result.state, 'unknown');
  assert.equal(result.active, true);
  assert.equal(keypadCalls, 0);
  assert.equal(hangupCalls, 0);

  const ended = await controller.hangup({ ...OPERATION, reason: 'cleanup' });
  assert.equal(ended.state, 'ended');
  assert.equal(hangupCalls, 1);
  assert.equal(keypadCalls, 0);
});

test('automated Phone monitor owns the call through verified end and releases the next operation', async () => {
  const calls = [];
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial() { calls.push(['dial']); return { ok: true, state: 'dialing' }; },
    async monitor() { calls.push(['monitor']); return { ok: true, state: 'connected' }; },
    async monitorEnd() { calls.push(['monitorEnd']); return { ok: true, state: 'ended' }; },
    async hangup() { throw new Error('natural call end must not press hangup'); },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });
  const events = [];
  controller.subscribe((event) => events.push(event.state));
  const started = await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 21).toString('base64url') } }),
  });
  assert.equal(started.state, 'dialing');
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [['dial'], ['monitor'], ['monitorEnd']]);
  assert.deepEqual(events, ['preparing', 'dialing', 'connected', 'ended']);
  assert.equal(controller.status().state, 'idle');
  assert.equal(controller.status().active, false);
  assert.equal(controller.status().blocksNewCalls, false);
});

test('controller dispose awaits Phone automation disposal and restores its active audio lease', async () => {
  let leaseActive = false;
  let disposed = false;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial() { leaseActive = true; return { ok: true, state: 'dialing' }; },
    monitor({ signal }) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('monitor cancelled')), { once: true });
      });
    },
    async monitorEnd() { throw new Error('connection was not observed'); },
    async hangup() { return { ok: false, code: 'phone_hangup_unverified' }; },
    async dispose() {
      await new Promise((resolve) => setImmediate(resolve));
      leaseActive = false;
      disposed = true;
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });
  await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 22).toString('base64url') } }),
  });
  assert.equal(leaseActive, true);
  await controller.dispose();
  assert.equal(disposed, true);
  assert.equal(leaseActive, false);
});

test('automated Phone dial failure keeps exact cleanup scope, proves idle, and releases the next operation', async () => {
  const fs = fakeFs(true);
  const calls = [];
  let dialCount = 0;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial(phone) {
      calls.push(['dial', phone]);
      dialCount += 1;
      return dialCount === 1
        ? { ok: false, code: 'phone_target_not_found' }
        : { ok: true, state: 'dialing' };
    },
    monitor({ signal }) {
      calls.push(['monitor']);
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('monitor cancelled')), { once: true });
      });
    },
    async monitorEnd() { throw new Error('end monitor must not start before connection'); },
    async hangup() {
      calls.push(['hangup']);
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs,
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => { throw new Error('manual handoff must remain unused'); },
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });

  const failed = await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 12).toString('base64url') } }),
  });
  assert.equal(failed.state, 'unknown');
  assert.equal(failed.active, true);
  assert.equal(failed.blocksNewCalls, true);
  assert.deepEqual(failed.blocker, { code: 'adapter_dial_failed', action: 'take_over' });

  const cleaned = await controller.hangup({ ...OPERATION, reason: 'cleanup' });
  assert.equal(cleaned.state, 'ended');
  assert.equal(cleaned.active, false);
  assert.equal(cleaned.blocksNewCalls, false);
  assert.deepEqual(calls.slice(0, 2), [['dial', PHONE], ['hangup']]);

  const nextOperation = {
    operationId: 'operation-macos-handoff-002',
    campaignId: 'campaign-macos-handoff-002',
    attemptId: 'attempt-macos-handoff-002',
    candidateId: 'candidate-macos-handoff-002',
  };
  const next = await controller.dial({
    ...nextOperation,
    dialCapability: seal({
      payload: {
        ...nextOperation,
        nonce: Buffer.alloc(24, 13).toString('base64url'),
      },
    }),
  });
  assert.equal(next.state, 'dialing');
  assert.equal(next.active, true);
  const nextEnded = await controller.hangup({ ...nextOperation, reason: 'cleanup' });
  assert.equal(nextEnded.state, 'ended');
  assert.equal(nextEnded.active, false);
});

test('concurrent cleanup cancels an in-flight Phone dial before accepting idle evidence', async () => {
  let resolveDialStarted;
  const dialStarted = new Promise((resolve) => { resolveDialStarted = resolve; });
  let dialWasAborted = false;
  let hangupCount = 0;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    dial(phone, { signal }) {
      assert.equal(phone, PHONE);
      resolveDialStarted();
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          dialWasAborted = true;
          reject(new Error('dial cancelled'));
        }, { once: true });
      });
    },
    async monitor() { throw new Error('monitor must not start after concurrent cleanup'); },
    async monitorEnd() { throw new Error('end monitor must not start after concurrent cleanup'); },
    async hangup() {
      hangupCount += 1;
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });
  const pendingDial = controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 15).toString('base64url') } }),
  });
  await dialStarted;
  const cleanup = await controller.hangup({ ...OPERATION, reason: 'cleanup' });
  const dialResult = await pendingDial;
  assert.equal(dialWasAborted, true);
  assert.equal(hangupCount, 1);
  assert.equal(cleanup.state, 'ended');
  assert.equal(cleanup.active, false);
  assert.equal(dialResult.state, 'ended');
});

test('cleanup drains a late dial result before hangup and never starts a late monitor', async () => {
  let resolveDialStarted;
  const dialStarted = new Promise((resolve) => { resolveDialStarted = resolve; });
  let resolveDial;
  let monitorCount = 0;
  let hangupCount = 0;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    dial(phone) {
      assert.equal(phone, PHONE);
      resolveDialStarted();
      // Deliberately ignore AbortSignal to model an OS child whose final
      // result races termination. The adapter must still drain it before
      // proving idle and must not start monitor from its late success.
      return new Promise((resolve) => { resolveDial = resolve; });
    },
    async monitor() {
      monitorCount += 1;
      return { ok: true, state: 'connected' };
    },
    async monitorEnd() {
      throw new Error('end monitor must not start after concurrent cleanup');
    },
    async hangup() {
      hangupCount += 1;
      return { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });
  const pendingDial = controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 16).toString('base64url') } }),
  });
  await dialStarted;
  const cleanup = controller.hangup({ ...OPERATION, reason: 'cleanup' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(hangupCount, 0, 'idle verification must wait for the old dial child to settle');

  resolveDial({ ok: true, state: 'dialing' });
  await Promise.all([pendingDial, cleanup]);
  assert.equal(monitorCount, 0, 'a cancelled dial result must not create a late monitor');
  assert.equal(hangupCount, 1);
  assert.equal(controller.status().state, 'idle');
});

test('automated Phone monitor and hangup failures stay validly interlocked until idle is observed', async () => {
  let hangupCount = 0;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial() { return { ok: true, state: 'dialing' }; },
    async monitor() { return { ok: false, code: 'phone_connection_timeout' }; },
    async monitorEnd() { throw new Error('end monitor must not start without connection'); },
    async hangup() {
      hangupCount += 1;
      return hangupCount === 1
        ? { ok: false, code: 'phone_hangup_control_missing' }
        : { ok: true, state: 'ended' };
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });
  await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 14).toString('base64url') } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.status().state, 'unknown');
  assert.deepEqual(controller.status().blocker, { code: 'adapter_state_unknown', action: 'take_over' });

  const firstCleanup = await controller.hangup({ ...OPERATION, reason: 'cleanup' });
  assert.equal(firstCleanup.state, 'unknown');
  assert.equal(firstCleanup.active, true);
  assert.deepEqual(firstCleanup.blocker, { code: 'hangup_unverified', action: 'take_over' });

  const secondCleanup = await controller.hangup({ ...OPERATION, reason: 'cleanup' });
  assert.equal(secondCleanup.state, 'ended');
  assert.equal(secondCleanup.active, false);
});

test('stale reconciliation observes stable Phone idle without hangup or redial', async () => {
  let dialCount = 0;
  let reconcileCount = 0;
  let hangupCount = 0;
  const phoneAutomation = {
    async probe() {
      return {
        ok: true,
        keypad: true,
        inputAvailable: true,
        outputAvailable: true,
        currentCall: 'idle',
      };
    },
    async dial() { dialCount += 1; return { ok: true, state: 'dialing' }; },
    async monitor() { return { ok: false, code: 'phone_connection_timeout' }; },
    async monitorEnd() { throw new Error('end monitor must not start without connection'); },
    async reconcileIdle() {
      reconcileCount += 1;
      return { ok: true, state: 'ended' };
    },
    async hangup() {
      hangupCount += 1;
      throw new Error('reconciliation must not press End Call');
    },
  };
  const adapter = createMacosContinuityAssistedAdapter({
    capabilityKey: CAPABILITY_KEY,
    fs: fakeFs(true),
    platform: 'darwin',
    now: () => NOW,
    openExternal: async () => undefined,
    automatedPhoneEnabled: true,
    wifiReadiness: READY_WIFI,
    phoneAutomation,
    mediaPreflight: READY_MEDIA_PREFLIGHT,
  });
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    now: () => NOW,
    adapter,
    compatibilityPolicy: () => true,
  });

  await controller.dial({
    ...OPERATION,
    dialCapability: seal({ payload: { nonce: Buffer.alloc(24, 24).toString('base64url') } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.status().state, 'unknown');

  const reconciled = await controller.reconcile(OPERATION);
  assert.equal(reconciled.state, 'ended');
  assert.equal(reconciled.active, false);
  assert.equal(reconciled.blocksNewCalls, false);
  assert.equal(reconcileCount, 1);
  assert.equal(hangupCount, 0);
  assert.equal(dialCount, 1, 'reconciliation must never redial');
});

test('Phone automation verifies both system-setting routes before it can press the direct Keypad Call control', async () => {
  let source = '';
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    child.stdin.on('data', (chunk) => { source += String(chunk); });
    child.stdin.once('finish', () => {
      process.nextTick(() => {
        child.stdout.write(JSON.stringify({ ok: false, code: 'phone_keypad_surface_unavailable' }));
        child.stdout.end();
        child.stderr.end();
        child.emit('exit', 0);
      });
    });
    return child;
  };
  const runner = createMacosPhoneAutomationRunner({
    spawn,
    sourceEnv: {},
    systemAudioRoute: fakeSystemAudioRoute(),
    execFile: (file, args, options, callback) => {
      if (file === '/usr/bin/pgrep') { callback(null, '4242\n'); return; }
      callback(null, '');
    },
  });
  assert.deepEqual(await runner.dial(PHONE), { ok: false, code: 'phone_keypad_surface_unavailable' });
  const routeSelection = source.indexOf('verifySystemAudioRoute(process);');
  const callPress = source.indexOf('if (!call || !pressExactAXPress(call))');
  assert.ok(routeSelection > 0, 'the fixed system-setting route must be verified');
  assert.ok(callPress > routeSelection, 'the call control must not be pressed before route verification succeeds');
  assert.ok(source.includes('Date.now() - idleSince >= 3000'), 'hangup must require a continuous idle observation');
  assert.ok(source.includes("code: 'phone_hangup_unverified'"), 'unverified idle must fail closed');
});

test('Phone automation cancellation kills the in-flight child before cleanup can proceed', async () => {
  let killed = false;
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => { killed = true; return true; };
    return child;
  };
  const runner = createMacosPhoneAutomationRunner({
    spawn,
    sourceEnv: {},
    systemAudioRoute: fakeSystemAudioRoute(),
    execFile: (file, args, options, callback) => {
      if (file === '/usr/bin/pgrep') { callback(null, '4242\n'); return; }
      callback(null, '');
    },
  });
  const controller = new AbortController();
  const pending = runner.dial(PHONE, { signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, (error) => error?.code === 'phone_automation_cancelled');
  assert.equal(killed, true);
});

test('Phone automation preserves only an allowlisted target-free failure stage', async () => {
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    // A real child process drains its own stdin pipe. This fake must too:
    // an unconsumed PassThrough never fires 'finish' for a write past its
    // internal highWaterMark, which the generated JXA program is large
    // enough to exceed.
    child.stdin.resume();
    child.kill = () => true;
    child.stdin.once('finish', () => {
      process.nextTick(() => {
        child.stderr.write('private UI text ignored\nCORTEX_PHONE_STAGE:dial_audio\n');
        child.emit('exit', 1);
      });
    });
    return child;
  };
  const runner = createMacosPhoneAutomationRunner({
    spawn,
    sourceEnv: {},
    systemAudioRoute: fakeSystemAudioRoute(),
    execFile: (file, args, options, callback) => {
      if (file === '/usr/bin/pgrep') { callback(null, '4242\n'); return; }
      callback(null, '');
    },
  });
  await assert.rejects(
    runner.dial(PHONE),
    (error) => error?.code === 'phone_automation_failed_dial_audio'
      && !error.message.includes(PHONE)
      && !error.message.includes('private UI text'),
  );
});

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
  LocalConciergeProtocolError,
  validateDialRequest,
  validateAnswerRequest,
  validateHandoffRequest,
  validateHangupRequest,
  validateReconcileRequest,
  validateCallEvent,
  sanitizeReadiness,
  readinessBlocker,
  manualHandoffBlocker,
  createUnsupportedLocalConciergeAdapter,
  validateAdapterContract,
  validateAdapterObservation,
} = require('./local-concierge-protocol');

const scope = Object.freeze({
  operationId: 'operation-12345678',
  campaignId: 'campaign-12345678',
  attemptId: 'attempt-12345678',
  candidateId: 'candidate-12345678',
});
const capability = 'opaque_capability_1234567890';

function assistedRows(currentCall = 'idle') {
  return [
    { key: 'supported_os', status: 'pass' },
    { key: 'adapter_contract', status: 'pass' },
    { key: 'call_app', status: 'pass' },
    { key: 'call_app_onboarding', status: 'pass' },
    { key: 'phone_reachability', status: 'pass' },
    { key: 'connectivity', status: 'pass' },
    currentCall === 'idle'
      ? { key: 'current_call', status: 'pass' }
      : currentCall === 'busy'
        ? { key: 'current_call', status: 'fail', blocker: { code: 'current_call_busy', action: 'end_existing_call' } }
        : { key: 'current_call', status: 'unknown' },
  ];
}

test('native dial protocol allows exactly a capability-bound opaque operation scope', () => {
  assert.deepEqual(
    validateDialRequest({ ...scope, dialCapability: capability }),
    { ...scope, dialCapability: capability },
  );
  assert.deepEqual(
    validateHandoffRequest({ ...scope, dialCapability: capability }),
    { ...scope, dialCapability: capability },
  );
  for (const invalid of [
    { ...scope, dialCapability: capability, phoneNumber: '+84901234567' },
    { ...scope, candidateId: '84901234567', dialCapability: capability },
    { ...scope, operationId: '84-9012-34567', dialCapability: capability },
    { ...scope, dialCapability: capability, purpose: 'reserve a hotel room' },
    { ...scope, dialCapability: capability, url: 'facetime://+84901234567' },
    { ...scope, dialCapability: capability, deviceName: 'WA Bot Mic 2ch' },
    { ...scope, dialCapability: capability, selector: 'AXButton:Dial' },
    { ...scope, dialCapability: '+84901234567' },
  ]) {
    assert.throws(() => validateDialRequest(invalid), LocalConciergeProtocolError);
  }
  assert.deepEqual(
    validateHangupRequest({ ...scope, reason: 'user_stop' }),
    { ...scope, reason: 'user_stop' },
  );
  assert.deepEqual(validateReconcileRequest(scope), scope);
  assert.deepEqual(validateAnswerRequest(scope), scope);
  assert.throws(() => validateReconcileRequest({ ...scope, reason: 'cleanup' }), LocalConciergeProtocolError);
  assert.throws(() => validateReconcileRequest({ ...scope, dialCapability: capability }), LocalConciergeProtocolError);
  assert.throws(() => validateHangupRequest({ ...scope, dialCapability: capability }), LocalConciergeProtocolError);
  assert.throws(() => validateHangupRequest({ ...scope, purpose: 'reservation' }), LocalConciergeProtocolError);
  assert.throws(() => validateHandoffRequest({ ...scope, dialCapability: capability, phoneNumber: '+84901234567' }), LocalConciergeProtocolError);
  assert.throws(() => validateHandoffRequest({ ...scope, dialCapability: capability, url: 'facetime://+84901234567' }), LocalConciergeProtocolError);
  assert.throws(() => validateAnswerRequest({ ...scope, dialCapability: capability }), LocalConciergeProtocolError);
  assert.throws(() => validateAnswerRequest({ ...scope, phoneNumber: '+84901234567' }), LocalConciergeProtocolError);
});

test('native events are bounded, scope-bound, monotonic-shaped and never carry target text', () => {
  const valid = {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    ...scope,
    sequence: 1,
    monotonicMs: 123,
    wallTime: '2026-08-13T00:00:00.000Z',
    state: 'preparing',
    evidenceKind: 'controller_started',
  };
  assert.deepEqual(validateCallEvent(valid), valid);
  assert.deepEqual(validateCallEvent({
    ...valid,
    state: 'handoff_dispatched',
    evidenceKind: 'external_handoff_requested',
  }), {
    ...valid,
    state: 'handoff_dispatched',
    evidenceKind: 'external_handoff_requested',
  });
  for (const invalid of [
    { ...valid, phone: '+84901234567' },
    { ...valid, selectorDump: 'full AX tree' },
    { ...valid, sequence: 0 },
    { ...valid, wallTime: '2026-02-30T00:00:00.000Z' },
    { ...valid, evidenceKind: 'ringing_observed' },
    { ...valid, state: 'blocked', evidenceKind: 'adapter_blocked' },
    { ...valid, state: 'unknown', evidenceKind: 'adapter_error', blocker: { code: 'not_real' } },
  ]) {
    assert.throws(() => validateCallEvent(invalid), LocalConciergeProtocolError);
  }
});

test('ambiguous adapter observations require one bounded blocker', () => {
  assert.throws(() => validateAdapterObservation({
    state: 'unknown',
    evidenceKind: 'adapter_state_unknown',
  }), LocalConciergeProtocolError);
  assert.deepEqual(validateAdapterObservation({
    state: 'unknown',
    evidenceKind: 'adapter_state_unknown',
    blocker: { code: 'adapter_state_unknown', action: 'take_over' },
  }), {
    state: 'unknown',
    evidenceKind: 'adapter_state_unknown',
    blocker: { code: 'adapter_state_unknown', action: 'take_over' },
  });
});

test('readiness is sanitized into fixed evidence rows and unattended fails closed without every proof', () => {
  const assisted = sanitizeReadiness({
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall: 'idle',
    rows: assistedRows(),
    selfTestAgeMs: null,
  }, { adapterId: 'fake-adapter-v1', platform: 'darwin' });
  assert.equal(assisted.readyForAssisted, true);
  assert.equal(assisted.readyForManualHandoff, true);
  assert.equal(assisted.readyForDial, true);
  assert.equal(assisted.rows.length, 15);
  assert.equal(assisted.rows.find((row) => row.key === 'audio_route').status, 'unknown');

  const attemptedUnattended = sanitizeReadiness({
    supportLevel: 'unattended',
    dialMode: 'unattended',
    currentCall: 'idle',
    rows: assistedRows(),
    selfTestAgeMs: 1,
    compatibility: { platform: 'darwin', osBuild: 'macos-15.0', appBuild: 'facetime-1.0' },
  }, { adapterId: 'fake-adapter-v1', platform: 'darwin', compatibilityPolicy: () => true });
  assert.equal(attemptedUnattended.compatibilityAllowlisted, true);
  assert.equal(attemptedUnattended.readyForUnattended, false);
  assert.equal(attemptedUnattended.readyForDial, false);
  assert.equal(readinessBlocker(attemptedUnattended).code, 'readiness_unavailable');

  const windowsAutomated = sanitizeReadiness({
    supportLevel: 'automated',
    dialMode: 'automated',
    currentCall: 'idle',
    rows: [
      ...assistedRows(),
      { key: 'accessibility', status: 'not_applicable' },
      { key: 'automation', status: 'pass' },
      { key: 'microphone', status: 'pass' },
      { key: 'output', status: 'pass' },
      { key: 'capture', status: 'pass' },
      { key: 'audio_route', status: 'pass' },
      { key: 'self_test', status: 'pass' },
      { key: 'compatibility', status: 'pass' },
    ],
    selfTestAgeMs: 0,
    compatibility: { platform: 'win32', osBuild: 'windows-uia-v1', appBuild: 'phone-link-uia-v8' },
  }, { adapterId: 'windows-phone-link-automated-dev-v1', platform: 'win32', compatibilityPolicy: () => true });
  assert.equal(windowsAutomated.compatibilityAllowlisted, true);
  assert.equal(windowsAutomated.readyForAutomated, true, 'Windows accessibility is explicitly not applicable, not a failed proof');
  assert.equal(windowsAutomated.readyForDial, true);
  assert.equal(readinessBlocker(windowsAutomated), null);

  const manualHandoffOnly = sanitizeReadiness({
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall: 'busy',
    rows: [
      { key: 'supported_os', status: 'pass' },
      { key: 'adapter_contract', status: 'pass' },
      { key: 'call_app', status: 'pass' },
      { key: 'call_app_onboarding', status: 'fail' },
      { key: 'phone_reachability', status: 'fail' },
      { key: 'connectivity', status: 'unknown' },
      { key: 'current_call', status: 'fail', blocker: { code: 'current_call_busy', action: 'end_existing_call' } },
    ],
    selfTestAgeMs: null,
  }, { adapterId: 'fake-adapter-v1', platform: 'darwin' });
  assert.equal(manualHandoffOnly.readyForManualHandoff, true, 'manual handoff checks only platform, adapter contract, and app presence');
  assert.equal(manualHandoffOnly.readyForDial, false, 'manual handoff readiness must not weaken actual dial readiness');
  assert.equal(manualHandoffBlocker(manualHandoffOnly), null);
  assert.equal(readinessBlocker(manualHandoffOnly).code, 'current_call_busy');

  assert.throws(() => sanitizeReadiness({
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall: 'idle',
    rows: [...assistedRows(), { key: 'unsafe_device', status: 'pass' }],
  }, { adapterId: 'fake-adapter-v1', platform: 'darwin' }), LocalConciergeProtocolError);
  assert.throws(() => sanitizeReadiness({
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall: 'idle',
    rows: assistedRows(),
    deviceName: 'private virtual microphone',
  }, { adapterId: 'fake-adapter-v1', platform: 'darwin' }), LocalConciergeProtocolError);
});

test('invalid/missing adapters are explicitly unsupported and cannot accidentally become callable', async () => {
  assert.equal(validateAdapterContract({}).valid, false);
  const adapter = createUnsupportedLocalConciergeAdapter();
  assert.equal(validateAdapterContract(adapter).valid, true);
  const readiness = await adapter.probe();
  assert.equal(readiness.supportLevel, 'unsupported');
  assert.equal(readiness.dialMode, 'disabled');
  assert.deepEqual(await adapter.dial(), {
    state: 'blocked',
    evidenceKind: 'adapter_blocked',
    blocker: { code: 'unsupported_adapter', action: 'contact_support' },
  });
});

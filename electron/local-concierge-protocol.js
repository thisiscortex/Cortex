'use strict';

// Pure, Electron-free contract for the local-business-call concierge native
// bridge.  This file deliberately does not know how to launch FaceTime, Phone
// Link, AppleScript, a URL scheme, or an accessibility selector.  A future
// adapter receives an opaque, host-minted dial capability and must resolve the
// pinned target itself.  Keeping that boundary here makes this module safe to
// exercise with fake adapters under `node --test`.

const crypto = require('crypto');

const LOCAL_CONCIERGE_PROTOCOL_VERSION = 1;

const MAX_REQUEST_BYTES = 12 * 1024;
const MAX_EVENT_BYTES = 4 * 1024;
const MAX_READINESS_BYTES = 16 * 1024;
const MAX_ADAPTER_OBSERVATION_BYTES = 2 * 1024;
const MAX_OPAQUE_ID_BYTES = 128;
const MAX_DIAL_CAPABILITY_BYTES = 8 * 1024;
const MAX_COMPLETED_OPERATION_AGE_MS = 60 * 60 * 1000;
const MAX_SELF_TEST_AGE_MS = 31 * 24 * 60 * 60 * 1000;

const CALL_STATES = Object.freeze([
  'idle',
  'preparing',
  // This is deliberately an external-application handoff result, not a
  // telephony lifecycle claim.  It only means the reviewed native adapter
  // asked macOS/Windows to present its manual call surface.
  'handoff_dispatched',
  'awaiting_user_dial',
  'dialing',
  'ringing',
  'connected',
  'ending',
  'ended',
  'blocked',
  'unknown',
]);

const ADAPTER_OBSERVABLE_STATES = Object.freeze(CALL_STATES.filter((state) => state !== 'idle'));
const TERMINAL_CALL_STATES = Object.freeze(['handoff_dispatched', 'ended', 'blocked', 'unknown']);
const DIAL_MODES = Object.freeze(['disabled', 'assisted', 'automated', 'unattended']);
const SUPPORT_LEVELS = Object.freeze(['unsupported', 'assisted', 'automated', 'unattended']);
const CURRENT_CALL_STATES = Object.freeze(['idle', 'busy', 'unknown']);
const READINESS_STATUSES = Object.freeze(['pass', 'fail', 'unknown', 'not_applicable']);

// These rows intentionally describe capability evidence, not user-controllable
// device names or full adapter diagnostics.  New rows are a protocol change:
// unknown fields fail closed rather than silently becoming a new control path.
const READINESS_ROW_KEYS = Object.freeze([
  'supported_os',
  'adapter_contract',
  'call_app',
  'call_app_onboarding',
  'phone_reachability',
  'connectivity',
  'accessibility',
  'automation',
  'microphone',
  'output',
  'capture',
  'audio_route',
  'self_test',
  'current_call',
  'compatibility',
]);

const ASSISTED_REQUIRED_ROWS = Object.freeze([
  'supported_os',
  'adapter_contract',
  'call_app',
  'call_app_onboarding',
  'phone_reachability',
  'connectivity',
  'current_call',
]);

// A manual external handoff must prove only that this host/platform has the
// reviewed adapter and the call application itself.  It intentionally does
// not prove handset reachability, connectivity, onboarding, or current-call
// state, because the user completes the final interaction in that external
// application.  This is not a weaker form of `readyForDial`.
const MANUAL_HANDOFF_REQUIRED_ROWS = Object.freeze([
  'supported_os',
  'adapter_contract',
  'call_app',
]);

// Automatic and unattended dialing deliberately require every listed probe to
// be proven, even if a particular adapter believes one is optional.  An
// adapter that cannot prove a row can still advertise assisted support.
const AUTOMATED_REQUIRED_ROWS = Object.freeze([...READINESS_ROW_KEYS]);

// Windows UI Automation has no macOS Accessibility permission gate. The
// adapter reports that row as not_applicable; that is a satisfied proof only
// for this one explicitly reviewed row, never for audio, connectivity, or
// call-state evidence.
const AUTOMATED_NOT_APPLICABLE_ROWS = Object.freeze(['accessibility']);

const BLOCKER_CODES = Object.freeze([
  'unsupported_platform',
  'unsupported_adapter',
  'adapter_unavailable',
  'adapter_contract_invalid',
  'native_app_not_ready',
  'native_app_onboarding',
  'phone_unreachable',
  'connectivity_unavailable',
  'accessibility_permission_required',
  'automation_permission_required',
  'microphone_permission_required',
  'output_permission_required',
  'capture_permission_required',
  'audio_route_unavailable',
  'audio_route_in_use',
  'windows_call_audio_profile_not_selected',
  'windows_call_audio_engine_dll_missing',
  'windows_call_audio_engine_start_failed',
  'windows_call_audio_engine_login_failed',
  'windows_call_audio_engine_bus_assignment_failed',
  'windows_call_audio_engine_bus_readback_failed',
  'windows_call_audio_engine_probe_failed',
  'windows_call_audio_engine_setup_failed',
  'windows_call_audio_route_missing',
  'windows_call_audio_route_prior_default_missing',
  'windows_call_audio_route_set_failed',
  'windows_call_audio_route_restore_failed',
  'windows_call_audio_route_probe_failed',
  'windows_call_audio_route_unavailable',
  'windows_call_audio_route_unsupported_platform',
  'self_test_required',
  'self_test_stale',
  'current_call_busy',
  'current_call_unknown',
  'compatibility_not_allowlisted',
  'policy_disabled',
  'readiness_unavailable',
  'adapter_dial_failed',
  'inbound_call_not_ringing',
  'answer_unverified',
  'inbound_answer_unsupported',
  'phone_link_window_unavailable',
  'phone_link_focus_failed',
  'phone_link_window_focus_failed',
  'phone_link_keyboard_focus_failed',
  'phone_link_keyboard_control_unavailable',
  'phone_key_input_failed',
  'phone_keypad_digit_failed',
  'phone_accumulator_unavailable',
  'phone_accumulator_clear_failed',
  'phone_accumulator_clear_timeout',
  'phone_accumulator_not_empty',
  'phone_accumulator_update_timeout',
  'phone_accumulator_mismatch',
  'phone_call_button_failed',
  'adapter_handoff_failed',
  'adapter_state_unknown',
  'adapter_observation_invalid',
  'hangup_unverified',
  'controller_disposed',
  'operation_busy',
  'operation_conflict',
]);

const BLOCKER_ACTIONS = Object.freeze([
  'open_settings',
  'complete_onboarding',
  'reconnect_phone',
  'restore_connectivity',
  'run_self_test',
  'end_existing_call',
  'take_over',
  'retry_later',
  'close_audio_apps',
  'contact_support',
]);

const HANGUP_REASONS = Object.freeze([
  'user_stop',
  'campaign_stop',
  'cleanup',
  'user_takeover',
  'app_quit',
  'next_unavailable',
  'adapter_error',
]);

const EVENT_EVIDENCE_BY_STATE = Object.freeze({
  preparing: new Set(['controller_started', 'adapter_prepared']),
  handoff_dispatched: new Set(['external_handoff_requested']),
  awaiting_user_dial: new Set(['user_dial_required']),
  dialing: new Set(['dial_requested']),
  ringing: new Set(['ringing_observed']),
  connected: new Set(['connected_observed']),
  ending: new Set(['hangup_requested', 'ending_observed', 'operator_confirmed_end']),
  ended: new Set(['idle_observed', 'operator_confirmed_end']),
  blocked: new Set(['readiness_blocked', 'adapter_blocked']),
  unknown: new Set(['adapter_state_unknown', 'adapter_error', 'adapter_observation_invalid', 'hangup_unverified']),
});

const ADAPTER_EVIDENCE_BY_STATE = Object.freeze({
  preparing: new Set(['adapter_prepared']),
  handoff_dispatched: new Set(['external_handoff_requested']),
  awaiting_user_dial: new Set(['user_dial_required']),
  dialing: new Set(['dial_requested']),
  ringing: new Set(['ringing_observed']),
  connected: new Set(['connected_observed']),
  ending: new Set(['ending_observed']),
  ended: new Set(['idle_observed', 'operator_confirmed_end']),
  blocked: new Set(['adapter_blocked']),
  unknown: new Set(['adapter_state_unknown']),
});

const TRANSITIONS = Object.freeze({
  idle: new Set(['preparing']),
  preparing: new Set(['handoff_dispatched', 'awaiting_user_dial', 'dialing', 'ringing', 'connected', 'ending', 'ended', 'blocked', 'unknown']),
  handoff_dispatched: new Set(),
  awaiting_user_dial: new Set(['dialing', 'ringing', 'connected', 'ending', 'ended', 'blocked', 'unknown']),
  dialing: new Set(['ringing', 'connected', 'ending', 'ended', 'blocked', 'unknown']),
  ringing: new Set(['connected', 'ending', 'ended', 'blocked', 'unknown']),
  connected: new Set(['ending', 'ended', 'blocked', 'unknown']),
  ending: new Set(['ended', 'blocked', 'unknown']),
  // A deliberate cleanup request is allowed to move an ambiguous operation
  // into `ending`; it remains globally blocking until an `idle_observed`
  // event proves the native surface is actually idle.
  blocked: new Set(['ending', 'ended']),
  unknown: new Set(['ending', 'ended']),
  ended: new Set(),
});

const SUPPORT_RANK = Object.freeze({ unsupported: 0, assisted: 1, automated: 2, unattended: 3 });
const DIAL_MODE_RANK = Object.freeze({ disabled: 0, assisted: 1, automated: 2, unattended: 3 });
const DEFAULT_BLOCKER_BY_ROW = Object.freeze({
  supported_os: 'unsupported_platform',
  adapter_contract: 'adapter_contract_invalid',
  call_app: 'native_app_not_ready',
  call_app_onboarding: 'native_app_onboarding',
  phone_reachability: 'phone_unreachable',
  connectivity: 'connectivity_unavailable',
  accessibility: 'accessibility_permission_required',
  automation: 'automation_permission_required',
  microphone: 'microphone_permission_required',
  output: 'output_permission_required',
  capture: 'capture_permission_required',
  audio_route: 'audio_route_unavailable',
  self_test: 'self_test_required',
  current_call: 'current_call_unknown',
  compatibility: 'compatibility_not_allowlisted',
});

class LocalConciergeProtocolError extends Error {
  constructor(message, code = 'invalid_request') {
    super(message);
    this.name = 'LocalConciergeProtocolError';
    this.code = code;
  }
}

function protocolError(message, code) {
  throw new LocalConciergeProtocolError(message, code);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertBoundedJsonSize(value, maxBytes, label) {
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    protocolError(`The local concierge ${label} is not serializable.`, 'invalid_request');
  }
  if (typeof encoded !== 'string') protocolError(`The local concierge ${label} is invalid.`, 'invalid_request');
  const size = Buffer.byteLength(encoded, 'utf8');
  if (size > maxBytes) protocolError(`The local concierge ${label} exceeds its size limit.`, `${label}_too_large`);
  return size;
}

function assertOnlyFields(value, fields, label) {
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) protocolError(`The local concierge ${label} has an unsupported field.`, 'invalid_request');
  }
}

function assertSafeOpaqueIdentifier(value, label) {
  // IDs cross into an adapter next to the capability that resolves the real
  // target.  A bare E.164/local-number-shaped value is not an opaque ID: even
  // though the adapter must not interpret it as a number, accepting it would
  // make this boundary a carrier for a direct dial target.  Keep this check
  // anchored so normal identifiers such as `candidate-12345678` stay valid.
  const rawPhoneLike = typeof value === 'string'
    && /^(?:\+|00)?\d(?:[\s().-]*\d){7,14}$/.test(value);
  if (typeof value !== 'string' || !value || rawPhoneLike || Buffer.byteLength(value, 'utf8') > MAX_OPAQUE_ID_BYTES || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)) {
    protocolError(`The local concierge ${label} is invalid.`, 'invalid_request');
  }
  return value;
}

function assertDialCapability(value) {
  // JWT/base64url/HMAC-style opaque values are supported.  URI delimiters,
  // spaces, plus-prefixed phone numbers, selector syntax, and shell text are
  // deliberately not accepted by this bridge contract.
  if (
    typeof value !== 'string'
    || Buffer.byteLength(value, 'utf8') < 16
    || Buffer.byteLength(value, 'utf8') > MAX_DIAL_CAPABILITY_BYTES
    || !/^[A-Za-z0-9._-]+$/.test(value)
  ) {
    protocolError('The local concierge dial capability is invalid.', 'invalid_request');
  }
  return value;
}

function publicOperationScope(scope) {
  return Object.freeze({
    operationId: scope.operationId,
    campaignId: scope.campaignId,
    attemptId: scope.attemptId,
    candidateId: scope.candidateId,
  });
}

function validateOperationScope(value, { includeDialCapability = false, includeReason = false } = {}) {
  if (!isPlainObject(value)) protocolError('The local concierge operation request is invalid.', 'invalid_request');
  assertBoundedJsonSize(value, MAX_REQUEST_BYTES, 'request');
  const fields = ['operationId', 'campaignId', 'attemptId', 'candidateId'];
  if (includeDialCapability) fields.push('dialCapability');
  if (includeReason) fields.push('reason');
  assertOnlyFields(value, fields, 'operation request');

  const result = {
    operationId: assertSafeOpaqueIdentifier(value.operationId, 'operation id'),
    campaignId: assertSafeOpaqueIdentifier(value.campaignId, 'campaign id'),
    attemptId: assertSafeOpaqueIdentifier(value.attemptId, 'attempt id'),
    candidateId: assertSafeOpaqueIdentifier(value.candidateId, 'candidate id'),
  };
  if (includeDialCapability) result.dialCapability = assertDialCapability(value.dialCapability);
  if (includeReason) {
    if (value.reason !== undefined && (!HANGUP_REASONS.includes(value.reason))) {
      protocolError('The local concierge hangup reason is invalid.', 'invalid_request');
    }
    result.reason = value.reason || 'cleanup';
  }
  return Object.freeze(result);
}

function validateDialRequest(value) {
  return validateOperationScope(value, { includeDialCapability: true });
}

// An inbound call has no user-selected remote target. Its authorization is
// checked at the server-side arming boundary, so this native request carries
// only the same opaque operation scope that preserves controller ownership.
function validateAnswerRequest(value) {
  return validateOperationScope(value);
}

// This is intentionally a separate name from generic reconciliation. It is
// reached only after the inbound renderer operator explicitly confirms the
// caller has already ended; no caller can attach a reason, target, capability,
// or Phone action to the request.
function validateInboundReleaseRequest(value) {
  return validateOperationScope(value);
}

// The handoff keeps exactly the same opaque, one-target capability shape as
// dial.  A separate validator makes the intent explicit at every call site
// without creating a second permissive native command schema.
function validateHandoffRequest(value) {
  return validateOperationScope(value, { includeDialCapability: true });
}

function validateHangupRequest(value) {
  return validateOperationScope(value, { includeReason: true });
}

// Reconciliation is deliberately narrower than hangup: callers may provide
// only the exact opaque scope returned by status. The controller decides
// whether that retained operation is ambiguous enough for bounded cleanup;
// this request cannot supply a target, reason, capability, or new action.
function validateReconcileRequest(value) {
  return validateOperationScope(value);
}

function operationScopesEqual(left, right) {
  return !!left
    && !!right
    && left.operationId === right.operationId
    && left.campaignId === right.campaignId
    && left.attemptId === right.attemptId
    && left.candidateId === right.candidateId;
}

function capabilityDigest(capability) {
  return crypto.createHash('sha256').update(capability, 'utf8').digest('hex');
}

function normalizeBlocker(value, { required = false, fallbackCode = null } = {}) {
  if (value === undefined || value === null) {
    if (fallbackCode) return Object.freeze({ code: fallbackCode });
    if (required) protocolError('The local concierge blocker is required.', 'invalid_request');
    return null;
  }
  if (!isPlainObject(value)) protocolError('The local concierge blocker is invalid.', 'invalid_request');
  assertOnlyFields(value, ['code', 'action'], 'blocker');
  if (!BLOCKER_CODES.includes(value.code)) protocolError('The local concierge blocker code is invalid.', 'invalid_request');
  if (value.action !== undefined && !BLOCKER_ACTIONS.includes(value.action)) {
    protocolError('The local concierge blocker action is invalid.', 'invalid_request');
  }
  return Object.freeze(value.action === undefined ? { code: value.code } : { code: value.code, action: value.action });
}

// Date.parse normalizes impossible calendar values such as February 30. Native
// observations are audit evidence, so accepting a normalized timestamp would
// make a malformed adapter event appear to have a real wall-clock time. The
// controller emits UTC ISO strings itself; require that exact canonical form
// for adapter input too.
const UTC_INSTANT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/;

function isCanonicalUtcInstant(value) {
  if (typeof value !== 'string' || value.length > 40) return false;
  const match = UTC_INSTANT.exec(value);
  if (!match) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  const milliseconds = (match[2] || '').padEnd(3, '0');
  try {
    return parsed.toISOString() === `${match[1]}.${milliseconds}Z`;
  } catch {
    return false;
  }
}

function assertWallTime(value) {
  if (!isCanonicalUtcInstant(value)) {
    protocolError('The local concierge wall timestamp is invalid.', 'invalid_event');
  }
  return value;
}

function validateCallEvent(value) {
  if (!isPlainObject(value)) protocolError('The local concierge native event is invalid.', 'invalid_event');
  assertBoundedJsonSize(value, MAX_EVENT_BYTES, 'event');
  assertOnlyFields(value, [
    'protocolVersion',
    'operationId',
    'campaignId',
    'attemptId',
    'candidateId',
    'sequence',
    'monotonicMs',
    'wallTime',
    'state',
    'evidenceKind',
    'blocker',
  ], 'event');
  if (value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION) {
    protocolError('The local concierge event protocol version is invalid.', 'invalid_event');
  }
  const scope = validateOperationScope({
    operationId: value.operationId,
    campaignId: value.campaignId,
    attemptId: value.attemptId,
    candidateId: value.candidateId,
  });
  if (!Number.isSafeInteger(value.sequence) || value.sequence < 1) {
    protocolError('The local concierge event sequence is invalid.', 'invalid_event');
  }
  if (!Number.isSafeInteger(value.monotonicMs) || value.monotonicMs < 0) {
    protocolError('The local concierge event monotonic timestamp is invalid.', 'invalid_event');
  }
  if (!ADAPTER_OBSERVABLE_STATES.includes(value.state)) {
    protocolError('The local concierge event state is invalid.', 'invalid_event');
  }
  if (typeof value.evidenceKind !== 'string' || !EVENT_EVIDENCE_BY_STATE[value.state]?.has(value.evidenceKind)) {
    protocolError('The local concierge event evidence kind is invalid.', 'invalid_event');
  }
  const terminalOrBlocked = value.state === 'blocked' || value.state === 'unknown';
  const blocker = normalizeBlocker(value.blocker, { required: terminalOrBlocked });
  if (!terminalOrBlocked && blocker !== null) {
    protocolError('The local concierge event blocker is not valid for this state.', 'invalid_event');
  }
  return Object.freeze({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    ...scope,
    sequence: value.sequence,
    monotonicMs: value.monotonicMs,
    wallTime: assertWallTime(value.wallTime),
    state: value.state,
    evidenceKind: value.evidenceKind,
    ...(blocker ? { blocker } : {}),
  });
}

function validateAdapterObservation(value) {
  if (!isPlainObject(value)) protocolError('The local concierge adapter observation is invalid.', 'invalid_adapter_observation');
  assertBoundedJsonSize(value, MAX_ADAPTER_OBSERVATION_BYTES, 'adapter observation');
  assertOnlyFields(value, ['state', 'evidenceKind', 'blocker'], 'adapter observation');
  if (!ADAPTER_OBSERVABLE_STATES.includes(value.state)) {
    protocolError('The local concierge adapter state is invalid.', 'invalid_adapter_observation');
  }
  if (typeof value.evidenceKind !== 'string' || !ADAPTER_EVIDENCE_BY_STATE[value.state]?.has(value.evidenceKind)) {
    protocolError('The local concierge adapter observation evidence is invalid.', 'invalid_adapter_observation');
  }
  const needsBlocker = value.state === 'blocked' || value.state === 'unknown';
  const blocker = normalizeBlocker(value.blocker, { required: needsBlocker });
  if (!needsBlocker && blocker !== null) {
    protocolError('The local concierge adapter observation blocker is invalid.', 'invalid_adapter_observation');
  }
  return Object.freeze({
    state: value.state,
    evidenceKind: value.evidenceKind,
    ...(blocker ? { blocker } : {}),
  });
}

function isAllowedTransition(from, to) {
  return from === to || !!TRANSITIONS[from]?.has(to);
}

function assertSafeBuildTag(value, label) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 64 || !/^[A-Za-z0-9._-]+$/.test(value)) {
    protocolError(`The local concierge compatibility ${label} is invalid.`, 'invalid_readiness');
  }
  return value;
}

function validateCompatibilityTuple(value, platform) {
  if (!isPlainObject(value)) protocolError('The local concierge compatibility tuple is invalid.', 'invalid_readiness');
  assertOnlyFields(value, ['platform', 'osBuild', 'appBuild'], 'compatibility tuple');
  if (value.platform !== platform) {
    protocolError('The local concierge compatibility platform does not match this host.', 'invalid_readiness');
  }
  return Object.freeze({
    platform: value.platform,
    osBuild: assertSafeBuildTag(value.osBuild, 'OS build'),
    appBuild: assertSafeBuildTag(value.appBuild, 'app build'),
  });
}

function validateReadinessRows(value, currentCall) {
  if (!Array.isArray(value) || value.length > READINESS_ROW_KEYS.length) {
    protocolError('The local concierge readiness rows are invalid.', 'invalid_readiness');
  }
  const rows = new Map();
  for (const row of value) {
    if (!isPlainObject(row)) protocolError('The local concierge readiness row is invalid.', 'invalid_readiness');
    assertOnlyFields(row, ['key', 'status', 'blocker'], 'readiness row');
    if (!READINESS_ROW_KEYS.includes(row.key) || rows.has(row.key) || !READINESS_STATUSES.includes(row.status)) {
      protocolError('The local concierge readiness row is invalid.', 'invalid_readiness');
    }
    const needsBlocker = row.status === 'fail';
    const defaultBlocker = row.key === 'current_call' && currentCall === 'busy'
      ? 'current_call_busy'
      : DEFAULT_BLOCKER_BY_ROW[row.key];
    const blocker = normalizeBlocker(row.blocker, {
      required: false,
      fallbackCode: needsBlocker ? defaultBlocker : null,
    });
    if ((row.status === 'pass' || row.status === 'not_applicable') && blocker !== null) {
      protocolError('The local concierge readiness row blocker is invalid.', 'invalid_readiness');
    }
    rows.set(row.key, Object.freeze({
      key: row.key,
      status: row.status,
      ...(blocker ? { blocker } : {}),
    }));
  }

  const expectedCurrentCallStatus = currentCall === 'idle' ? 'pass' : currentCall === 'busy' ? 'fail' : 'unknown';
  const suppliedCurrentCall = rows.get('current_call');
  if (suppliedCurrentCall && suppliedCurrentCall.status !== expectedCurrentCallStatus) {
    protocolError('The local concierge current-call readiness evidence is inconsistent.', 'invalid_readiness');
  }

  const completed = READINESS_ROW_KEYS.map((key) => {
    const existing = rows.get(key);
    if (existing) return existing;
    if (key === 'current_call') {
      const blocker = currentCall === 'busy'
        ? Object.freeze({ code: 'current_call_busy', action: 'end_existing_call' })
        : currentCall === 'unknown'
          ? Object.freeze({ code: 'current_call_unknown', action: 'take_over' })
          : null;
      return Object.freeze({ key, status: expectedCurrentCallStatus, ...(blocker ? { blocker } : {}) });
    }
    return Object.freeze({ key, status: 'unknown' });
  });
  return Object.freeze(completed);
}

function readinessRowMap(rows) {
  return new Map(rows.map((row) => [row.key, row]));
}

function allRowsSatisfied(rowMap, keys, allowNotApplicable = false) {
  return keys.every((key) => {
    const status = rowMap.get(key)?.status;
    return status === 'pass'
      || (allowNotApplicable && AUTOMATED_NOT_APPLICABLE_ROWS.includes(key) && status === 'not_applicable');
  });
}

function sanitizeReadiness(value, {
  adapterId = 'unknown-adapter',
  platform = process.platform,
  checkedAt = new Date().toISOString(),
  compatibilityPolicy = () => false,
} = {}) {
  if (!isPlainObject(value)) protocolError('The local concierge adapter readiness is invalid.', 'invalid_readiness');
  assertBoundedJsonSize(value, MAX_READINESS_BYTES, 'readiness');
  assertOnlyFields(value, ['supportLevel', 'dialMode', 'currentCall', 'rows', 'compatibility', 'selfTestAgeMs'], 'readiness');
  if (!SUPPORT_LEVELS.includes(value.supportLevel) || !CURRENT_CALL_STATES.includes(value.currentCall)) {
    protocolError('The local concierge adapter readiness level is invalid.', 'invalid_readiness');
  }
  const supportLevel = value.supportLevel;
  const dialMode = value.dialMode === undefined ? (supportLevel === 'unsupported' ? 'disabled' : 'assisted') : value.dialMode;
  if (!DIAL_MODES.includes(dialMode) || DIAL_MODE_RANK[dialMode] > SUPPORT_RANK[supportLevel]) {
    protocolError('The local concierge adapter dial mode is invalid.', 'invalid_readiness');
  }
  if (value.selfTestAgeMs !== undefined && value.selfTestAgeMs !== null
    && (!Number.isSafeInteger(value.selfTestAgeMs) || value.selfTestAgeMs < 0 || value.selfTestAgeMs > MAX_SELF_TEST_AGE_MS)) {
    protocolError('The local concierge self-test age is invalid.', 'invalid_readiness');
  }
  const rows = validateReadinessRows(value.rows, value.currentCall);
  const rowMap = readinessRowMap(rows);
  const tuple = value.compatibility === undefined ? null : validateCompatibilityTuple(value.compatibility, platform);
  let compatibilityAllowlisted = false;
  if (tuple && (dialMode === 'automated' || dialMode === 'unattended')) {
    try {
      // The policy receives a small validated tuple inside Electron only.  It
      // never becomes renderer/MCP output, so build information cannot become
      // a free-form native diagnostics channel.
      compatibilityAllowlisted = compatibilityPolicy({ adapterId, tuple }) === true;
    } catch {
      compatibilityAllowlisted = false;
    }
  }

  const selfTestFresh = value.selfTestAgeMs !== null
    && value.selfTestAgeMs !== undefined
    && value.selfTestAgeMs <= MAX_SELF_TEST_AGE_MS;
  const readyForAssisted = supportLevel !== 'unsupported'
    && allRowsSatisfied(rowMap, ASSISTED_REQUIRED_ROWS);
  const readyForManualHandoff = supportLevel !== 'unsupported'
    && allRowsSatisfied(rowMap, MANUAL_HANDOFF_REQUIRED_ROWS);
  const readyForAutomated = SUPPORT_RANK[supportLevel] >= SUPPORT_RANK.automated
    && compatibilityAllowlisted
    && selfTestFresh
    && allRowsSatisfied(rowMap, AUTOMATED_REQUIRED_ROWS, true);
  const readyForUnattended = SUPPORT_RANK[supportLevel] >= SUPPORT_RANK.unattended
    && compatibilityAllowlisted
    && selfTestFresh
    && allRowsSatisfied(rowMap, AUTOMATED_REQUIRED_ROWS, true);
  const readyForDial = dialMode === 'assisted'
    ? readyForAssisted
    : dialMode === 'automated'
      ? readyForAutomated
      : dialMode === 'unattended'
        ? readyForUnattended
        : false;

  return Object.freeze({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    checkedAt: assertWallTime(checkedAt),
    supportLevel,
    dialMode,
    currentCall: value.currentCall,
    rows,
    selfTestAgeMs: value.selfTestAgeMs ?? null,
    compatibilityAllowlisted,
    readyForManualHandoff,
    readyForAssisted,
    readyForAutomated,
    readyForUnattended,
    readyForDial,
  });
}

function unsupportedReadiness({
  code = 'unsupported_adapter',
  action = 'contact_support',
  checkedAt = new Date().toISOString(),
} = {}) {
  const blocker = normalizeBlocker({ code, action });
  const rows = READINESS_ROW_KEYS.map((key) => {
    if (key === 'supported_os' || key === 'adapter_contract') {
      return Object.freeze({ key, status: 'fail', blocker });
    }
    if (key === 'current_call') return Object.freeze({ key, status: 'unknown', blocker: Object.freeze({ code: 'current_call_unknown', action: 'take_over' }) });
    return Object.freeze({ key, status: 'unknown' });
  });
  return Object.freeze({
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    checkedAt: assertWallTime(checkedAt),
    supportLevel: 'unsupported',
    dialMode: 'disabled',
    currentCall: 'unknown',
    rows: Object.freeze(rows),
    selfTestAgeMs: null,
    compatibilityAllowlisted: false,
    readyForManualHandoff: false,
    readyForAssisted: false,
    readyForAutomated: false,
    readyForUnattended: false,
    readyForDial: false,
  });
}

function readinessBlocker(readiness) {
  if (readiness?.readyForDial) return null;
  if (!readiness) return Object.freeze({ code: 'unsupported_adapter', action: 'contact_support' });
  if (readiness.supportLevel === 'unsupported') {
    const unsupportedRow = readiness.rows.find((row) => (row.key === 'supported_os' || row.key === 'adapter_contract') && row.blocker);
    return unsupportedRow?.blocker || Object.freeze({ code: 'unsupported_adapter', action: 'contact_support' });
  }
  if (readiness.dialMode === 'disabled') return Object.freeze({ code: 'policy_disabled', action: 'contact_support' });
  if (readiness.currentCall === 'busy') return Object.freeze({ code: 'current_call_busy', action: 'end_existing_call' });
  if (readiness.currentCall === 'unknown') return Object.freeze({ code: 'current_call_unknown', action: 'take_over' });

  const neededRows = readiness.dialMode === 'assisted' ? ASSISTED_REQUIRED_ROWS : AUTOMATED_REQUIRED_ROWS;
  const allowNotApplicable = readiness.dialMode === 'automated' || readiness.dialMode === 'unattended';
  const failing = readiness.rows.find((row) => neededRows.includes(row.key)
    && !(row.status === 'pass'
      || (allowNotApplicable && AUTOMATED_NOT_APPLICABLE_ROWS.includes(row.key) && row.status === 'not_applicable')));
  if (failing?.blocker) return failing.blocker;
  if (failing?.key === 'self_test' && readiness.selfTestAgeMs !== null) {
    return Object.freeze({ code: 'self_test_stale', action: 'run_self_test' });
  }
  if ((readiness.dialMode === 'automated' || readiness.dialMode === 'unattended') && !readiness.compatibilityAllowlisted) {
    return Object.freeze({ code: 'compatibility_not_allowlisted', action: 'contact_support' });
  }
  return Object.freeze({ code: 'readiness_unavailable', action: 'retry_later' });
}

function manualHandoffBlocker(readiness) {
  if (readiness?.readyForManualHandoff) return null;
  if (!readiness) return Object.freeze({ code: 'unsupported_adapter', action: 'contact_support' });
  if (readiness.supportLevel === 'unsupported') {
    const unsupportedRow = readiness.rows.find((row) => (row.key === 'supported_os' || row.key === 'adapter_contract') && row.blocker);
    return unsupportedRow?.blocker || Object.freeze({ code: 'unsupported_adapter', action: 'contact_support' });
  }

  const failing = readiness.rows.find((row) => MANUAL_HANDOFF_REQUIRED_ROWS.includes(row.key) && row.status !== 'pass');
  if (failing?.blocker) return failing.blocker;
  return Object.freeze({ code: 'readiness_unavailable', action: 'retry_later' });
}

function createUnsupportedLocalConciergeAdapter() {
  return Object.freeze({
    id: 'unsupported-local-concierge-adapter',
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    async probe() {
      return {
        supportLevel: 'unsupported',
        dialMode: 'disabled',
        currentCall: 'unknown',
        rows: [
          { key: 'supported_os', status: 'fail', blocker: { code: 'unsupported_platform', action: 'contact_support' } },
          { key: 'adapter_contract', status: 'pass' },
        ],
        selfTestAgeMs: null,
      };
    },
    // These methods are never reached because probe is unsupported.  They are
    // present so a missing real adapter cannot accidentally turn into a
    // partially working one at a later integration point.
    async dial() {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'unsupported_adapter', action: 'contact_support' } };
    },
    async handoff() {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'unsupported_adapter', action: 'contact_support' } };
    },
    async hangup() {
      return { state: 'ended', evidenceKind: 'idle_observed' };
    },
  });
}

function validateAdapterContract(adapter) {
  if (!isPlainObject(adapter)) return { valid: false, code: 'adapter_contract_invalid' };
  if (adapter.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION) return { valid: false, code: 'adapter_contract_invalid' };
  try {
    assertSafeOpaqueIdentifier(adapter.id, 'adapter id');
  } catch {
    return { valid: false, code: 'adapter_contract_invalid' };
  }
  if (typeof adapter.probe !== 'function' || typeof adapter.dial !== 'function' || typeof adapter.hangup !== 'function') {
    return { valid: false, code: 'adapter_contract_invalid' };
  }
  if (adapter.handoff !== undefined && typeof adapter.handoff !== 'function') return { valid: false, code: 'adapter_contract_invalid' };
  // Inbound support is deliberately optional. Existing Windows and generic
  // adapters remain valid; their absence is surfaced as a bounded
  // `inbound_answer_unsupported` result rather than degrading the entire
  // outbound controller contract.
  if (adapter.answer !== undefined && typeof adapter.answer !== 'function') return { valid: false, code: 'adapter_contract_invalid' };
  if (adapter.watchInbound !== undefined && typeof adapter.watchInbound !== 'function') return { valid: false, code: 'adapter_contract_invalid' };
  if (adapter.releaseInbound !== undefined && typeof adapter.releaseInbound !== 'function') return { valid: false, code: 'adapter_contract_invalid' };
  if (adapter.selfTest !== undefined && typeof adapter.selfTest !== 'function') return { valid: false, code: 'adapter_contract_invalid' };
  if (adapter.dispose !== undefined && typeof adapter.dispose !== 'function') return { valid: false, code: 'adapter_contract_invalid' };
  return { valid: true, adapterId: adapter.id };
}

module.exports = {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
  MAX_REQUEST_BYTES,
  MAX_EVENT_BYTES,
  MAX_READINESS_BYTES,
  MAX_ADAPTER_OBSERVATION_BYTES,
  MAX_OPAQUE_ID_BYTES,
  MAX_DIAL_CAPABILITY_BYTES,
  MAX_COMPLETED_OPERATION_AGE_MS,
  MAX_SELF_TEST_AGE_MS,
  CALL_STATES,
  ADAPTER_OBSERVABLE_STATES,
  TERMINAL_CALL_STATES,
  DIAL_MODES,
  SUPPORT_LEVELS,
  CURRENT_CALL_STATES,
  READINESS_STATUSES,
  READINESS_ROW_KEYS,
  ASSISTED_REQUIRED_ROWS,
  MANUAL_HANDOFF_REQUIRED_ROWS,
  AUTOMATED_REQUIRED_ROWS,
  BLOCKER_CODES,
  BLOCKER_ACTIONS,
  HANGUP_REASONS,
  LocalConciergeProtocolError,
  isPlainObject,
  assertBoundedJsonSize,
  validateDialRequest,
  validateAnswerRequest,
  validateInboundReleaseRequest,
  validateHandoffRequest,
  validateHangupRequest,
  validateReconcileRequest,
  validateCallEvent,
  validateAdapterObservation,
  validateAdapterContract,
  operationScopesEqual,
  publicOperationScope,
  capabilityDigest,
  normalizeBlocker,
  isAllowedTransition,
  sanitizeReadiness,
  unsupportedReadiness,
  readinessBlocker,
  manualHandoffBlocker,
  createUnsupportedLocalConciergeAdapter,
};

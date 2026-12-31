'use strict';

// macOS Phone/Continuity adapter for Local Concierge.
//
// This deliberately asks macOS to open a single `tel:<E.164>` URI after a
// host-minted capability has been decrypted and scope-checked. It does not
// The default remains the reviewed one-way manual handoff. A separate literal
// development gate may enable the narrow accessibility controller in
// local-concierge-phone-automation.js. That path resolves the same one-use
// sealed target, holds a verified fixed system-default BlackHole lease while
// Phone remains on Use System Setting, observes connection, restores the prior
// defaults, and hangs up; it never accepts a selector, device name, script, or
// raw renderer payload.

const crypto = require('node:crypto');
const fsDefault = require('node:fs');
const os = require('node:os');

const { LOCAL_CONCIERGE_PROTOCOL_VERSION } = require('./local-concierge-protocol');
const { createMacosPhoneAutomationRunner } = require('./local-concierge-phone-automation');
const { createMacosWifiReadinessProbe } = require('./local-concierge-macos-wifi-readiness');
const {
  hasExactKeys,
  isPlainObject,
  isValidOpaqueId,
  readSafeNow,
} = require('./local-concierge-validation');

const MACOS_CONTINUITY_CAPABILITY_VERSION = 'v1';
const MACOS_CONTINUITY_CAPABILITY_AAD = 'cortex.local-concierge.macos-continuity.v1';
const MACOS_CONTINUITY_CAPABILITY_KEY_BYTES = 32;
const MACOS_CONTINUITY_CAPABILITY_IV_BYTES = 12;
const MACOS_CONTINUITY_CAPABILITY_TAG_BYTES = 16;
const MAX_MACOS_CONTINUITY_CAPABILITY_BYTES = 4 * 1024;
const MAX_NONCE_BYTES = 48;
const MIN_NONCE_BYTES = 12;
const AUTOMATED_DIAL_STRATEGIES = new Set(['tel', 'keypad', 'spotlight']);
/** How long the dial waits for the AI voice connection before giving up. */
const VOICE_READY_TIMEOUT_MS = 25_000;

/** The current macOS Phone app installation locations, checked without launch. */
const MACOS_PHONE_APP_PATHS = Object.freeze([
  '/System/Applications/Phone.app',
  '/Applications/Phone.app',
]);
const MACOS_FACETIME_APP_PATH = '/System/Applications/FaceTime.app';

/** macOS 14 and 15 (Darwin 23, 24) have no Phone app; FaceTime places the call. */
function usesFaceTimeCalling({ fs = fsDefault, release = os.release() } = {}) {
  const major = Number(String(release).split('.')[0]);
  return major < 25 && !MACOS_PHONE_APP_PATHS.some((target) => safeExists(fs, target));
}

/**
 * Where an outgoing call is opened from Spotlight: Macs without the Phone app,
 * and macOS 27, where `tel:` entered there dials without a confirmation.
 */
function usesSpotlightDialing({ fs = fsDefault, release = os.release() } = {}) {
  return Number(String(release).split('.')[0]) >= 27 || usesFaceTimeCalling({ fs, release });
}

/**
 * Wire format, with every binary field encoded as canonical unpadded
 * base64url:
 *
 * `v1.<12-byte iv>.<aes-256-gcm ciphertext>.<16-byte tag>`
 *
 * The plaintext is the exact JSON object:
 * `{ operationId, campaignId, attemptId, candidateId, phone, expiresAt, nonce }`.
 * `phone` is strict E.164 and is never returned from this module. The launch
 * key is one canonical base64url string which decodes to exactly 32 bytes.
 */
const MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT = Object.freeze({
  version: MACOS_CONTINUITY_CAPABILITY_VERSION,
  segments: Object.freeze(['version', 'ivBase64url', 'ciphertextBase64url', 'tagBase64url']),
  aad: MACOS_CONTINUITY_CAPABILITY_AAD,
  keyEncoding: 'base64url',
  keyBytes: MACOS_CONTINUITY_CAPABILITY_KEY_BYTES,
  ivBytes: MACOS_CONTINUITY_CAPABILITY_IV_BYTES,
  tagBytes: MACOS_CONTINUITY_CAPABILITY_TAG_BYTES,
  plaintextKeys: Object.freeze([
    'operationId',
    'campaignId',
    'attemptId',
    'candidateId',
    'phone',
    'expiresAt',
    'nonce',
  ]),
});

class LocalConciergeMacosAdapterError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeMacosAdapterError';
    this.code = code;
  }
}

function adapterError(message, code) {
  throw new LocalConciergeMacosAdapterError(message, code);
}

function assertOpaqueId(value, label) {
  if (!isValidOpaqueId(value)) {
    adapterError(`The local concierge ${label} is invalid.`, 'macos_capability_invalid');
  }
  return value;
}

function assertPhone(value) {
  // A `tel:` URI is safe to construct without percent encoding only from this
  // strict normal form. Extensions, pauses, URL delimiters and local formats
  // are intentionally not supported by this narrow external-handoff path.
  if (typeof value !== 'string' || !/^\+[1-9]\d{7,14}$/.test(value)) {
    adapterError('The local concierge direct target is invalid.', 'macos_capability_invalid');
  }
  return value;
}

const UTC_INSTANT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/;

function parseCanonicalUtcInstant(value) {
  if (typeof value !== 'string' || value.length > 40) {
    adapterError('The local concierge capability expiry is invalid.', 'macos_capability_invalid');
  }
  const match = UTC_INSTANT.exec(value);
  if (!match) adapterError('The local concierge capability expiry is invalid.', 'macos_capability_invalid');
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    adapterError('The local concierge capability expiry is invalid.', 'macos_capability_invalid');
  }
  const milliseconds = (match[2] || '').padEnd(3, '0');
  try {
    if (parsed.toISOString() !== `${match[1]}.${milliseconds}Z`) {
      adapterError('The local concierge capability expiry is invalid.', 'macos_capability_invalid');
    }
  } catch {
    adapterError('The local concierge capability expiry is invalid.', 'macos_capability_invalid');
  }
  return parsed.getTime();
}

function decodeCanonicalBase64url(value, label, expectedBytes = null) {
  if (typeof value !== 'string' || !value || value.includes('=') || !/^[A-Za-z0-9_-]+$/.test(value)) {
    adapterError(`The local concierge ${label} is invalid.`, 'macos_capability_invalid');
  }
  let decoded;
  try {
    decoded = Buffer.from(value, 'base64url');
  } catch {
    adapterError(`The local concierge ${label} is invalid.`, 'macos_capability_invalid');
  }
  if (!decoded.length || decoded.toString('base64url') !== value || (expectedBytes !== null && decoded.length !== expectedBytes)) {
    adapterError(`The local concierge ${label} is invalid.`, 'macos_capability_invalid');
  }
  return decoded;
}

function decodeCapabilityKey(value) {
  return decodeCanonicalBase64url(value, 'capability key', MACOS_CONTINUITY_CAPABILITY_KEY_BYTES);
}

function assertNonce(value) {
  const nonce = decodeCanonicalBase64url(value, 'capability nonce');
  if (nonce.length < MIN_NONCE_BYTES || nonce.length > MAX_NONCE_BYTES) {
    adapterError('The local concierge capability nonce is invalid.', 'macos_capability_invalid');
  }
  return value;
}

function normalizedPayload(value) {
  if (!hasExactKeys(value, MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT.plaintextKeys)) {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
  // Construct a fresh fixed-order record before JSON serialization. This keeps
  // the sealing format stable and rejects inherited/extra application fields.
  return Object.freeze({
    operationId: assertOpaqueId(value.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.candidateId, 'candidate id'),
    phone: assertPhone(value.phone),
    expiresAt: (() => {
      parseCanonicalUtcInstant(value.expiresAt);
      return value.expiresAt;
    })(),
    nonce: assertNonce(value.nonce),
  });
}

function safeNow(now) {
  const value = readSafeNow(now);
  if (value === null) {
    adapterError('The local concierge capability clock is unavailable.', 'macos_capability_invalid');
  }
  return value;
}

function sameScope(left, right) {
  return left.operationId === right.operationId
    && left.campaignId === right.campaignId
    && left.attemptId === right.attemptId
    && left.candidateId === right.candidateId;
}

function assertCapabilityToken(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_MACOS_CONTINUITY_CAPABILITY_BYTES) {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
  const segments = value.split('.');
  if (segments.length !== 4 || segments[0] !== MACOS_CONTINUITY_CAPABILITY_VERSION) {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
  return Object.freeze({
    iv: decodeCanonicalBase64url(segments[1], 'capability IV', MACOS_CONTINUITY_CAPABILITY_IV_BYTES),
    ciphertext: decodeCanonicalBase64url(segments[2], 'capability ciphertext'),
    tag: decodeCanonicalBase64url(segments[3], 'capability tag', MACOS_CONTINUITY_CAPABILITY_TAG_BYTES),
  });
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
}

function openSealedCapability({ capabilityKey, dialCapability, operation, now }) {
  const key = decodeCapabilityKey(capabilityKey);
  const token = assertCapabilityToken(dialCapability);
  let plaintext;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, token.iv, {
      authTagLength: MACOS_CONTINUITY_CAPABILITY_TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(MACOS_CONTINUITY_CAPABILITY_AAD, 'utf8'));
    decipher.setAuthTag(token.tag);
    plaintext = Buffer.concat([decipher.update(token.ciphertext), decipher.final()]);
  } catch {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
  if (plaintext.length > MAX_MACOS_CONTINUITY_CAPABILITY_BYTES) {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
  let parsed;
  try {
    parsed = JSON.parse(decodeUtf8(plaintext));
  } catch {
    adapterError('The local concierge capability is invalid.', 'macos_capability_invalid');
  }
  const payload = normalizedPayload(parsed);
  const expiry = parseCanonicalUtcInstant(payload.expiresAt);
  if (expiry <= safeNow(now)) {
    adapterError('The local concierge capability has expired.', 'macos_capability_expired');
  }
  if (!sameScope(payload, operation)) {
    adapterError('The local concierge capability scope is invalid.', 'macos_capability_scope_invalid');
  }
  return payload;
}

/**
 * Seal one exact macOS external-handoff target. This is exported for the
 * Electron-owned server mint point; it must never be called from a renderer,
 * provider MCP child, or normal transcript path.
 */
function sealMacosContinuityDialCapability({ capabilityKey, payload, randomBytes = crypto.randomBytes }) {
  const key = decodeCapabilityKey(capabilityKey);
  const normalized = normalizedPayload(payload);
  let iv;
  try {
    iv = randomBytes(MACOS_CONTINUITY_CAPABILITY_IV_BYTES);
  } catch {
    adapterError('The local concierge capability could not be created.', 'macos_capability_invalid');
  }
  if (!Buffer.isBuffer(iv) || iv.length !== MACOS_CONTINUITY_CAPABILITY_IV_BYTES) {
    adapterError('The local concierge capability could not be created.', 'macos_capability_invalid');
  }
  const source = JSON.stringify(normalized);
  let ciphertext;
  let tag;
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
      authTagLength: MACOS_CONTINUITY_CAPABILITY_TAG_BYTES,
    });
    cipher.setAAD(Buffer.from(MACOS_CONTINUITY_CAPABILITY_AAD, 'utf8'), {
      plaintextLength: Buffer.byteLength(source, 'utf8'),
    });
    ciphertext = Buffer.concat([cipher.update(source, 'utf8'), cipher.final()]);
    tag = cipher.getAuthTag();
  } catch {
    adapterError('The local concierge capability could not be created.', 'macos_capability_invalid');
  }
  return [
    MACOS_CONTINUITY_CAPABILITY_VERSION,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join('.');
}

function safeExists(fs, target) {
  try {
    return fs.existsSync(target) === true;
  } catch {
    return false;
  }
}

function createReadiness({ platform, fs }) {
  const isMacos = platform === 'darwin';
  const phoneAppAvailable = isMacos && (MACOS_PHONE_APP_PATHS.some((target) => safeExists(fs, target))
    || (usesFaceTimeCalling({ fs }) && safeExists(fs, MACOS_FACETIME_APP_PATH)));
  return {
    // Keep ordinary dial readiness conservative. Phone reachability,
    // connectivity, onboarding and current-call state are intentionally not
    // inferred from app existence; only manual external handoff can use the
    // narrow app-presence proof added by the controller protocol.
    supportLevel: isMacos ? 'assisted' : 'unsupported',
    // This adapter deliberately has no ordinary dial capability. The separate
    // manual-handoff protocol has its own app-presence readiness calculation;
    // do not make a caller mistake that for a certified assisted dial path.
    dialMode: 'disabled',
    currentCall: 'unknown',
    selfTestAgeMs: null,
    rows: [
      isMacos
        ? { key: 'supported_os', status: 'pass' }
        : { key: 'supported_os', status: 'fail', blocker: { code: 'unsupported_platform', action: 'contact_support' } },
      { key: 'adapter_contract', status: 'pass' },
      phoneAppAvailable
        ? { key: 'call_app', status: 'pass' }
        : { key: 'call_app', status: 'fail', blocker: { code: 'native_app_not_ready', action: 'contact_support' } },
    ],
  };
}

function handoffCommand(value) {
  const keys = ['protocolVersion', 'operation', 'dialCapability', 'action', 'report'];
  if (!hasExactKeys(value, keys)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || value.action !== 'manual_external_handoff'
    || typeof value.report !== 'function'
    || typeof value.dialCapability !== 'string') {
    adapterError('The local concierge handoff command is invalid.', 'macos_handoff_invalid');
  }
  if (!hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    adapterError('The local concierge handoff command is invalid.', 'macos_handoff_invalid');
  }
  return Object.freeze({
    operationId: assertOpaqueId(value.operation.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.operation.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.operation.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.operation.candidateId, 'candidate id'),
    dialCapability: value.dialCapability,
    report: value.report,
  });
}

function automaticDialCommand(value) {
  const keys = ['protocolVersion', 'operation', 'dialCapability', 'report'];
  if (!hasExactKeys(value, keys)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || typeof value.report !== 'function'
    || typeof value.dialCapability !== 'string'
    || !hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    adapterError('The local concierge dial command is invalid.', 'macos_dial_invalid');
  }
  return Object.freeze({
    operationId: assertOpaqueId(value.operation.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.operation.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.operation.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.operation.candidateId, 'candidate id'),
    dialCapability: value.dialCapability,
    report: value.report,
  });
}

function inboundAnswerCommand(value) {
  const keys = ['protocolVersion', 'operation', 'action', 'report'];
  if (!hasExactKeys(value, keys)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || value.action !== 'inbound_answer'
    || typeof value.report !== 'function'
    || !hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    adapterError('The local concierge inbound answer command is invalid.', 'macos_answer_invalid');
  }
  return Object.freeze({
    operationId: assertOpaqueId(value.operation.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.operation.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.operation.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.operation.candidateId, 'candidate id'),
    report: value.report,
  });
}

/**
 * This action has no Phone control: the renderer operator has explicitly
 * confirmed that the remote caller already ended the answered inbound call.
 * Keep it structurally separate from `hangupCommand` so it cannot acquire a
 * reason or become an alternate End Call path.
 */
function inboundReleaseCommand(value) {
  const keys = ['protocolVersion', 'operation', 'action', 'report'];
  if (!hasExactKeys(value, keys)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || value.action !== 'inbound_caller_end_confirmed'
    || typeof value.report !== 'function'
    || !hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    adapterError('The local concierge inbound release command is invalid.', 'macos_inbound_release_invalid');
  }
  return Object.freeze({
    operationId: assertOpaqueId(value.operation.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.operation.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.operation.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.operation.candidateId, 'candidate id'),
    report: value.report,
  });
}

function hangupCommand(value) {
  const reconcileIdleOnly = value?.action === 'reconcile_idle';
  const keys = reconcileIdleOnly
    ? ['protocolVersion', 'operation', 'reason', 'action', 'report']
    : ['protocolVersion', 'operation', 'reason', 'report'];
  if (!hasExactKeys(value, keys)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || typeof value.report !== 'function'
    || typeof value.reason !== 'string'
    || (value.action !== undefined && !reconcileIdleOnly)
    || !hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    adapterError('The local concierge hangup command is invalid.', 'macos_hangup_invalid');
  }
  return Object.freeze({
    operationId: assertOpaqueId(value.operation.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.operation.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.operation.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.operation.candidateId, 'candidate id'),
    reconcileIdleOnly,
    report: value.report,
  });
}

const MEDIA_PREFLIGHT_PHASES = new Set([
  'renderer', 'guard', 'contention', 'route', 'devices', 'permission', 'input', 'output', 'capture', 'signal', 'sink', 'restore', 'ready',
]);

function normalizeMediaPreflight(value) {
  if (!isPlainObject(value) || !hasExactKeys(value, ['ready', 'phase'])) {
    return Object.freeze({ ready: false, phase: 'renderer' });
  }
  if (typeof value.ready !== 'boolean'
    || !MEDIA_PREFLIGHT_PHASES.has(value.phase)
    || (value.ready && value.phase !== 'ready')
    || (!value.ready && value.phase === 'ready')) {
    return Object.freeze({ ready: false, phase: 'renderer' });
  }
  return Object.freeze({ ready: value.ready, phase: value.phase });
}

function mediaBlockedReadiness({ platform, fs, mediaPreflight }) {
  const base = createReadiness({ platform, fs });
  const phoneAppReady = base.rows.find((row) => row.key === 'call_app')?.status === 'pass';
  const pass = (key) => ({ key, status: 'pass' });
  const unknown = (key) => ({ key, status: 'unknown' });
  const audioFail = (key) => ({
    key,
    status: 'fail',
    blocker: { code: 'audio_route_unavailable', action: 'retry_later' },
  });
  const contentionFail = (key) => ({
    key,
    status: 'fail',
    blocker: { code: 'audio_route_in_use', action: 'close_audio_apps' },
  });
  const phase = mediaPreflight.phase;
  // A signal failure occurs only after the exact input/output inventory and
  // capture stream passed. Preserve that useful bounded evidence while the
  // separate audio-route row fails closed for the silent virtual loopback.
  const inputInventoryProven = ['output', 'capture', 'signal', 'sink', 'contention', 'restore'].includes(phase);
  const outputInventoryProven = ['capture', 'signal', 'sink', 'contention', 'restore'].includes(phase);
  const captureProven = ['signal', 'sink', 'contention', 'restore'].includes(phase);

  return {
    supportLevel: 'automated',
    dialMode: 'automated',
    currentCall: 'unknown',
    selfTestAgeMs: null,
    rows: [
      pass('supported_os'),
      pass('adapter_contract'),
      phoneAppReady
        ? pass('call_app')
        : { key: 'call_app', status: 'fail', blocker: { code: 'native_app_not_ready', action: 'contact_support' } },
      unknown('call_app_onboarding'),
      unknown('phone_reachability'),
      pass('connectivity'),
      unknown('accessibility'),
      unknown('automation'),
      inputInventoryProven ? pass('microphone') : audioFail('microphone'),
      outputInventoryProven ? pass('output') : audioFail('output'),
      captureProven ? pass('capture') : audioFail('capture'),
      phase === 'contention' ? contentionFail('audio_route') : audioFail('audio_route'),
      audioFail('self_test'),
      unknown('current_call'),
      unknown('compatibility'),
    ],
  };
}

function connectivityBlockedReadiness({ platform, fs }) {
  const base = createReadiness({ platform, fs });
  const phoneAppReady = base.rows.find((row) => row.key === 'call_app')?.status === 'pass';
  const pass = (key) => ({ key, status: 'pass' });
  const unknown = (key) => ({ key, status: 'unknown' });
  return {
    supportLevel: 'automated',
    dialMode: 'automated',
    currentCall: 'unknown',
    selfTestAgeMs: null,
    rows: [
      pass('supported_os'),
      pass('adapter_contract'),
      phoneAppReady
        ? pass('call_app')
        : { key: 'call_app', status: 'fail', blocker: { code: 'native_app_not_ready', action: 'contact_support' } },
      unknown('call_app_onboarding'),
      unknown('phone_reachability'),
      { key: 'connectivity', status: 'fail', blocker: { code: 'connectivity_unavailable', action: 'restore_connectivity' } },
      unknown('accessibility'),
      unknown('automation'),
      unknown('microphone'),
      unknown('output'),
      unknown('capture'),
      unknown('audio_route'),
      unknown('self_test'),
      unknown('current_call'),
      unknown('compatibility'),
    ],
  };
}

function automatedReadiness({ platform, fs, probe, mediaPreflight }) {
  const base = createReadiness({ platform, fs });
  if (platform !== 'darwin') return base;
  if (mediaPreflight.ready !== true) {
    return mediaBlockedReadiness({ platform, fs, mediaPreflight });
  }
  const phoneAppReady = base.rows.find((row) => row.key === 'call_app')?.status === 'pass';
  if (!phoneAppReady || !probe || probe.ok !== true) {
    // `probe` is null only when the native probe call itself failed to
    // complete at all (timeout, crash, or any other automation error) --
    // distinct from a probe that ran and reported a specific row false.
    // Folding both into the same accessibility/audio-route blocker codes
    // was actively misleading: a slow or cold Phone.app launch that simply
    // exceeded the probe's own timeout was reported to the user as missing
    // Accessibility permission and missing audio routes, neither of which
    // was actually true. Report one honest "couldn't determine status,
    // retry" blocker for those rows instead when the probe never ran.
    const probeFailedToRun = phoneAppReady && !probe;
    // Reading either audio menu item proves Accessibility works, so a missing
    // Keypad is then a Phone layout problem, not a permission one.
    const menuWasRead = probe?.inputAvailable === true || probe?.outputAvailable === true;
    const automationBlocker = probeFailedToRun || menuWasRead
      ? { code: 'native_app_not_ready', action: 'retry_later' }
      : { code: 'accessibility_permission_required', action: 'open_settings' };
    const audioBlocker = probeFailedToRun
      ? { code: 'native_app_not_ready', action: 'retry_later' }
      : { code: 'audio_route_unavailable', action: 'retry_later' };
    return {
      supportLevel: 'automated',
      dialMode: 'automated',
      currentCall: probe?.currentCall === 'busy' ? 'busy' : 'unknown',
      selfTestAgeMs: null,
      rows: [
        { key: 'supported_os', status: 'pass' },
        { key: 'adapter_contract', status: 'pass' },
        phoneAppReady
          ? { key: 'call_app', status: 'pass' }
          : { key: 'call_app', status: 'fail', blocker: { code: 'native_app_not_ready', action: 'contact_support' } },
        probe?.keypad === true
          ? { key: 'automation', status: 'pass' }
          : { key: 'automation', status: 'fail', blocker: automationBlocker },
        probe?.inputAvailable === true
          ? { key: 'microphone', status: 'pass' }
          : { key: 'microphone', status: 'fail', blocker: audioBlocker },
        probe?.outputAvailable === true
          ? { key: 'output', status: 'pass' }
          : { key: 'output', status: 'fail', blocker: audioBlocker },
        probe?.currentCall === 'busy'
          ? { key: 'current_call', status: 'fail', blocker: { code: 'current_call_busy', action: 'end_existing_call' } }
          : { key: 'current_call', status: 'unknown' },
      ],
    };
  }
  const currentCall = probe.currentCall === 'busy' ? 'busy' : 'idle';
  const pass = (key) => ({ key, status: 'pass' });
  return {
    supportLevel: 'automated',
    dialMode: 'automated',
    currentCall,
    selfTestAgeMs: 0,
    compatibility: {
      platform: 'darwin',
      osBuild: String(os.release()).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64) || 'unknown',
      appBuild: 'phone-automation-dev-v1',
    },
    rows: [
      pass('supported_os'), pass('adapter_contract'), pass('call_app'), pass('call_app_onboarding'),
      pass('phone_reachability'), pass('connectivity'), pass('accessibility'), pass('automation'),
      pass('microphone'), pass('output'), pass('capture'), pass('audio_route'), pass('self_test'),
      currentCall === 'idle'
        ? pass('current_call')
        : { key: 'current_call', status: 'fail', blocker: { code: 'current_call_busy', action: 'end_existing_call' } },
      pass('compatibility'),
    ],
  };
}

/**
 * Create the narrow Phone/Continuity adapter.
 *
 * `openExternal` must be Electron's `shell.openExternal` (or a hermetic test
 * double). It receives one exact argument: `tel:<validated E.164>`. The
 * normal path owns no automatic dial/hangup/observation capability. The
 * separately gated development path may use the fixed Phone automation runner
 * below, while preserving the same opaque controller boundary.
 */
function createMacosContinuityAssistedAdapter({
  capabilityKey,
  openExternal,
  automatedPhoneEnabled = false,
  // Electron selects the reviewed Keypad action for automatic development
  // calls. Keep tel: as a fixed, separately testable explicit option; never
  // retry either surface after an ambiguous native action.
  automatedDialStrategy = 'keypad',
  phoneAutomation = automatedPhoneEnabled ? createMacosPhoneAutomationRunner() : null,
  wifiReadiness = automatedPhoneEnabled ? createMacosWifiReadinessProbe() : null,
  mediaPreflight = null,
  // 'spotlight' strategy only: opens the call, and waits for the AI voice.
  spotlightDialer = null,
  voiceReady = null,
  fs = fsDefault,
  platform = process.platform,
  now = Date.now,
} = {}) {
  // Validate immutable dependencies at creation, not after a target has been
  // decrypted. This makes configuration failure target-independent.
  decodeCapabilityKey(capabilityKey);
  if (!AUTOMATED_DIAL_STRATEGIES.has(automatedDialStrategy)) {
    throw new TypeError('The Local Concierge automated dial strategy is invalid.');
  }
  if (!fs || typeof fs.existsSync !== 'function' || typeof openExternal !== 'function' || typeof now !== 'function'
    || (automatedPhoneEnabled && (!phoneAutomation
      || typeof phoneAutomation.probe !== 'function'
      || (automatedDialStrategy !== 'spotlight' && typeof phoneAutomation.dial !== 'function')
      || (automatedDialStrategy !== 'keypad' && typeof phoneAutomation.prepareForExternalDial !== 'function')
      || (automatedDialStrategy === 'spotlight'
        && (typeof spotlightDialer?.dial !== 'function' || typeof voiceReady?.wait !== 'function'))
      || typeof phoneAutomation.monitor !== 'function'
      || typeof phoneAutomation.monitorEnd !== 'function'
      || (phoneAutomation.reconcileIdle !== undefined && typeof phoneAutomation.reconcileIdle !== 'function')
      || typeof phoneAutomation.hangup !== 'function'
      || (phoneAutomation.dispose !== undefined && typeof phoneAutomation.dispose !== 'function')
      || (phoneAutomation.ensureAppOpen !== undefined && typeof phoneAutomation.ensureAppOpen !== 'function')
      || typeof wifiReadiness !== 'function'
      || typeof mediaPreflight !== 'function'))) {
    throw new TypeError('The Local Concierge macOS handoff adapter dependencies are invalid.');
  }

  const usedNonceUntil = new Map();
  let activeAutomaticScope = null;
  let activeAutomaticReport = null;
  let activeDialTask = null;
  let activeMonitorTask = null;
  let activeHangupTask = null;

  function pruneUsedNonces(at) {
    for (const [nonce, expiry] of usedNonceUntil) {
      if (expiry <= at) usedNonceUntil.delete(nonce);
    }
  }

  async function readinessInput() {
    if (!automatedPhoneEnabled) return createReadiness({ platform, fs });
    // Launch Phone immediately, before the Wi-Fi and media-preflight gates
    // below even run, and wait for it to actually finish opening (its own
    // short settle delay when freshly launched, skipped when already
    // running) before moving on. Those gates can fail (or simply take a
    // while) for reasons that have nothing to do with Phone, and
    // phoneAutomation.probe() only ever launches Phone itself once both
    // gates already passed -- a slow or failing gate previously meant Phone
    // never even started launching. Best-effort: a failure here never blocks
    // or fails this readiness check, and phoneAutomation.probe()'s own
    // launch is still the sole authority on whether Phone is actually ready.
    if (typeof phoneAutomation?.ensureAppOpen === 'function') {
      try { await phoneAutomation.ensureAppOpen(); } catch { /* best-effort only */ }
    }
    let wifi = null;
    try { wifi = await wifiReadiness(); } catch { /* bounded failure below */ }
    // Cellular relay through the macOS Phone app requires the Mac Wi-Fi radio
    // to be on. Check this fixed, read-only prerequisite before Chromium,
    // Phone accessibility, target decryption, or system-audio mutation.
    if (!isPlainObject(wifi) || !hasExactKeys(wifi, ['ready']) || wifi.ready !== true) {
      return connectivityBlockedReadiness({ platform, fs });
    }
    let media = null;
    try { media = normalizeMediaPreflight(await mediaPreflight()); } catch { /* bounded failure below */ }
    if (!media) media = normalizeMediaPreflight(null);
    // A renderer proof is fresh for every readiness call. If it cannot prove
    // the exact capture and sink now, do not activate Phone, decrypt a target,
    // or let the dial runner mutate process-global system defaults.
    if (media.ready !== true) return automatedReadiness({ platform, fs, probe: null, mediaPreflight: media });
    let probe = null;
    try { probe = await phoneAutomation.probe(); } catch { /* mapped to bounded readiness below */ }
    return automatedReadiness({ platform, fs, probe, mediaPreflight: media });
  }

  async function handoff(command) {
    const scope = handoffCommand(command);
    const readiness = await readinessInput();
    const supported = readiness.rows.find((row) => row.key === 'supported_os');
    const app = readiness.rows.find((row) => row.key === 'call_app');
    if (supported?.status !== 'pass') {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'unsupported_platform', action: 'contact_support' } };
    }
    if (app?.status !== 'pass') {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'native_app_not_ready', action: 'contact_support' } };
    }

    const payload = openSealedCapability({
      capabilityKey,
      dialCapability: scope.dialCapability,
      operation: scope,
      now,
    });
    const expiry = parseCanonicalUtcInstant(payload.expiresAt);
    const at = safeNow(now);
    pruneUsedNonces(at);
    if (usedNonceUntil.has(payload.nonce)) {
      adapterError('The local concierge handoff capability was already used.', 'macos_capability_replayed');
    }
    // Spend before requesting the external app. A rejected promise is
    // ambiguous from the perspective of a native surface, so callers must
    // mint a new explicit capability rather than replay the old one.
    usedNonceUntil.set(payload.nonce, expiry);
    const uri = `tel:${payload.phone}`;
    try {
      await Promise.resolve(openExternal(uri));
    } catch {
      adapterError('The local concierge external handoff could not be confirmed.', 'macos_handoff_unavailable');
    }

    const observation = Object.freeze({
      state: 'handoff_dispatched',
      evidenceKind: 'external_handoff_requested',
    });
    try {
      scope.report(observation);
    } catch {
      // Reporting is controller bookkeeping only. The external handoff was
      // already dispatched and must not be retried because an observer failed.
    }
    return observation;
  }

  async function dial(command) {
    if (!automatedPhoneEnabled) {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'policy_disabled', action: 'contact_support' } };
    }
    const scope = automaticDialCommand(command);
    const payload = openSealedCapability({
      capabilityKey,
      dialCapability: scope.dialCapability,
      operation: scope,
      now,
    });
    const expiry = parseCanonicalUtcInstant(payload.expiresAt);
    const at = safeNow(now);
    pruneUsedNonces(at);
    if (usedNonceUntil.has(payload.nonce)) {
      adapterError('The local concierge dial capability was already used.', 'macos_capability_replayed');
    }
    usedNonceUntil.set(payload.nonce, expiry);
    if (activeAutomaticScope) {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'current_call_busy', action: 'end_existing_call' } };
    }
    // Bind the operation before entering Phone. A direct URL request or
    // Keypad action can fail after a native UI effect; retaining the exact
    // scope is what lets the controller make one bounded semantic hangup and
    // prove idle instead of becoming permanently interlocked.
    activeAutomaticScope = Object.freeze({
      operationId: scope.operationId,
      campaignId: scope.campaignId,
      attemptId: scope.attemptId,
      candidateId: scope.candidateId,
    });
    activeAutomaticReport = scope.report;
    const dialTask = {
      abortController: new AbortController(),
      promise: null,
    };
    let dialingReported = false;
    const reportDialing = () => {
      if (dialingReported || dialTask.abortController.signal.aborted) return;
      dialingReported = true;
      try {
        scope.report(Object.freeze({ state: 'dialing', evidenceKind: 'dial_requested' }));
      } catch { /* controller bookkeeping only */ }
    };
    dialTask.promise = Promise.resolve().then(async () => {
      if (automatedDialStrategy === 'keypad') {
        return phoneAutomation.dial(payload.phone, {
          signal: dialTask.abortController.signal,
          onAudioRouteLeased: reportDialing,
        });
      }

      // Keep the exact audio lease and no-call Phone preflight in the native
      // runner before handing macOS the sealed target. A resolved tel: request
      // is only a direct dial request; monitor() below is still the sole
      // source of connected/ended lifecycle evidence.
      const prepared = await phoneAutomation.prepareForExternalDial({
        signal: dialTask.abortController.signal,
      });
      if (!prepared || prepared.ok !== true || prepared.state !== 'ready') return prepared;
      if (dialTask.abortController.signal.aborted) return undefined;
      if (automatedDialStrategy === 'spotlight') {
        const { signal } = dialTask.abortController;
        // The audio route is ours, so the voice can connect now. Dialing only
        // starts once it has: the person answering is never met by silence.
        const ready = voiceReady.wait(scope.campaignId, { timeoutMs: VOICE_READY_TIMEOUT_MS, signal });
        reportDialing();
        try {
          if (await ready !== true) throw new Error('voice_not_ready');
          await spotlightDialer.dial(payload.phone, { signal });
          await phoneAutomation.confirmExternalDial?.({ signal });
        } catch (error) {
          // Nothing is left to hang up when the call was never opened.
          if (!signal.aborted) await phoneAutomation.release?.();
          throw error;
        }
        return { ok: true, state: 'dialing' };
      }
      await Promise.resolve(openExternal(`tel:${payload.phone}`));
      return { ok: true, state: 'dialing' };
    });
    activeDialTask = dialTask;
    let started;
    try {
      started = await dialTask.promise;
    } catch {
      if (dialTask.abortController.signal.aborted) return undefined;
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'adapter_dial_failed', action: 'take_over' },
      };
    } finally {
      if (activeDialTask === dialTask) activeDialTask = null;
    }
    // A test double may not reject immediately on AbortSignal and an OS child
    // can race with termination. Even if it eventually reports success, a
    // concurrent cleanup owns the lifecycle now: do not emit dial evidence or
    // start a new monitor after cancellation.
    if (dialTask.abortController.signal.aborted) return undefined;
    // A concurrent Stop may have cancelled this task and already verified
    // idle. Never let a late child result start a monitor for a released or
    // replaced operation.
    if (!activeAutomaticScope || !sameScope(activeAutomaticScope, scope)) {
      return undefined;
    }
    if (!started || started.ok !== true || started.state !== 'dialing') {
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'adapter_dial_failed', action: 'take_over' },
      };
    }
    reportDialing();
    const monitorTask = {
      abortController: new AbortController(),
      promise: null,
    };
    monitorTask.promise = Promise.resolve()
      .then(() => phoneAutomation.monitor({ signal: monitorTask.abortController.signal }))
      .then(async (result) => {
        if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
        const observation = result?.ok === true && result.state === 'connected'
          ? { state: 'connected', evidenceKind: 'connected_observed' }
          : result?.ok === true && result.state === 'ended'
            ? { state: 'ended', evidenceKind: 'idle_observed' }
            : {
                state: 'unknown',
                evidenceKind: 'adapter_state_unknown',
                blocker: { code: 'adapter_state_unknown', action: 'take_over' },
              };
        try { scope.report(observation); } catch { /* controller bookkeeping only */ }
        if (observation.state === 'ended') {
          activeAutomaticScope = null;
          activeAutomaticReport = null;
          return;
        }
        // An unverified connection is not proof that no call exists. On builds
        // whose live-call surface this adapter cannot read, giving up here left
        // a real call unobserved forever: the hangup was never noticed and the
        // campaign waited on a finished call. Keep observing for idle in that
        // case too. The reported state is unchanged; only the observer lives on.
        if (observation.state !== 'connected' && observation.state !== 'unknown') return;

        // Connection proof is an intermediate state, not the end of native
        // ownership. Keep one cancellable observer alive until Phone has been
        // continuously idle, otherwise a completed call leaves the controller
        // permanently `connected` and every later exact user call is rejected.
        const ended = await phoneAutomation.monitorEnd({
          signal: monitorTask.abortController.signal,
        });
        if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
        const terminalObservation = ended?.ok === true && ended.state === 'ended'
          ? { state: 'ended', evidenceKind: 'idle_observed' }
          : {
              state: 'unknown',
              evidenceKind: 'adapter_state_unknown',
              blocker: { code: 'adapter_state_unknown', action: 'take_over' },
            };
        try { scope.report(terminalObservation); } catch { /* controller bookkeeping only */ }
        if (terminalObservation.state === 'ended') {
          activeAutomaticScope = null;
          activeAutomaticReport = null;
        }
      })
      .catch(() => {
        if (monitorTask.abortController.signal.aborted) return;
        if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
        try {
          scope.report({
            state: 'unknown',
            evidenceKind: 'adapter_state_unknown',
            blocker: { code: 'adapter_state_unknown', action: 'take_over' },
          });
        } catch { /* bookkeeping */ }
      })
      .finally(() => {
        if (activeMonitorTask === monitorTask) activeMonitorTask = null;
      });
    activeMonitorTask = monitorTask;
    return Object.freeze({ state: 'dialing', evidenceKind: 'dial_requested' });
  }

  async function watchInbound() {
    if (!automatedPhoneEnabled || typeof phoneAutomation?.watchInbound !== 'function') {
      adapterError('Inbound answering is unsupported by this macOS adapter.', 'inbound_answer_unsupported');
    }
    if (activeAutomaticScope) return Object.freeze({ state: 'busy' });
    const result = await phoneAutomation.watchInbound();
    if (!result || result.ok !== true || !['ringing', 'idle', 'busy'].includes(result.state)) {
      adapterError('The macOS inbound watch returned an invalid result.', 'adapter_state_unknown');
    }
    return Object.freeze({ state: result.state });
  }

  async function answer(command) {
    if (!automatedPhoneEnabled || typeof phoneAutomation?.answer !== 'function') {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'inbound_answer_unsupported', action: 'contact_support' } };
    }
    const scope = inboundAnswerCommand(command);
    if (activeAutomaticScope) {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'current_call_busy', action: 'end_existing_call' } };
    }
    activeAutomaticScope = Object.freeze({
      operationId: scope.operationId,
      campaignId: scope.campaignId,
      attemptId: scope.attemptId,
      candidateId: scope.candidateId,
    });
    activeAutomaticReport = scope.report;
    const answerTask = { abortController: new AbortController(), promise: null };
    answerTask.promise = Promise.resolve().then(() => phoneAutomation.answer({
      signal: answerTask.abortController.signal,
    }));
    // The shared hangup path must drain any write-capable AX child before it
    // presses End. Reuse the existing native-action slot for that discipline.
    activeDialTask = answerTask;
    let answered;
    try {
      answered = await answerTask.promise;
    } catch {
      if (answerTask.abortController.signal.aborted) return undefined;
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'answer_unverified', action: 'take_over' },
      };
    } finally {
      if (activeDialTask === answerTask) activeDialTask = null;
    }
    if (answerTask.abortController.signal.aborted) return undefined;
    if (!activeAutomaticScope || !sameScope(activeAutomaticScope, scope)) return undefined;
    if (!answered || answered.ok !== true || answered.state !== 'connected') {
      if (answered?.ok === false
        && (answered.code === 'phone_inbound_call_not_ringing' || answered.code === 'phone_answer_control_press_failed')) {
        activeAutomaticScope = null;
        activeAutomaticReport = null;
        return {
          state: 'blocked',
          evidenceKind: 'adapter_blocked',
          blocker: { code: 'inbound_call_not_ringing', action: 'retry_later' },
        };
      }
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'answer_unverified', action: 'take_over' },
      };
    }
    const connected = Object.freeze({ state: 'connected', evidenceKind: 'connected_observed' });
    try { scope.report(connected); } catch { /* controller bookkeeping only */ }
    const monitorTask = { abortController: new AbortController(), promise: null };
    monitorTask.promise = Promise.resolve()
      .then(() => phoneAutomation.monitorEnd({ signal: monitorTask.abortController.signal }))
      .then((result) => {
        if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
        const observation = result?.ok === true && result.state === 'ended'
          ? { state: 'ended', evidenceKind: 'idle_observed' }
          : {
              state: 'unknown',
              evidenceKind: 'adapter_state_unknown',
              blocker: { code: 'adapter_state_unknown', action: 'take_over' },
            };
        try { scope.report(observation); } catch { /* controller bookkeeping only */ }
        if (observation.state === 'ended') {
          activeAutomaticScope = null;
          activeAutomaticReport = null;
        }
      })
      .catch(() => {
        if (monitorTask.abortController.signal.aborted) return;
        if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
        try {
          scope.report({
            state: 'unknown',
            evidenceKind: 'adapter_state_unknown',
            blocker: { code: 'adapter_state_unknown', action: 'take_over' },
          });
        } catch { /* controller bookkeeping only */ }
      })
      .finally(() => {
        if (activeMonitorTask === monitorTask) activeMonitorTask = null;
      });
    activeMonitorTask = monitorTask;
    return connected;
  }

  async function hangup(command) {
    if (!automatedPhoneEnabled) {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'policy_disabled', action: 'contact_support' } };
    }
    const scope = hangupCommand(command);
    if (activeHangupTask && sameScope(activeHangupTask.scope, scope)) {
      return activeHangupTask.promise;
    }
    if (!activeAutomaticScope || !sameScope(activeAutomaticScope, scope)) {
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'hangup_unverified', action: 'take_over' },
      };
    }
    const hangupTask = {
      scope: Object.freeze({
        operationId: scope.operationId,
        campaignId: scope.campaignId,
        attemptId: scope.attemptId,
        candidateId: scope.candidateId,
      }),
      promise: null,
    };
    hangupTask.promise = (async () => {
      // A still-running dial child can write to Phone, so it must be cancelled
      // and drained before cleanup is allowed to issue End Call. The monitor is
      // observation-only, however, and macOS can take seconds to acknowledge a
      // killed JXA read. Cancel it but do not make an agent-authorized hangup
      // wait for that read-only observer; its aborted continuation cannot emit
      // a late lifecycle report.
      const dialTasks = [activeDialTask].filter(Boolean);
      if (activeMonitorTask) activeMonitorTask.abortController.abort();
      for (const task of dialTasks) task.abortController.abort();
      if (dialTasks.length) await Promise.allSettled(dialTasks.map((task) => task.promise));

      const ended = Object.freeze({ state: 'ended', evidenceKind: 'idle_observed' });
      // A monitor for this same scope may have produced valid idle evidence
      // while it was being drained. That is already sufficient and must not
      // be turned into a second native hangup.
      if (!activeAutomaticScope) return ended;
      if (!sameScope(activeAutomaticScope, scope)) {
        return {
          state: 'unknown',
          evidenceKind: 'adapter_state_unknown',
          blocker: { code: 'hangup_unverified', action: 'take_over' },
        };
      }

      let result;
      try {
        // Reconciliation is observation-only: it must never press End Call or
        // repeat a dial. Normal Stop/hangup keeps the semantic click path.
        result = scope.reconcileIdleOnly
          ? (typeof phoneAutomation.reconcileIdle === 'function'
              ? await phoneAutomation.reconcileIdle()
              : null)
          : await phoneAutomation.hangup();
      } catch {
        return {
          state: 'unknown',
          evidenceKind: 'adapter_state_unknown',
          blocker: { code: 'hangup_unverified', action: 'take_over' },
        };
      }
      if (!result || result.ok !== true || result.state !== 'ended') {
        return {
          state: 'unknown',
          evidenceKind: 'adapter_state_unknown',
          blocker: { code: 'hangup_unverified', action: 'take_over' },
        };
      }
      try { scope.report(ended); } catch { /* controller bookkeeping only */ }
      if (activeAutomaticScope && sameScope(activeAutomaticScope, scope)) {
        activeAutomaticScope = null;
        activeAutomaticReport = null;
      }
      return ended;
    })().finally(() => {
      if (activeHangupTask === hangupTask) activeHangupTask = null;
    });
    activeHangupTask = hangupTask;
    return hangupTask.promise;
  }

  async function releaseInbound(command) {
    if (!automatedPhoneEnabled || typeof phoneAutomation?.release !== 'function') {
      return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'inbound_answer_unsupported', action: 'contact_support' } };
    }
    const scope = inboundReleaseCommand(command);
    if (!activeAutomaticScope || !sameScope(activeAutomaticScope, scope)) {
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'adapter_state_unknown', action: 'take_over' },
      };
    }
    // Stop the passive observer before releasing the route. It has no call
    // control and its cancellation cannot produce a late terminal report once
    // the owning scope is cleared below.
    if (activeMonitorTask) activeMonitorTask.abortController.abort();
    let released;
    try {
      released = await phoneAutomation.release();
    } catch {
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'adapter_state_unknown', action: 'take_over' },
      };
    }
    if (!released || released.ok !== true || released.state !== 'ended') {
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'adapter_state_unknown', action: 'take_over' },
      };
    }
    const ended = Object.freeze({ state: 'ended', evidenceKind: 'operator_confirmed_end' });
    try { scope.report(ended); } catch { /* controller bookkeeping only */ }
    if (activeAutomaticScope && sameScope(activeAutomaticScope, scope)) {
      activeAutomaticScope = null;
      activeAutomaticReport = null;
    }
    return ended;
  }

  return Object.freeze({
    id: automatedPhoneEnabled
      ? 'macos-phone-accessibility-automated-dev-v1'
      : 'macos-phone-continuity-assisted-handoff-v1',
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    probe: async () => readinessInput(),
    selfTest: async () => readinessInput(),
    dial,
    answer,
    watchInbound,
    releaseInbound,
    handoff,
    hangup,
    dispose: async () => {
      const tasks = [activeDialTask, activeMonitorTask].filter(Boolean);
      for (const task of tasks) task.abortController.abort();
      if (tasks.length) await Promise.allSettled(tasks.map((task) => task.promise));
      if (activeHangupTask) await Promise.resolve(activeHangupTask.promise);

      // The default runner owns a process-global system-audio lease. Its
      // dispose is awaited so host/app shutdown cannot leave the user's
      // defaults pointed at BlackHole after the native controller is gone.
      // A failed restore rejects before scope is cleared, preserving a
      // fail-closed retryable state for the controller's bounded teardown.
      if (automatedPhoneEnabled && typeof phoneAutomation.dispose === 'function') {
        await phoneAutomation.dispose();
      }
      activeAutomaticScope = null;
      activeAutomaticReport = null;
      activeDialTask = null;
      activeMonitorTask = null;
      activeHangupTask = null;
    },
  });
}

module.exports = {
  MACOS_CONTINUITY_CAPABILITY_VERSION,
  MACOS_CONTINUITY_CAPABILITY_AAD,
  MACOS_CONTINUITY_CAPABILITY_KEY_BYTES,
  MACOS_CONTINUITY_CAPABILITY_IV_BYTES,
  MACOS_CONTINUITY_CAPABILITY_TAG_BYTES,
  MACOS_CONTINUITY_CAPABILITY_TOKEN_FORMAT,
  MACOS_PHONE_APP_PATHS,
  usesFaceTimeCalling,
  usesSpotlightDialing,
  LocalConciergeMacosAdapterError,
  // The sealed capability format is platform-neutral at the host boundary.
  // Windows Phone Link uses the same one-launch key and scope checks; keep the
  // implementation here exported until the shared capability module lands.
  openSealedCapability,
  sealMacosContinuityDialCapability,
  createMacosContinuityAssistedAdapter,
};

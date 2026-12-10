'use strict';

// Electron-main-process-only HTTP boundary for the Local Concierge native
// controller.  This is deliberately a tiny, authenticated IPv4 loopback
// surface instead of an IPC bridge: only the Next server receives the launch
// URL/token, and only fixed opaque controller commands are accepted.
//
// It does not accept a phone number, URI, device name, selector, script, or
// arbitrary endpoint.  The controller is responsible for resolving an opaque
// dial capability to an already-pinned target in a future reviewed adapter.

const crypto = require('node:crypto');
const http = require('node:http');

const {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
  MAX_REQUEST_BYTES,
  MAX_SELF_TEST_AGE_MS,
  CALL_STATES,
  DIAL_MODES,
  SUPPORT_LEVELS,
  CURRENT_CALL_STATES,
  READINESS_STATUSES,
  READINESS_ROW_KEYS,
  BLOCKER_CODES,
  BLOCKER_ACTIONS,
  LocalConciergeProtocolError,
  validateDialRequest,
  validateAnswerRequest,
  validateInboundReleaseRequest,
  validateHandoffRequest,
  validateHangupRequest,
  validateReconcileRequest,
  publicOperationScope,
} = require('./local-concierge-protocol');
const {
  LocalConciergeCallControllerError,
  createLocalConciergeCallController,
} = require('./local-concierge-main');

const LOCAL_CONCIERGE_HOST_TOKEN_HEADER = 'x-cortex-local-concierge-host-token';
const LOCAL_CONCIERGE_HOST_PATHS = Object.freeze({
  readiness: '/v1/local-concierge/readiness',
  selfTest: '/v1/local-concierge/self-test',
  dial: '/v1/local-concierge/dial',
  inboundWatch: '/v1/local-concierge/inbound/watch',
  answer: '/v1/local-concierge/answer',
  inboundRelease: '/v1/local-concierge/inbound/release',
  handoff: '/v1/local-concierge/handoff',
  hangup: '/v1/local-concierge/hangup',
  reconcile: '/v1/local-concierge/reconcile',
  status: '/v1/local-concierge/status',
  windowsInboundState: '/v1/local-concierge/windows/inbound/state',
  windowsInboundEnable: '/v1/local-concierge/windows/inbound/enable',
  windowsInboundDisable: '/v1/local-concierge/windows/inbound/disable',
  windowsInboundPending: '/v1/local-concierge/windows/inbound/pending',
  windowsInboundMediaState: '/v1/local-concierge/windows/inbound/media-state',
  windowsInboundComplete: '/v1/local-concierge/windows/inbound/complete',
  windowsInboundNoteSaved: '/v1/local-concierge/windows/inbound/note-saved',
  windowsInboundEnd: '/v1/local-concierge/windows/inbound/end',
});

const MAX_HOST_REQUEST_BYTES = Math.min(MAX_REQUEST_BYTES, 12 * 1024);
const MAX_HOST_RESPONSE_BYTES = 24 * 1024;
const MAX_NESTING = 32;
const MAX_TOKEN_BYTES = 512;
const SAFE_CONTROLLER_CODES = new Set([
  ...BLOCKER_CODES,
  'operation_not_found',
  'operation_busy',
  'operation_conflict',
  'invalid_request',
]);
const STATUS_FIELDS = Object.freeze([
  'protocolVersion',
  'active',
  'blocksNewCalls',
  'state',
  'sequence',
  'operation',
  'blocker',
  'dialMode',
]);
const READINESS_FIELDS = Object.freeze([
  'protocolVersion',
  'checkedAt',
  'supportLevel',
  'dialMode',
  'currentCall',
  'rows',
  'selfTestAgeMs',
  'compatibilityAllowlisted',
  'readyForManualHandoff',
  'readyForAssisted',
  'readyForAutomated',
  'readyForUnattended',
  'readyForDial',
]);
const AUTOMATED_NOT_APPLICABLE_ROWS = new Set(['accessibility']);

class LocalConciergeHostError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = 'LocalConciergeHostError';
    this.code = code;
    this.status = status;
  }
}

function hostError(code, status) {
  throw new LocalConciergeHostError(code, status);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function createLaunchToken() {
  // base64url is token-safe for both an HTTP field value and the server-only
  // Next process environment.  It is never returned in an HTTP envelope.
  return crypto.randomBytes(32).toString('base64url');
}

function assertLaunchToken(value) {
  if (
    typeof value !== 'string'
    || Buffer.byteLength(value, 'utf8') < 32
    || Buffer.byteLength(value, 'utf8') > MAX_TOKEN_BYTES
    || !/^[A-Za-z0-9._-]+$/.test(value)
  ) {
    throw new TypeError('The Local Concierge host token is invalid.');
  }
  return value;
}

function rawHeaderValues(request, name) {
  const values = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index].toLowerCase() === name) values.push(request.rawHeaders[index + 1]);
  }
  return values;
}

function tokenMatches(expectedToken, request) {
  // Hashing first gives timingSafeEqual two same-sized values even for missing,
  // duplicated, malformed, or wrong-length credentials.  Header *shape* is
  // checked after that constant-sized comparison; it must not turn a body
  // parse into an authentication oracle.
  const values = rawHeaderValues(request, LOCAL_CONCIERGE_HOST_TOKEN_HEADER);
  const supplied = values.length === 1 && typeof values[0] === 'string' ? values[0] : '';
  const expectedDigest = crypto.createHash('sha256').update(expectedToken, 'utf8').digest();
  const suppliedDigest = crypto.createHash('sha256').update(supplied, 'utf8').digest();
  const digestsMatch = crypto.timingSafeEqual(expectedDigest, suppliedDigest);
  return values.length === 1
    && Buffer.byteLength(supplied, 'utf8') >= 32
    && Buffer.byteLength(supplied, 'utf8') <= MAX_TOKEN_BYTES
    && /^[A-Za-z0-9._-]+$/.test(supplied)
    && digestsMatch;
}

function writeEnvelope(response, status, envelope) {
  let body;
  try {
    body = JSON.stringify(envelope);
  } catch {
    body = JSON.stringify({
      protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
      ok: false,
      error: { code: 'controller_invalid_response' },
    });
    status = 502;
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_HOST_RESPONSE_BYTES) {
    body = JSON.stringify({
      protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
      ok: false,
      error: { code: 'controller_invalid_response' },
    });
    status = 502;
  }
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body, 'utf8'),
    'cache-control': 'no-store',
    // This local, token-authenticated host intentionally does not advertise
    // browser cross-origin access.
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

function writeSuccess(response, result) {
  writeEnvelope(response, 200, {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    ok: true,
    result,
  });
}

function writeFailure(response, status, code) {
  writeEnvelope(response, status, {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    ok: false,
    error: { code },
  });
}

function routeFor(request) {
  let parsed;
  try {
    parsed = new URL(request.url || '', 'http://127.0.0.1');
  } catch {
    return null;
  }
  if (parsed.search || parsed.hash) return null;
  const pathname = parsed.pathname;
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.readiness) return { name: 'readiness', method: 'GET', body: 'none' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.selfTest) return { name: 'selfTest', method: 'POST', body: 'none' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.status) return { name: 'status', method: 'GET', body: 'none' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.dial) return { name: 'dial', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.inboundWatch) return { name: 'inboundWatch', method: 'GET', body: 'none' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.answer) return { name: 'answer', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.inboundRelease) return { name: 'inboundRelease', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.handoff) return { name: 'handoff', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.hangup) return { name: 'hangup', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.reconcile) return { name: 'reconcile', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundState) return { name: 'windowsInboundState', method: 'GET', body: 'none' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundEnable) return { name: 'windowsInboundEnable', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundDisable) return { name: 'windowsInboundDisable', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundPending) return { name: 'windowsInboundPending', method: 'GET', body: 'none' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundMediaState) return { name: 'windowsInboundMediaState', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundComplete) return { name: 'windowsInboundComplete', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundNoteSaved) return { name: 'windowsInboundNoteSaved', method: 'POST', body: 'json' };
  if (pathname === LOCAL_CONCIERGE_HOST_PATHS.windowsInboundEnd) return { name: 'windowsInboundEnd', method: 'POST', body: 'json' };
  return null;
}

function sanitizeWindowsInboundState(value) {
  const services = new Set(['disabled', 'starting', 'watching', 'enabled_not_ready', 'stopping', 'recovering']);
  const readiness = new Set(['ready', 'not_ready', 'unknown']);
  const phases = new Set(['preparing_media', 'answering', 'connected', 'conversing', 'ending']);
  if (!value || value.platform !== 'windows' || typeof value.available !== 'boolean'
    || typeof value.enabled !== 'boolean' || !services.has(value.service)
    || !readiness.has(value.readiness) || typeof value.activeCall !== 'boolean'
    || (value.callPhase !== null && !phases.has(value.callPhase))
    || (value.blockerCode !== undefined && (typeof value.blockerCode !== 'string' || !/^[a-z0-9_]{1,80}$/.test(value.blockerCode)))) {
    hostError('controller_invalid_response', 502);
  }
  return Object.freeze({
    platform: 'windows',
    available: value.available,
    enabled: value.enabled,
    service: value.service,
    readiness: value.readiness,
    activeCall: value.activeCall,
    callPhase: value.callPhase,
    ...(value.blockerCode ? { blockerCode: value.blockerCode } : {}),
  });
}

function sanitizeWindowsInboundPending(value) {
  if (!Array.isArray(value) || value.length > 1) hostError('controller_invalid_response', 502);
  return Object.freeze(value.map((item) => {
    if (!item || typeof item !== 'object'
      || !hasExactKeys(item, ['owner', 'campaignId', 'phonePlatform', 'callKind', 'dialStartedAt', 'nativeConnected'])
      || !hasExactKeys(item.owner, ['provider', 'sessionId'])
      || item.owner.provider !== 'codex'
      || typeof item.owner.sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(item.owner.sessionId)
      || item.campaignId !== item.owner.sessionId || item.phonePlatform !== 'windows' || item.callKind !== 'windows-inbound'
      || typeof item.dialStartedAt !== 'string' || Number.isNaN(Date.parse(item.dialStartedAt))
      || typeof item.nativeConnected !== 'boolean') hostError('controller_invalid_response', 502);
    return Object.freeze({
      owner: Object.freeze({ provider: 'codex', sessionId: item.owner.sessionId }),
      campaignId: item.campaignId,
      phonePlatform: 'windows',
      callKind: 'windows-inbound',
      dialStartedAt: new Date(item.dialStartedAt).toISOString(),
      nativeConnected: item.nativeConnected,
    });
  }));
}

function assertWindowsInboundRuntime(value) {
  if (value === null || value === undefined) return null;
  for (const method of ['state', 'enable', 'disable', 'pending', 'reportMediaState', 'complete', 'noteSaved', 'end']) {
    if (typeof value?.[method] !== 'function') throw new TypeError('The Windows inbound runtime is invalid.');
  }
  return value;
}

async function readBoundedBody(request, { json }) {
  const declaredLength = request.headers['content-length'];
  if (declaredLength !== undefined) {
    if (typeof declaredLength !== 'string' || !/^(?:0|[1-9]\d*)$/.test(declaredLength)) {
      hostError('invalid_request', 400);
    }
    const amount = Number(declaredLength);
    if (!Number.isSafeInteger(amount) || amount > MAX_HOST_REQUEST_BYTES) hostError('request_too_large', 413);
  }

  if (json) {
    const contentType = request.headers['content-type'];
    if (typeof contentType !== 'string' || !/^application\/json(?:;|$)/i.test(contentType)) {
      hostError('unsupported_media_type', 415);
    }
  }

  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of request) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += value.length;
      if (size > MAX_HOST_REQUEST_BYTES) hostError('request_too_large', 413);
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof LocalConciergeHostError) throw error;
    hostError('invalid_request', 400);
  }

  if (!json) {
    if (size !== 0) hostError('invalid_request', 400);
    return undefined;
  }
  if (size === 0) hostError('invalid_request', 400);

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    hostError('invalid_request', 400);
  }
  return parseStrictJson(text);
}

function parseStrictJson(text) {
  if (Buffer.byteLength(text, 'utf8') > MAX_HOST_REQUEST_BYTES) hostError('request_too_large', 413);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    hostError('invalid_request', 400);
  }
  try {
    new DuplicateKeyScanner(text).parseDocument();
  } catch {
    hostError('invalid_request', 400);
  }
  return parsed;
}

// JSON.parse accepts a duplicate object key with last-key-wins semantics.  A
// native command must not have that ambiguity, so we scan the original body
// before handing its value to the strict protocol validator.
class DuplicateKeyScanner {
  constructor(source) {
    this.source = source;
    this.index = 0;
  }

  parseDocument() {
    this.skipWhitespace();
    this.parseValue(0);
    this.skipWhitespace();
    if (this.index !== this.source.length) this.invalid();
  }

  parseValue(depth) {
    if (depth > MAX_NESTING) this.invalid();
    const char = this.source[this.index];
    if (char === '{') return this.parseObject(depth + 1);
    if (char === '[') return this.parseArray(depth + 1);
    if (char === '"') return this.parseString();
    if (char === 't') return this.literal('true');
    if (char === 'f') return this.literal('false');
    if (char === 'n') return this.literal('null');
    if (char === '-' || (char >= '0' && char <= '9')) return this.parseNumber();
    this.invalid();
  }

  parseObject(depth) {
    this.expect('{');
    this.skipWhitespace();
    const keys = new Set();
    if (this.source[this.index] === '}') {
      this.index += 1;
      return;
    }
    while (true) {
      this.skipWhitespace();
      if (this.source[this.index] !== '"') this.invalid();
      const key = this.parseString();
      if (keys.has(key)) this.invalid();
      keys.add(key);
      this.skipWhitespace();
      this.expect(':');
      this.skipWhitespace();
      this.parseValue(depth);
      this.skipWhitespace();
      const delimiter = this.source[this.index];
      if (delimiter === '}') {
        this.index += 1;
        return;
      }
      if (delimiter !== ',') this.invalid();
      this.index += 1;
    }
  }

  parseArray(depth) {
    this.expect('[');
    this.skipWhitespace();
    if (this.source[this.index] === ']') {
      this.index += 1;
      return;
    }
    while (true) {
      this.parseValue(depth);
      this.skipWhitespace();
      const delimiter = this.source[this.index];
      if (delimiter === ']') {
        this.index += 1;
        return;
      }
      if (delimiter !== ',') this.invalid();
      this.index += 1;
      this.skipWhitespace();
    }
  }

  parseString() {
    const start = this.index;
    this.expect('"');
    while (this.index < this.source.length) {
      const char = this.source[this.index++];
      if (char === '"') {
        try {
          return JSON.parse(this.source.slice(start, this.index));
        } catch {
          this.invalid();
        }
      }
      if (char === '\\') {
        const escape = this.source[this.index++];
        if (escape === 'u') {
          const digits = this.source.slice(this.index, this.index + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(digits)) this.invalid();
          this.index += 4;
        } else if (!'"\\/bfnrt'.includes(escape || '')) {
          this.invalid();
        }
      } else if (char < ' ') {
        this.invalid();
      }
    }
    this.invalid();
  }

  parseNumber() {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.source.slice(this.index));
    if (!match) this.invalid();
    this.index += match[0].length;
  }

  literal(value) {
    if (this.source.slice(this.index, this.index + value.length) !== value) this.invalid();
    this.index += value.length;
  }

  expect(value) {
    if (this.source[this.index] !== value) this.invalid();
    this.index += 1;
  }

  skipWhitespace() {
    while (/\s/.test(this.source[this.index] || '')) this.index += 1;
  }

  invalid() {
    throw new Error('invalid_json');
  }
}

function sanitizeOperation(value) {
  if (!hasExactKeys(value, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    hostError('controller_invalid_response', 502);
  }
  try {
    return publicOperationScope(validateHangupRequest(value));
  } catch {
    hostError('controller_invalid_response', 502);
  }
}

function sanitizeBlocker(value) {
  if (value === null) return null;
  if (!isPlainObject(value) || !hasExactKeys(value, value.action === undefined ? ['code'] : ['code', 'action'])) return null;
  if (typeof value.code !== 'string' || !BLOCKER_CODES.includes(value.code)) return null;
  if (value.action !== undefined && (typeof value.action !== 'string' || !BLOCKER_ACTIONS.includes(value.action))) return null;
  return value.action === undefined ? { code: value.code } : { code: value.code, action: value.action };
}

function sanitizeStatus(value) {
  if (
    !hasExactKeys(value, STATUS_FIELDS)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || typeof value.active !== 'boolean'
    || typeof value.blocksNewCalls !== 'boolean'
    || typeof value.state !== 'string'
    || !CALL_STATES.includes(value.state)
    || !Number.isSafeInteger(value.sequence)
    || value.sequence < 0
    || (value.dialMode !== null && (!DIAL_MODES.includes(value.dialMode)))
  ) {
    hostError('controller_invalid_response', 502);
  }
  const operation = value.operation === null ? null : sanitizeOperation(value.operation);
  const blocker = sanitizeBlocker(value.blocker);
  if (
    (value.blocker !== null && !blocker)
    || (
      value.state === 'idle'
      && (value.active || value.blocksNewCalls || value.sequence !== 0 || operation || blocker || value.dialMode !== null)
    )
  ) {
    hostError('controller_invalid_response', 502);
  }
  if (value.state !== 'idle' && (!operation || value.dialMode === null)) hostError('controller_invalid_response', 502);
  if (value.state === 'handoff_dispatched' && (value.active || value.blocksNewCalls || blocker)) {
    // A handoff is a completed request to an external app, not an in-progress
    // call that Cortex can own, observe, or terminate.
    hostError('controller_invalid_response', 502);
  }
  if ((value.state === 'blocked' || value.state === 'unknown') && !blocker) hostError('controller_invalid_response', 502);
  return {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    active: value.active,
    blocksNewCalls: value.blocksNewCalls,
    state: value.state,
    sequence: value.sequence,
    operation,
    blocker,
    dialMode: value.dialMode,
  };
}

function isIsoInstant(value) {
  if (typeof value !== 'string' || value.length > 40) return false;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  try {
    return parsed.toISOString() === `${match[1]}.${(match[2] || '').padEnd(3, '0')}Z`;
  } catch {
    return false;
  }
}

function sanitizeReadinessRow(value) {
  if (!isPlainObject(value) || !hasExactKeys(value, value.blocker === undefined ? ['key', 'status'] : ['key', 'status', 'blocker'])) {
    return null;
  }
  if (typeof value.key !== 'string' || !READINESS_ROW_KEYS.includes(value.key)) return null;
  if (typeof value.status !== 'string' || !READINESS_STATUSES.includes(value.status)) return null;
  const blocker = value.blocker === undefined ? undefined : sanitizeBlocker(value.blocker);
  if (value.blocker !== undefined && !blocker) return null;
  if ((value.status === 'pass' || value.status === 'not_applicable') && blocker) return null;
  return blocker ? { key: value.key, status: value.status, blocker } : { key: value.key, status: value.status };
}

function sanitizeReadiness(value) {
  if (
    !hasExactKeys(value, READINESS_FIELDS)
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || !isIsoInstant(value.checkedAt)
    || typeof value.supportLevel !== 'string'
    || !SUPPORT_LEVELS.includes(value.supportLevel)
    || typeof value.dialMode !== 'string'
    || !DIAL_MODES.includes(value.dialMode)
    || typeof value.currentCall !== 'string'
    || !CURRENT_CALL_STATES.includes(value.currentCall)
    || !Array.isArray(value.rows)
    || value.rows.length !== READINESS_ROW_KEYS.length
    || (value.selfTestAgeMs !== null && (!Number.isSafeInteger(value.selfTestAgeMs) || value.selfTestAgeMs < 0 || value.selfTestAgeMs > MAX_SELF_TEST_AGE_MS))
    || typeof value.compatibilityAllowlisted !== 'boolean'
    || typeof value.readyForManualHandoff !== 'boolean'
    || typeof value.readyForAssisted !== 'boolean'
    || typeof value.readyForAutomated !== 'boolean'
    || typeof value.readyForUnattended !== 'boolean'
    || typeof value.readyForDial !== 'boolean'
  ) {
    hostError('controller_invalid_response', 502);
  }
  const rows = value.rows.map(sanitizeReadinessRow);
  if (rows.some((row) => !row) || new Set(rows.map((row) => row.key)).size !== READINESS_ROW_KEYS.length) {
    hostError('controller_invalid_response', 502);
  }
  const rowByKey = new Map(rows.map((row) => [row.key, row]));
  const expectedCurrentCallStatus = value.currentCall === 'idle' ? 'pass' : value.currentCall === 'busy' ? 'fail' : 'unknown';
  if (rowByKey.get('current_call').status !== expectedCurrentCallStatus) hostError('controller_invalid_response', 502);
  const allSatisfied = (keys, allowNotApplicable = false) => keys.every((key) => {
    const status = rowByKey.get(key).status;
    return status === 'pass'
      || (allowNotApplicable && AUTOMATED_NOT_APPLICABLE_ROWS.has(key) && status === 'not_applicable');
  });
  const manualHandoffKeys = ['supported_os', 'adapter_contract', 'call_app'];
  const assistedKeys = [
    'supported_os',
    'adapter_contract',
    'call_app',
    'call_app_onboarding',
    'phone_reachability',
    'connectivity',
    'current_call',
  ];
  const supportRank = { unsupported: 0, assisted: 1, automated: 2, unattended: 3 };
  const dialRank = { disabled: 0, assisted: 1, automated: 2, unattended: 3 };
  const selfTestFresh = value.selfTestAgeMs !== null;
  const readyForManualHandoff = value.supportLevel !== 'unsupported' && allSatisfied(manualHandoffKeys);
  const readyForAssisted = value.supportLevel !== 'unsupported' && allSatisfied(assistedKeys);
  const readyForAutomated = supportRank[value.supportLevel] >= supportRank.automated
    && value.compatibilityAllowlisted
    && selfTestFresh
    && allSatisfied(READINESS_ROW_KEYS, true);
  const readyForUnattended = supportRank[value.supportLevel] >= supportRank.unattended
    && value.compatibilityAllowlisted
    && selfTestFresh
    && allSatisfied(READINESS_ROW_KEYS, true);
  const readyForDial = value.dialMode === 'assisted'
    ? readyForAssisted
    : value.dialMode === 'automated'
      ? readyForAutomated
      : value.dialMode === 'unattended'
        ? readyForUnattended
        : false;
  if (
    dialRank[value.dialMode] > supportRank[value.supportLevel]
    || value.readyForManualHandoff !== readyForManualHandoff
    || value.readyForAssisted !== readyForAssisted
    || value.readyForAutomated !== readyForAutomated
    || value.readyForUnattended !== readyForUnattended
    || value.readyForDial !== readyForDial
  ) {
    hostError('controller_invalid_response', 502);
  }
  return {
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    checkedAt: value.checkedAt,
    supportLevel: value.supportLevel,
    dialMode: value.dialMode,
    currentCall: value.currentCall,
    rows,
    selfTestAgeMs: value.selfTestAgeMs,
    compatibilityAllowlisted: value.compatibilityAllowlisted,
    readyForManualHandoff: value.readyForManualHandoff,
    readyForAssisted: value.readyForAssisted,
    readyForAutomated: value.readyForAutomated,
    readyForUnattended: value.readyForUnattended,
    readyForDial: value.readyForDial,
  };
}

function sanitizeInboundWatch(value) {
  if (!hasExactKeys(value, ['state']) || !['ringing', 'idle', 'busy'].includes(value.state)) {
    hostError('controller_invalid_response', 502);
  }
  return { state: value.state };
}

function controllerFailure(error) {
  if (error instanceof LocalConciergeHostError) return { code: error.code, status: error.status };
  if (error instanceof LocalConciergeCallControllerError || error instanceof LocalConciergeProtocolError) {
    if (SAFE_CONTROLLER_CODES.has(error.code)) {
      if (error.code === 'operation_not_found') return { code: error.code, status: 404 };
      if (error.code === 'operation_busy' || error.code === 'operation_conflict') return { code: error.code, status: 409 };
      if (error.code === 'invalid_request') return { code: error.code, status: 400 };
      return { code: error.code, status: 503 };
    }
  }
  // Errors from an adapter or host wiring can contain raw target/UI strings.
  // Never send their message, stack, or custom fields across this boundary.
  return { code: 'controller_unavailable', status: 503 };
}

function assertController(value) {
  if (!value || typeof value !== 'object') throw new TypeError('The Local Concierge controller is invalid.');
  for (const method of ['readiness', 'selfTest', 'dial', 'handoff', 'hangup', 'reconcile', 'status', 'answer', 'watchInbound', 'releaseInbound']) {
    if (typeof value[method] !== 'function') throw new TypeError('The Local Concierge controller is invalid.');
  }
  return value;
}

/**
 * Create a stopped, Electron-main-only loopback host.  Call `start()` to bind
 * an ephemeral 127.0.0.1 port, then give only the returned `url` and `token`
 * to the trusted Next server environment for this desktop launch.
 */
function createLocalConciergeHost({
  controller = createLocalConciergeCallController(),
  windowsInboundRuntime = null,
  token = createLaunchToken(),
  port = 0,
} = {}) {
  const safeController = assertController(controller);
  const safeWindowsInboundRuntime = assertWindowsInboundRuntime(windowsInboundRuntime);
  const safeToken = assertLaunchToken(token);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) throw new TypeError('The Local Concierge host port is invalid.');

  let started = false;
  let closed = false;
  let startPromise = null;
  let closePromise = null;
  let boundUrl = null;

  const server = http.createServer((request, response) => {
    void handleRequest(request, response);
  });
  server.maxHeadersCount = 32;
  server.headersTimeout = 10_000;
  // Inbound answer/hangup calls include their bounded Phone Link connected or
  // continuous-idle proof, while the macOS watcher holds a bounded 20-second
  // accessibility sample. Keep the host above both reviewed controller bounds.
  server.requestTimeout = 65_000;

  async function handleRequest(request, response) {
    // This check intentionally precedes routing, method validation, content
    // type checks, and every body reader.  A caller without the per-launch
    // secret cannot use malformed JSON or a request body as an oracle.
    if (!tokenMatches(safeToken, request)) {
      response.setHeader('connection', 'close');
      writeFailure(response, 401, 'unauthorized');
      return;
    }

    const route = routeFor(request);
    if (!route) {
      writeFailure(response, 404, 'not_found');
      return;
    }
    if (request.method !== route.method) {
      response.setHeader('allow', route.method);
      writeFailure(response, 405, 'method_not_allowed');
      return;
    }

    try {
      const body = await readBoundedBody(request, { json: route.body === 'json' });
      if (route.name === 'readiness') return writeSuccess(response, sanitizeReadiness(await safeController.readiness()));
      if (route.name === 'selfTest') return writeSuccess(response, sanitizeReadiness(await safeController.selfTest()));
      if (route.name === 'status') return writeSuccess(response, sanitizeStatus(safeController.status()));
      if (route.name.startsWith('windowsInbound') && !safeWindowsInboundRuntime) hostError('controller_unavailable', 503);
      if (route.name === 'windowsInboundState') return writeSuccess(response, sanitizeWindowsInboundState(safeWindowsInboundRuntime.state()));
      if (route.name === 'windowsInboundPending') return writeSuccess(response, { pending: sanitizeWindowsInboundPending(safeWindowsInboundRuntime.pending()) });
      if (route.name === 'windowsInboundEnable' || route.name === 'windowsInboundDisable') {
        if (!hasExactKeys(body, [])) hostError('invalid_request', 400);
        const result = route.name === 'windowsInboundEnable'
          ? await safeWindowsInboundRuntime.enable()
          : await safeWindowsInboundRuntime.disable();
        return writeSuccess(response, sanitizeWindowsInboundState(result));
      }
      if (route.name === 'windowsInboundMediaState') {
        if (!hasExactKeys(body, ['sessionId', 'state'])) hostError('invalid_request', 400);
        return writeSuccess(response, sanitizeWindowsInboundState(await safeWindowsInboundRuntime.reportMediaState(body)));
      }
      if (route.name === 'windowsInboundComplete' || route.name === 'windowsInboundEnd') {
        if (!hasExactKeys(body, ['sessionId'])) hostError('invalid_request', 400);
        const result = route.name === 'windowsInboundComplete'
          ? await safeWindowsInboundRuntime.complete(body)
          : await safeWindowsInboundRuntime.end(body);
        return writeSuccess(response, sanitizeWindowsInboundState(result));
      }
      if (route.name === 'windowsInboundNoteSaved') {
        if (!hasExactKeys(body, ['sessionId', 'noteId'])) hostError('invalid_request', 400);
        return writeSuccess(response, sanitizeWindowsInboundState(await safeWindowsInboundRuntime.noteSaved(body)));
      }
      if (route.name === 'inboundWatch') return writeSuccess(response, sanitizeInboundWatch(await safeController.watchInbound()));
      if (route.name === 'dial') {
        let requestValue;
        try {
          requestValue = validateDialRequest(body);
        } catch {
          hostError('invalid_request', 400);
        }
        return writeSuccess(response, sanitizeStatus(await safeController.dial(requestValue)));
      }
      if (route.name === 'answer') {
        let requestValue;
        try {
          requestValue = validateAnswerRequest(body);
        } catch {
          hostError('invalid_request', 400);
        }
        return writeSuccess(response, sanitizeStatus(await safeController.answer(requestValue)));
      }
      if (route.name === 'inboundRelease') {
        let requestValue;
        try {
          requestValue = validateInboundReleaseRequest(body);
        } catch {
          hostError('invalid_request', 400);
        }
        return writeSuccess(response, sanitizeStatus(await safeController.releaseInbound(requestValue)));
      }
      if (route.name === 'handoff') {
        let requestValue;
        try {
          requestValue = validateHandoffRequest(body);
        } catch {
          hostError('invalid_request', 400);
        }
        return writeSuccess(response, sanitizeStatus(await safeController.handoff(requestValue)));
      }
      if (route.name === 'hangup') {
        // The host contract intentionally does not expose `reason`; the Next
        // bridge has no free-form native command field.  The controller uses
        // its bounded cleanup default when it receives this opaque scope.
        if (!hasExactKeys(body, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) hostError('invalid_request', 400);
        let requestValue;
        try {
          requestValue = publicOperationScope(validateHangupRequest(body));
        } catch {
          hostError('invalid_request', 400);
        }
        return writeSuccess(response, sanitizeStatus(await safeController.hangup(requestValue)));
      }
      if (route.name === 'reconcile') {
        // This path can only repeat cleanup for the exact ambiguous operation
        // returned by status. It accepts no reason/capability and can never
        // cause a dial.
        let requestValue;
        try {
          requestValue = validateReconcileRequest(body);
        } catch {
          hostError('invalid_request', 400);
        }
        return writeSuccess(response, sanitizeStatus(await safeController.reconcile(requestValue)));
      }
      writeFailure(response, 404, 'not_found');
    } catch (error) {
      const failure = controllerFailure(error);
      if (!response.headersSent) writeFailure(response, failure.status, failure.code);
      else response.destroy();
    }
  }

  const host = Object.freeze({
    controller: safeController,
    token: safeToken,
    get url() {
      return boundUrl;
    },
    get started() {
      return started;
    },
    async start() {
      if (closed) throw new Error('The Local Concierge host is closed.');
      if (started) return host;
      if (!startPromise) {
        startPromise = new Promise((resolve, reject) => {
          const onError = (error) => {
            server.off('listening', onListening);
            startPromise = null;
            reject(error);
          };
          const onListening = () => {
            server.off('error', onError);
            const address = server.address();
            if (!address || typeof address === 'string' || address.family !== 'IPv4' || address.address !== '127.0.0.1') {
              server.close(() => {});
              startPromise = null;
              reject(new Error('The Local Concierge host did not bind IPv4 loopback.'));
              return;
            }
            started = true;
            boundUrl = `http://127.0.0.1:${address.port}/`;
            resolve(host);
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen({ host: '127.0.0.1', port, exclusive: true });
        });
      }
      return startPromise;
    },
    async close() {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        closed = true;
        if (started) {
          await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
          });
          started = false;
        }
        if (typeof safeController.dispose === 'function') {
          try {
            await safeController.dispose();
          } catch {
            // `dispose()` is a fail-closed cleanup signal to the controller.
            // There is no diagnostic/native detail suitable for this host.
          }
        }
      })();
      return closePromise;
    },
  });

  return host;
}

/** Start a fresh 127.0.0.1 host and return its URL/token/close/controller. */
async function startLocalConciergeHost(options) {
  const host = createLocalConciergeHost(options);
  return host.start();
}

module.exports = {
  LOCAL_CONCIERGE_HOST_TOKEN_HEADER,
  LOCAL_CONCIERGE_HOST_PATHS,
  LocalConciergeHostError,
  createLocalConciergeHost,
  startLocalConciergeHost,
};

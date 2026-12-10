'use strict';

// Electron-main-process lifecycle controller for the local-business-call
// concierge.  It is intentionally adapter-only: this file does not import
// Electron, spawn a native app, open a URI, issue AppleScript, choose a phone
// number, enumerate audio devices, or execute an accessibility selector.
//
// A future platform adapter is responsible for resolving the opaque capability
// to one previously pinned target.  The controller supplies the safety rails
// around that adapter: strict protocol validation, one active operation, a
// monotonic event stream, idempotent action calls, and fail-closed ambiguity.

const {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
  MAX_COMPLETED_OPERATION_AGE_MS,
  LocalConciergeProtocolError,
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
  isAllowedTransition,
  sanitizeReadiness,
  unsupportedReadiness,
  readinessBlocker,
  manualHandoffBlocker,
  createUnsupportedLocalConciergeAdapter,
} = require('./local-concierge-protocol');

const SUPPORTED_HOST_PLATFORMS = Object.freeze(['darwin', 'win32']);
const MAX_EVENT_LISTENERS = 16;
const DEFAULT_MAX_COMPLETED_OPERATIONS = 32;
const DEFAULT_PROBE_TIMEOUT_MS = 5_000;
const DEFAULT_DIAL_TIMEOUT_MS = 15_000;
const DEFAULT_ANSWER_TIMEOUT_MS = 20_000;
const DEFAULT_HANGUP_TIMEOUT_MS = 10_000;
const DEFAULT_SELF_TEST_TIMEOUT_MS = 15_000;
// The receipt is single-use and still revalidated by dial()'s own fresh idle
// recheck (~0.6s) before any target is entered, so widening this window only
// removes a second full ~20s probe crawl between readiness and dial — it does
// not weaken the busy proof itself.
const DIAL_READINESS_RECEIPT_TTL_MS = 20_000;
const INBOUND_WARM_READINESS_TTL_MS = 60_000;

class LocalConciergeCallControllerError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeCallControllerError';
    this.code = code;
  }
}

function controllerError(message, code) {
  throw new LocalConciergeCallControllerError(message, code);
}

function defaultMonotonicNow() {
  return Number(process.hrtime.bigint() / 1_000_000n);
}

function normalizeTimeout(value, fallback) {
  return Number.isSafeInteger(value) && value >= 1 && value <= 60_000 ? value : fallback;
}

function withTimeout(run, timeoutMs, code) {
  let timer = null;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      timer = null;
      reject(new LocalConciergeCallControllerError('The local concierge native adapter did not respond in time.', code));
    }, timeoutMs);
    Promise.resolve()
      .then(run)
      .then(
        (result) => {
          if (timer) clearTimeout(timer);
          timer = null;
          resolve(result);
        },
        (error) => {
          if (timer) clearTimeout(timer);
          timer = null;
          reject(error);
        },
      );
  });
}

function safeWallTime(now) {
  let value;
  try {
    value = Number(now());
  } catch {
    value = Date.now();
  }
  if (!Number.isFinite(value) || value < 0 || value > 8.64e15) value = Date.now();
  return new Date(value).toISOString();
}

function safeMonotonicTime(monotonicNow, prior) {
  let candidate;
  try {
    candidate = Math.floor(Number(monotonicNow()));
  } catch {
    candidate = prior + 1;
  }
  if (!Number.isSafeInteger(candidate) || candidate < 0) candidate = prior + 1;
  return Math.max(prior + 1, candidate);
}

function isTerminalState(state) {
  return state === 'handoff_dispatched' || state === 'ended' || state === 'blocked' || state === 'unknown';
}

function isPreDialState(state) {
  return state === 'preparing' || state === 'awaiting_user_dial';
}

function isLateDialObservationAfterEnding(state) {
  return state === 'preparing'
    || state === 'awaiting_user_dial'
    || state === 'dialing'
    || state === 'ringing'
    || state === 'connected';
}

function freezeStatus(value) {
  return Object.freeze(value);
}

/**
 * Creates the single-process local concierge call controller.
 *
 * Adapter contract (all methods may be async):
 *
 * ```js
 * {
 *   id: 'reviewed-adapter-id', protocolVersion: 1,
 *   probe: () => sanitized-readiness-input,
 *   selfTest?: ({ protocolVersion }) => sanitized-readiness-input,
 *   dial: ({ operation, dialCapability, report }) => observation | void,
 *   answer?: ({ operation, report }) => observation | void,
 *   watchInbound?: () => { state: 'ringing' | 'idle' | 'busy' },
 *   handoff?: ({ operation, dialCapability, action, report }) => observation | void,
 *   hangup: ({ operation, reason, report }) => observation | void,
 *   dispose?: () => void,
 * }
 * ```
 *
 * `operation` has only opaque campaign/attempt/candidate identifiers;
 * `dialCapability` is the exact server-minted opaque capability.  The adapter
 * does not receive a phone number, URL, device name, or selector from this
 * controller.  A handoff command includes the fixed action
 * `manual_external_handoff`; it means launch the user's external call surface,
 * never place a call.  `report` accepts only the bounded adapter observation
 * schema in `local-concierge-protocol.js`.
 */
function createLocalConciergeCallController({
  adapter = createUnsupportedLocalConciergeAdapter(),
  platform = process.platform,
  now = Date.now,
  monotonicNow = defaultMonotonicNow,
  compatibilityPolicy = () => false,
  maxCompletedOperations = DEFAULT_MAX_COMPLETED_OPERATIONS,
  completedOperationTtlMs = MAX_COMPLETED_OPERATION_AGE_MS,
  probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  dialTimeoutMs = DEFAULT_DIAL_TIMEOUT_MS,
  answerTimeoutMs = DEFAULT_ANSWER_TIMEOUT_MS,
  hangupTimeoutMs = DEFAULT_HANGUP_TIMEOUT_MS,
  selfTestTimeoutMs = DEFAULT_SELF_TEST_TIMEOUT_MS,
  onEvent,
} = {}) {
  const adapterContract = validateAdapterContract(adapter);
  const usableAdapter = adapterContract.valid ? adapter : createUnsupportedLocalConciergeAdapter();
  const adapterId = adapterContract.valid ? adapterContract.adapterId : 'invalid-local-concierge-adapter';
  const hostPlatformSupported = SUPPORTED_HOST_PLATFORMS.includes(platform);
  const safeCompatibilityPolicy = typeof compatibilityPolicy === 'function' ? compatibilityPolicy : () => false;
  const safeMaxCompletedOperations = Number.isSafeInteger(maxCompletedOperations)
    ? Math.max(1, Math.min(128, maxCompletedOperations))
    : DEFAULT_MAX_COMPLETED_OPERATIONS;
  const safeCompletedOperationTtlMs = Number.isSafeInteger(completedOperationTtlMs)
    ? Math.max(1_000, Math.min(MAX_COMPLETED_OPERATION_AGE_MS, completedOperationTtlMs))
    : MAX_COMPLETED_OPERATION_AGE_MS;
  const timeouts = Object.freeze({
    probe: normalizeTimeout(probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS),
    dial: normalizeTimeout(dialTimeoutMs, DEFAULT_DIAL_TIMEOUT_MS),
    answer: normalizeTimeout(answerTimeoutMs, DEFAULT_ANSWER_TIMEOUT_MS),
    watchInbound: 30_000,
    hangup: normalizeTimeout(hangupTimeoutMs, DEFAULT_HANGUP_TIMEOUT_MS),
    selfTest: normalizeTimeout(selfTestTimeoutMs, DEFAULT_SELF_TEST_TIMEOUT_MS),
  });

  /** @type {Map<string, CallRecord>} */
  const operations = new Map();
  const listeners = new Set();
  let activeRecord = null;
  let disposed = false;
  let dialReadinessReceipt = null;
  let inboundWarmReadiness = null;
  let latestReadiness = unsupportedReadiness({
    code: adapterContract.valid ? 'unsupported_adapter' : 'adapter_contract_invalid',
    action: 'contact_support',
    checkedAt: safeWallTime(now),
  });

  if (typeof onEvent === 'function') listeners.add(onEvent);

  function makeStatus(record = activeRecord) {
    if (!record) {
      return freezeStatus({
        protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
        active: false,
        blocksNewCalls: false,
        state: 'idle',
        sequence: 0,
        operation: null,
        blocker: null,
        dialMode: null,
      });
    }
    const active = activeRecord === record;
    return freezeStatus({
      protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
      active,
      // An `unknown`/in-flight/blocked-after-native-action operation is a
      // process-wide interlock.  No future dial can side-step it by inventing
      // another operation id.
      blocksNewCalls: active && record.blocksNewCalls,
      state: record.state,
      sequence: record.sequence,
      operation: publicOperationScope(record.scope),
      blocker: record.blocker || null,
      dialMode: record.dialMode || null,
    });
  }

  function notify(event) {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // Event observers are informational only.  A renderer/diagnostic
        // failure must never affect native call lifecycle state.
      }
    }
  }

  function releaseIfSafe(record) {
    // `handoff_dispatched` confirms only that an external application was
    // asked to open its manual call surface.  Cortex owns no call after that
    // point, so it must release the native interlock rather than pretend it
    // can observe, hang up, or retry an external call.
    if (record.state === 'handoff_dispatched' || record.state === 'ended') {
      if (activeRecord === record) activeRecord = null;
      record.finishedAtMonotonicMs = record.lastMonotonicMs;
      return;
    }
    // Readiness blocked before `adapter.dial` is known not to have touched a
    // native surface.  It is therefore safe to release.  A later adapter
    // blocker remains a global lock until a verified `idle_observed` event.
    if (record.state === 'blocked' && !record.nativeActionStarted) {
      if (activeRecord === record) activeRecord = null;
      record.finishedAtMonotonicMs = record.lastMonotonicMs;
    }
  }

  function pruneCompletedOperations() {
    const cutoff = safeMonotonicTime(monotonicNow, -1) - safeCompletedOperationTtlMs;
    for (const [operationId, record] of operations) {
      if (record === activeRecord || record.finishedAtMonotonicMs === null || record.finishedAtMonotonicMs >= cutoff) continue;
      operations.delete(operationId);
    }
    if (operations.size <= safeMaxCompletedOperations + (activeRecord ? 1 : 0)) return;
    const completed = [...operations.values()]
      .filter((record) => record !== activeRecord && record.finishedAtMonotonicMs !== null)
      .sort((left, right) => left.finishedAtMonotonicMs - right.finishedAtMonotonicMs);
    while (operations.size > safeMaxCompletedOperations + (activeRecord ? 1 : 0) && completed.length) {
      const record = completed.shift();
      operations.delete(record.scope.operationId);
    }
  }

  function transition(record, state, evidenceKind, blocker = null) {
    if (record.state === state) return makeStatus(record);
    if (!isAllowedTransition(record.state, state)) {
      return forceUnknown(record, 'adapter_observation_invalid');
    }
    const normalizedBlocker = blocker || null;
    const event = validateCallEvent({
      protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
      ...record.scope,
      sequence: record.sequence + 1,
      monotonicMs: safeMonotonicTime(monotonicNow, record.lastMonotonicMs),
      wallTime: safeWallTime(now),
      state,
      evidenceKind,
      ...(normalizedBlocker ? { blocker: normalizedBlocker } : {}),
    });
    record.state = state;
    record.sequence = event.sequence;
    record.lastMonotonicMs = event.monotonicMs;
    record.blocker = event.blocker || null;
    record.lastEvent = event;
    if (state === 'unknown') record.blocksNewCalls = true;
    if (state === 'blocked' && record.nativeActionStarted) record.blocksNewCalls = true;
    notify(event);
    releaseIfSafe(record);
    pruneCompletedOperations();
    return makeStatus(record);
  }

  function forceUnknown(record, code = 'adapter_state_unknown') {
    if (record.state === 'handoff_dispatched' || record.state === 'ended') return makeStatus(record);
    if (record.state === 'unknown') return makeStatus(record);
    // `blocked` already conservatively keeps a native-touched operation
    // interlocked.  It cannot transition to unknown by the formal state table;
    // retain the original blocker rather than manufacture an invalid event.
    if (record.state === 'blocked') {
      record.blocksNewCalls = record.blocksNewCalls || record.nativeActionStarted;
      return makeStatus(record);
    }
    return transition(record, 'unknown', code === 'adapter_observation_invalid' ? 'adapter_observation_invalid' : 'adapter_error', { code });
  }

  function recordForScope(scope) {
    const record = operations.get(scope.operationId);
    if (!record) return null;
    if (!operationScopesEqual(record.scope, scope)) {
      controllerError('The local concierge operation id is already bound to another attempt.', 'operation_conflict');
    }
    return record;
  }

  function reportAdapterObservation(record, rawObservation) {
    if (record.state === 'handoff_dispatched' || record.state === 'ended') return makeStatus(record);
    let observation;
    try {
      observation = validateAdapterObservation(rawObservation);
    } catch {
      return forceUnknown(record, 'adapter_observation_invalid');
    }

    // A user Stop can arrive while an async dial call is resolving.  Late
    // "ringing" or "connected" observations must never undo a requested
    // hangup; only terminal idle proof is relevant after `ending`.
    if (record.state === 'ending' && isLateDialObservationAfterEnding(observation.state)) {
      return makeStatus(record);
    }
    if (record.state === 'blocked' && observation.state !== 'ended') return makeStatus(record);
    if (record.state === 'unknown' && observation.state !== 'ended') return makeStatus(record);
    // The native macOS adapter proves this result before the one allowed
    // Accept press. Keep that narrowly-scoped proof distinct from an
    // ambiguous timeout after a press: the former is safe to release, the
    // latter stays process-wide interlocked until an idle observation.
    if (record.actionKind === 'answer'
      && observation.state === 'blocked'
      && observation.blocker?.code === 'inbound_call_not_ringing') {
      record.nativeActionStarted = false;
    }
    if (!isAllowedTransition(record.state, observation.state)) {
      return forceUnknown(record, 'adapter_observation_invalid');
    }
    return transition(record, observation.state, observation.evidenceKind, observation.blocker || null);
  }

  function reportManualHandoffObservation(record, rawObservation) {
    if (record.state === 'handoff_dispatched' || record.state === 'ended') return makeStatus(record);
    let observation;
    try {
      observation = validateAdapterObservation(rawObservation);
    } catch {
      return forceUnknown(record, 'adapter_observation_invalid');
    }
    // Do not emit a normal call-state event and retract it later.  A manual
    // handoff has one success observation; every other adapter observation is
    // ambiguous and must fail closed before it becomes public state.
    if (observation.state !== 'handoff_dispatched') {
      return forceUnknown(record, 'adapter_observation_invalid');
    }
    return reportAdapterObservation(record, observation);
  }

  function adapterCommand(record, { reason, includeDialCapability = false, action, expectManualHandoff = false } = {}) {
    const operation = publicOperationScope(record.scope);
    return Object.freeze({
      protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
      operation,
      // The only target-related value the controller crosses into an adapter
      // is this opaque capability.  It is never echoed in events, readiness,
      // public status, or error text.
      ...(includeDialCapability && record.dialCapability ? { dialCapability: record.dialCapability } : {}),
      ...(reason ? { reason } : {}),
      // The action is a fixed controller-owned discriminator.  It is not a
      // renderer/MCP argument and lets a legacy `adapter.dial` fallback avoid
      // treating a manual OS handoff as an actual dial request.
      ...(action ? { action } : {}),
      // `report` is deliberately void.  This prevents the easy adapter
      // mistake of `return report(observation)`, which would otherwise feed a
      // public status object back into the strict observation parser as a
      // second, malformed native observation.
      report: (observation) => {
        if (expectManualHandoff) reportManualHandoffObservation(record, observation);
        else reportAdapterObservation(record, observation);
      },
    });
  }

  async function probeReadiness({ selfTest = false } = {}) {
    if (disposed) {
      latestReadiness = unsupportedReadiness({ code: 'controller_disposed', action: 'contact_support', checkedAt: safeWallTime(now) });
      return latestReadiness;
    }
    if (!hostPlatformSupported) {
      latestReadiness = unsupportedReadiness({ code: 'unsupported_platform', action: 'contact_support', checkedAt: safeWallTime(now) });
      return latestReadiness;
    }
    if (!adapterContract.valid) {
      latestReadiness = unsupportedReadiness({ code: 'adapter_contract_invalid', action: 'contact_support', checkedAt: safeWallTime(now) });
      return latestReadiness;
    }
    if (selfTest && typeof usableAdapter.selfTest !== 'function') {
      // Do not pretend a probe was a controlled self-test.  The adapter can
      // still expose a previously measured self-test age through `probe()`.
      latestReadiness = await probeReadiness();
      return latestReadiness;
    }
    try {
      const raw = await withTimeout(
        () => selfTest
          ? usableAdapter.selfTest(Object.freeze({ protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION }))
          : usableAdapter.probe(),
        selfTest ? timeouts.selfTest : timeouts.probe,
        selfTest ? 'self_test_timeout' : 'probe_timeout',
      );
      latestReadiness = sanitizeReadiness(raw, {
        adapterId,
        platform,
        checkedAt: safeWallTime(now),
        compatibilityPolicy: safeCompatibilityPolicy,
      });
      return latestReadiness;
    } catch (error) {
      // No adapter error string is propagated: native errors can contain UI
      // labels, an observed target, or other raw diagnostics.  Both timeout
      // and malformed/failed probes reduce to one actionable stable code.
      latestReadiness = unsupportedReadiness({
        code: error instanceof LocalConciergeProtocolError ? 'adapter_contract_invalid' : 'readiness_unavailable',
        action: error instanceof LocalConciergeProtocolError ? 'contact_support' : 'retry_later',
        checkedAt: safeWallTime(now),
      });
      return latestReadiness;
    }
  }

  function assertNotDisposed() {
    if (disposed) controllerError('The local concierge call controller is unavailable.', 'controller_disposed');
  }

  async function dial(input) {
    assertNotDisposed();
    const request = validateDialRequest(input);
    pruneCompletedOperations();
    const existing = recordForScope(request);
    if (existing) {
      if (existing.actionKind !== 'dial') {
        controllerError('The local concierge operation id is already bound to another native action.', 'operation_conflict');
      }
      if (existing.dialCapabilityDigest !== capabilityDigest(request.dialCapability)) {
        controllerError('The local concierge operation capability does not match its original request.', 'operation_conflict');
      }
      return makeStatus(existing);
    }
    if (activeRecord) {
      controllerError('Another local concierge call operation is still active or ambiguous.', 'operation_busy');
    }

    // The coordinator performs one physical readiness request immediately
    // before minting/persisting this dial. Consume that single-use proof when
    // it is still fresh instead of activating Chromium and Phone a second
    // time. Direct host callers without a receipt still receive a fresh probe.
    const receipt = dialReadinessReceipt;
    dialReadinessReceipt = null;
    const receiptNow = safeMonotonicTime(monotonicNow, -1);

    const record = {
      scope: publicOperationScope(request),
      actionKind: 'dial',
      dialCapability: request.dialCapability,
      dialCapabilityDigest: capabilityDigest(request.dialCapability),
      state: 'idle',
      sequence: 0,
      lastMonotonicMs: -1,
      lastEvent: null,
      blocker: null,
      dialMode: null,
      nativeActionStarted: false,
      blocksNewCalls: true,
      finishedAtMonotonicMs: null,
      hangupPromise: null,
    };
    operations.set(record.scope.operationId, record);
    activeRecord = record;
    transition(record, 'preparing', 'controller_started');

    const readiness = receipt && receipt.expiresAtMonotonicMs >= receiptNow
      ? receipt.readiness
      : await probeReadiness();
    // A Stop/hangup may have arrived while the readiness probe was in flight.
    // In that case the adapter has not been invoked and there is nothing left
    // for this dial request to do.
    if (activeRecord !== record || record.state !== 'preparing') return makeStatus(record);
    record.dialMode = readiness.dialMode;
    const blocker = readinessBlocker(readiness);
    if (blocker) {
      transition(record, 'blocked', 'readiness_blocked', blocker);
      return makeStatus(record);
    }

    // From this point an adapter might have activated a native phone surface.
    // Any timeout, throw, or malformed response is ambiguous and therefore
    // blocks every new dial until verified idle.
    record.nativeActionStarted = true;
    try {
      const result = await withTimeout(
        () => usableAdapter.dial(adapterCommand(record, { includeDialCapability: true })),
        timeouts.dial,
        'dial_timeout',
      );
      if (result !== undefined) reportAdapterObservation(record, result);
      if (record.state === 'preparing') {
        return forceUnknown(record, 'adapter_state_unknown');
      }
    } catch {
      forceUnknown(record, 'adapter_dial_failed');
    }
    return makeStatus(record);
  }

  async function watchInbound() {
    assertNotDisposed();
    // The active controller record owns the physical call. Avoid a second AX
    // traversal while its monitor/hangup is in flight, and never manufacture
    // a competing operation record for an observation-only watch.
    if (activeRecord) return Object.freeze({ state: 'busy' });
    if (typeof usableAdapter.watchInbound !== 'function') {
      controllerError('Inbound answering is not supported by this adapter.', 'inbound_answer_unsupported');
    }
    let result;
    try {
      result = await withTimeout(
        () => usableAdapter.watchInbound(),
        timeouts.watchInbound,
        'watch_inbound_timeout',
      );
    } catch (error) {
      if (error instanceof LocalConciergeCallControllerError && error.code === 'inbound_answer_unsupported') throw error;
      controllerError('Inbound call observation is unavailable.', 'adapter_unavailable');
    }
    if (!result || typeof result !== 'object' || Object.keys(result).length !== 1
      || !['ringing', 'idle', 'busy'].includes(result.state)) {
      controllerError('Inbound call observation is invalid.', 'adapter_observation_invalid');
    }
    return Object.freeze({ state: result.state });
  }

  async function answer(input) {
    assertNotDisposed();
    const request = validateAnswerRequest(input);
    pruneCompletedOperations();
    const existing = recordForScope(request);
    if (existing) {
      if (existing.actionKind !== 'answer') {
        controllerError('The local concierge operation id is already bound to another native action.', 'operation_conflict');
      }
      return makeStatus(existing);
    }
    if (activeRecord) {
      controllerError('Another local concierge call operation is still active or ambiguous.', 'operation_busy');
    }

    const record = {
      scope: publicOperationScope(request),
      actionKind: 'answer',
      state: 'idle',
      sequence: 0,
      lastMonotonicMs: -1,
      lastEvent: null,
      blocker: null,
      dialMode: null,
      nativeActionStarted: false,
      blocksNewCalls: true,
      finishedAtMonotonicMs: null,
      hangupPromise: null,
    };
    operations.set(record.scope.operationId, record);
    activeRecord = record;
    transition(record, 'preparing', 'controller_started');

    const at = safeMonotonicTime(monotonicNow, -1);
    const readiness = inboundWarmReadiness
      && inboundWarmReadiness.expiresAtMonotonicMs >= at
      ? inboundWarmReadiness.readiness
      : null;
    // Inbound calls are user-armed and time-sensitive. Readiness remains an
    // advisory diagnostic, never a reason to skip the one reviewed Accept
    // action. The adapter still verifies that an incoming banner is present
    // before it can press anything.
    record.dialMode = readiness?.dialMode || 'automated';
    if (typeof usableAdapter.answer !== 'function') {
      transition(record, 'blocked', 'adapter_blocked', { code: 'inbound_answer_unsupported', action: 'contact_support' });
      return makeStatus(record);
    }

    // A timeout, throw, or malformed adapter response may follow the one
    // physical Accept press. Retain the native interlock until an exact idle
    // observation proves cleanup; only the adapter's structured no-ring proof
    // above can release it before a native transition.
    record.nativeActionStarted = true;
    try {
      const result = await withTimeout(
        () => usableAdapter.answer(adapterCommand(record, { action: 'inbound_answer' })),
        timeouts.answer,
        'answer_timeout',
      );
      if (result !== undefined) reportAdapterObservation(record, result);
      if (record.state === 'preparing') return forceUnknown(record, 'answer_unverified');
    } catch {
      forceUnknown(record, 'answer_unverified');
    }
    return makeStatus(record);
  }

  async function handoff(input) {
    assertNotDisposed();
    dialReadinessReceipt = null;
    const request = validateHandoffRequest(input);
    pruneCompletedOperations();
    const existing = recordForScope(request);
    if (existing) {
      if (existing.actionKind !== 'handoff') {
        controllerError('The local concierge operation id is already bound to another native action.', 'operation_conflict');
      }
      if (existing.dialCapabilityDigest !== capabilityDigest(request.dialCapability)) {
        controllerError('The local concierge operation capability does not match its original request.', 'operation_conflict');
      }
      return makeStatus(existing);
    }
    if (activeRecord) {
      controllerError('Another local concierge call operation is still active or ambiguous.', 'operation_busy');
    }

    const record = {
      scope: publicOperationScope(request),
      actionKind: 'handoff',
      dialCapability: request.dialCapability,
      dialCapabilityDigest: capabilityDigest(request.dialCapability),
      state: 'idle',
      sequence: 0,
      lastMonotonicMs: -1,
      lastEvent: null,
      blocker: null,
      dialMode: null,
      nativeActionStarted: false,
      blocksNewCalls: true,
      finishedAtMonotonicMs: null,
      hangupPromise: null,
    };
    operations.set(record.scope.operationId, record);
    activeRecord = record;
    transition(record, 'preparing', 'controller_started');

    const readiness = await probeReadiness();
    // The adapter has not been entered if a Stop/dispose occurred during the
    // app-presence preflight, so no OS surface can have been requested.
    if (activeRecord !== record || record.state !== 'preparing') return makeStatus(record);
    record.dialMode = readiness.dialMode;
    const blocker = manualHandoffBlocker(readiness);
    if (blocker) {
      transition(record, 'blocked', 'readiness_blocked', blocker);
      return makeStatus(record);
    }

    // A handoff can cause an external app to appear even when a native error
    // is returned, so ambiguity must remain globally interlocked.  The only
    // successful proof is the semantically distinct `handoff_dispatched`
    // observation; it never means dialing, ringing, or connected.
    record.nativeActionStarted = true;
    try {
      const command = adapterCommand(record, {
        includeDialCapability: true,
        action: 'manual_external_handoff',
        expectManualHandoff: true,
      });
      const result = await withTimeout(
        () => (typeof usableAdapter.handoff === 'function'
          ? usableAdapter.handoff(command)
          : usableAdapter.dial(command)),
        timeouts.dial,
        'handoff_timeout',
      );
      if (result !== undefined) reportManualHandoffObservation(record, result);
      if (record.state !== 'handoff_dispatched') {
        forceUnknown(record, record.state === 'preparing' ? 'adapter_state_unknown' : 'adapter_observation_invalid');
      }
    } catch {
      forceUnknown(record, 'adapter_handoff_failed');
    }
    return makeStatus(record);
  }

  function reserveInbound(input) {
    assertNotDisposed();
    const scope = validateReconcileRequest(input);
    pruneCompletedOperations();
    const existing = recordForScope(scope);
    if (existing) {
      if (existing.actionKind !== 'inbound') {
        controllerError('The local concierge operation id is already bound to another native action.', 'operation_conflict');
      }
      return makeStatus(existing);
    }
    if (activeRecord) controllerError('Another local concierge call operation is still active or ambiguous.', 'operation_busy');
    const record = {
      scope: publicOperationScope(scope),
      actionKind: 'inbound',
      dialCapability: null,
      dialCapabilityDigest: null,
      state: 'idle',
      sequence: 0,
      lastMonotonicMs: -1,
      lastEvent: null,
      blocker: null,
      dialMode: 'unattended',
      nativeActionStarted: false,
      blocksNewCalls: true,
      finishedAtMonotonicMs: null,
      hangupPromise: null,
    };
    operations.set(record.scope.operationId, record);
    activeRecord = record;
    return transition(record, 'preparing', 'controller_started');
  }

  function reportInbound(input, rawObservation, { nativeActionStarted = false } = {}) {
    assertNotDisposed();
    const scope = validateReconcileRequest(input);
    const record = recordForScope(scope);
    if (!record || record.actionKind !== 'inbound') {
      controllerError('The local concierge inbound operation was not found.', 'operation_not_found');
    }
    if (activeRecord !== record && record.state !== 'ended') {
      controllerError('The local concierge inbound operation is no longer active.', 'operation_conflict');
    }
    if (nativeActionStarted) record.nativeActionStarted = true;
    return reportAdapterObservation(record, rawObservation);
  }

  async function hangupRecord(record, reason, { reconcileIdleOnly = false } = {}) {
    if (record.state === 'handoff_dispatched' || record.state === 'ended') return makeStatus(record);
    // A preflight readiness failure never entered an adapter.  Treat repeated
    // cleanup as idempotent rather than accidentally calling an unsupported
    // adapter with a stale operation.
    if (record.state === 'blocked' && !record.nativeActionStarted) return makeStatus(record);
    if (record.hangupPromise) return record.hangupPromise;

    if (record.state !== 'ending') transition(record, 'ending', 'hangup_requested');
    const inFlight = (async () => {
      try {
        const result = await withTimeout(
          () => usableAdapter.hangup(adapterCommand(record, {
            reason,
            ...(reconcileIdleOnly ? { action: 'reconcile_idle' } : {}),
          })),
          timeouts.hangup,
          'hangup_timeout',
        );
        if (result !== undefined) reportAdapterObservation(record, result);
      } catch {
        forceUnknown(record, 'hangup_unverified');
      } finally {
        if (record.hangupPromise === inFlight) record.hangupPromise = null;
      }
      return makeStatus(record);
    })();
    record.hangupPromise = inFlight;
    return inFlight;
  }

  async function hangup(input) {
    const request = validateHangupRequest(input);
    const record = recordForScope(request);
    if (!record) controllerError('The local concierge operation was not found.', 'operation_not_found');
    return hangupRecord(record, request.reason);
  }

  async function reconcile(input) {
    assertNotDisposed();
    const request = validateReconcileRequest(input);
    const record = recordForScope(request);
    if (!record) controllerError('The local concierge operation was not found.', 'operation_not_found');

    // A status/reconcile race may deliver the exact request immediately after
    // a late, valid idle observation released the operation. Return that
    // immutable terminal proof idempotently instead of turning it into a new
    // native command.
    if (record.state === 'ended') return makeStatus(record);

    // Reconciliation is not a generic Stop and never takes over a healthy
    // dialing/ringing/connected operation. It exists only to repeat cleanup
    // for the exact retained operation after a native action became
    // ambiguous. Any other state remains fail-closed and globally locked.
    const cleanupEligible = activeRecord === record
      && record.nativeActionStarted
      && record.blocksNewCalls
      && (record.state === 'unknown' || record.state === 'ending' || record.state === 'blocked');
    if (!cleanupEligible) {
      controllerError('The local concierge operation cannot be reconciled safely.', 'operation_busy');
    }
    return hangupRecord(record, 'cleanup', { reconcileIdleOnly: true });
  }

  /**
   * An inbound caller can end from their own device without a public macOS
   * lifecycle event. This path is deliberately available only after the
   * renderer operator explicitly confirms that fact. It releases the retained
   * audio lease; unlike hangup/reconcile it must not press or inspect Phone.
   */
  async function releaseInbound(input) {
    assertNotDisposed();
    const request = validateInboundReleaseRequest(input);
    const record = recordForScope(request);
    if (!record) controllerError('The local concierge operation was not found.', 'operation_not_found');
    if (record.actionKind !== 'answer') {
      controllerError('Only an inbound answer operation can be released by operator confirmation.', 'operation_busy');
    }
    if (record.state === 'ended') return makeStatus(record);
    const eligible = activeRecord === record
      && record.nativeActionStarted
      && ['connected', 'unknown', 'ending'].includes(record.state)
      && typeof usableAdapter.releaseInbound === 'function';
    if (!eligible) {
      controllerError('The inbound operation cannot be released by operator confirmation.', 'operation_busy');
    }
    if (record.releasePromise) return record.releasePromise;
    if (record.state !== 'ending') transition(record, 'ending', 'operator_confirmed_end');
    const inFlight = (async () => {
      try {
        const result = await withTimeout(
          () => usableAdapter.releaseInbound(adapterCommand(record, { action: 'inbound_caller_end_confirmed' })),
          timeouts.hangup,
          'inbound_release_timeout',
        );
        if (result !== undefined) reportAdapterObservation(record, result);
      } catch {
        forceUnknown(record, 'adapter_state_unknown');
      } finally {
        if (record.releasePromise === inFlight) record.releasePromise = null;
      }
      return makeStatus(record);
    })();
    record.releasePromise = inFlight;
    return inFlight;
  }

  async function readiness() {
    const value = await probeReadiness();
    // Inbound answers cannot spend ring-window time on a fresh Phone/audio
    // traversal. Keep the most recent server-triggered readiness proof warm;
    // answer() never invents or delays a proof when this one is absent.
    inboundWarmReadiness = Object.freeze({
      readiness: value,
      expiresAtMonotonicMs: safeMonotonicTime(monotonicNow, -1) + INBOUND_WARM_READINESS_TTL_MS,
    });
    if (!activeRecord && !disposed) {
      dialReadinessReceipt = Object.freeze({
        readiness: value,
        expiresAtMonotonicMs: safeMonotonicTime(monotonicNow, -1) + DIAL_READINESS_RECEIPT_TTL_MS,
      });
    }
    return value;
  }

  async function selfTest() {
    assertNotDisposed();
    dialReadinessReceipt = null;
    if (activeRecord) controllerError('A local concierge call is active or ambiguous.', 'operation_busy');
    return probeReadiness({ selfTest: true });
  }

  function status() {
    return makeStatus();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('Local concierge event listener must be a function.');
    if (listeners.size >= MAX_EVENT_LISTENERS) {
      controllerError('Too many local concierge native event listeners are registered.', 'listener_limit');
    }
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  async function dispose() {
    if (disposed) return makeStatus();
    dialReadinessReceipt = null;
    inboundWarmReadiness = null;
    if (activeRecord) {
      // App quit and loss of the bridge are explicit cleanup contexts.  The
      // controller never retries a dial here; it only makes one bounded
      // hangup attempt and leaves ambiguity fail-closed if idle cannot be
      // observed before teardown.
      await hangupRecord(activeRecord, 'app_quit');
    }
    try {
      if (adapterContract.valid && typeof usableAdapter.dispose === 'function') {
        await withTimeout(() => usableAdapter.dispose(), timeouts.hangup, 'adapter_dispose_timeout');
      }
    } catch {
      // `hangupRecord` already preserves the active interlock if it cannot
      // prove idle.  No raw adapter error belongs in public state.
    }
    disposed = true;
    listeners.clear();
    return makeStatus();
  }

  return Object.freeze({
    readiness,
    selfTest,
    dial,
    answer,
    watchInbound,
    handoff,
    reserveInbound,
    reportInbound,
    hangup,
    reconcile,
    releaseInbound,
    status,
    subscribe,
    dispose,
    // These are intentionally not IPC methods.  They let the future Electron
    // owner wire lifecycle hooks without exposing a generic native-control
    // surface to renderers or provider/model processes.
    latestReadiness: () => latestReadiness,
  });
}

module.exports = {
  SUPPORTED_HOST_PLATFORMS,
  LocalConciergeCallControllerError,
  createLocalConciergeCallController,
};

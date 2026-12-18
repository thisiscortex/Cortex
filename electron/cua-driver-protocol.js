// Pure protocol module for the authenticated cua-driver Electron service
// (Stage C, plans/cortex-chat-hud/08-cua-driver-integration.md). No Electron
// imports -- node --test-able, same discipline as chat-hud-bounds.js.
//
// Owns: the action allowlist and request/response shape, byte/entry caps for
// what crosses the loopback bridge, log redaction, and the pure
// session-bookkeeping (LRU + idle TTL + one serialized call per entry) that
// electron/cua-driver-service.mjs wires to real driver clients. `permissions`
// is a host-only diagnostic action; it is intentionally absent from the
// provider-facing computer_use schema.

'use strict';

const CUA_READ_ACTIONS = Object.freeze(['status', 'doctor', 'permissions', 'list_apps', 'list_windows', 'capture', 'wait']);
// Stage F: visible, target-focused mutation, flag-gated off by default
// (CC_CUA_MUTATION_ENABLED). Every mutating action is scoped to an explicit
// (pid, windowId) target -- see needsWindowTarget below -- so click/scroll
// coordinates are window-local screenshot pixels, never screen-absolute, and
// the driver delivers them to that window rather than to whatever happens to
// sit at a screen point. That targeting, not coordinate arbitration, is what
// keeps a mutation off the Chat HUD: the HUD is a different window and is
// never a legal target. electron/computer-control-main.js still arbitrates
// the untargeted (desktop-scope) case for the classic click/scroll tools.
const CUA_MUTATING_ACTIONS = Object.freeze(['click', 'type', 'key', 'scroll', 'drag']);
const CUA_ACTIONS = Object.freeze([...CUA_READ_ACTIONS, ...CUA_MUTATING_ACTIONS]);
const CUA_CAPTURE_MODES = Object.freeze(['som', 'vision', 'ax']);

const CUA_MAX_TYPE_TEXT_BYTES = 4 * 1024;
const CUA_MAX_KEY_LENGTH = 64;
const CUA_MAX_COORDINATE = 1_000_000;

const MAX_SESSION_CLIENTS = 8;
const SESSION_IDLE_TTL_MS = 15 * 60_000;
const MAX_TIMEOUT_MS = 10_000;

// Hard byte caps a risk doc does not otherwise cover (plan Stage B "Response
// shaping" section): screenshots are not persisted by the Cortex host, but
// provider CLIs persist their own transcripts, so uncapped images bloat those
// invisibly.
const CUA_IMAGE_MAX_LONG_EDGE_PX = 1280;
const CUA_IMAGE_MAX_BYTES = 1.5 * 1024 * 1024;
const CUA_AX_TEXT_MAX_BYTES = 64 * 1024;
const CUA_ELEMENT_LIST_MAX = 200;

const MAX_CALL_REQUEST_BYTES = 64 * 1024;
const MAX_CALL_RESPONSE_BYTES = 4 * 1024 * 1024;

class CuaDriverProtocolError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'CuaDriverProtocolError';
    this.code = code;
  }
}

function protocolError(message, code) {
  throw new CuaDriverProtocolError(message, code);
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteCoordinate(value) {
  return Number.isFinite(value) && Math.abs(value) <= CUA_MAX_COORDINATE;
}

/**
 * Validates a computer_use call request before it is ever handed to a driver
 * client. `mutationEnabled` is this Electron process's own independent gate
 * (not merely trusting whatever the calling MCP process's env says) -- the
 * loopback bridge is a separate trust boundary, so mutation must be refused
 * here even if a compromised/older MCP child somehow asked for it.
 */
function validateCallRequest(request, { mutationEnabled = false } = {}) {
  if (!isPlainObject(request)) return protocolError('The cua-driver call request is invalid.', 'invalid_request');
  // `keyCombo`, not `key` -- the session-identity envelope this request rides
  // inside of (electron/cua-driver-main.js's `call()`) already owns the name
  // `key` for the session key, and the two must never collide in one flat
  // wire object.
  const {
    action, mode, timeoutMs, pid, windowId, onScreenOnly, deliveryMode, x, y, elementToken,
    button, count, text, keyCombo, amount, axis,
    fromX, fromY, toX, toY, durationMs, steps,
    ...rest
  } = request;
  if (Object.keys(rest).length > 0) return protocolError('The cua-driver call request has unsupported fields.', 'invalid_request');
  if (typeof action !== 'string' || !CUA_ACTIONS.includes(action)) {
    return protocolError('The cua-driver call action is not permitted.', 'action_not_allowed');
  }
  const mutating = CUA_MUTATING_ACTIONS.includes(action);
  if (mutating && !mutationEnabled) {
    return protocolError('Computer-use mutation is disabled.', 'mutation_disabled');
  }
  if (mode !== undefined && !CUA_CAPTURE_MODES.includes(mode)) {
    return protocolError('The cua-driver capture mode is invalid.', 'invalid_request');
  }
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_TIMEOUT_MS)) {
    return protocolError('The cua-driver call timeout is invalid.', 'invalid_request');
  }
  const result = { action, mode: mode ?? null, timeoutMs: timeoutMs ?? MAX_TIMEOUT_MS };
  if (onScreenOnly !== undefined) {
    if (action !== 'list_windows' || typeof onScreenOnly !== 'boolean') {
      return protocolError('Invalid window visibility filter.', 'invalid_request');
    }
    result.onScreenOnly = onScreenOnly;
  }
  if (action === 'list_windows' && pid !== undefined) {
    if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) {
      return protocolError('Invalid window process filter.', 'invalid_request');
    }
    result.pid = pid;
  }
  // Every capture is window-scoped. Full-display vision can expose unrelated
  // apps, credentials, notifications, or Cortex's own HUD; admit it only as a
  // future explicit capability, never as the default meaning of mode=vision.
  const needsWindowTarget = action === 'capture' || CUA_MUTATING_ACTIONS.includes(action);
  if (needsWindowTarget) {
    if (!Number.isInteger(pid) || pid < 1 || !Number.isInteger(windowId) || windowId < 1) {
      return protocolError('The cua-driver action requires a pid and windowId from list_windows.', 'target_required');
    }
    result.pid = pid;
    result.windowId = windowId;
  }
  if (deliveryMode !== undefined && deliveryMode !== 'background' && deliveryMode !== 'foreground') {
    return protocolError('The cua-driver delivery mode is invalid.', 'invalid_request');
  }
  // A Cortex action is always visible and foreground-targeted. Continue to
  // accept the old `background` value on the private wire for compatibility
  // with an already-running MCP child, but normalize it here so callers cannot
  // bypass the focus-before-cursor invariant.
  if (mutating) result.deliveryMode = 'foreground';
  else if (deliveryMode !== undefined) result.deliveryMode = deliveryMode;
  if ((action === 'scroll' || action === 'click') && elementToken === undefined) {
    if (!isFiniteCoordinate(x) || !isFiniteCoordinate(y)) {
      return protocolError('The cua-driver call is missing valid window-local coordinates.', 'invalid_request');
    }
    result.x = x;
    result.y = y;
  }
  if (elementToken !== undefined) {
    if (!['click', 'type', 'key', 'scroll'].includes(action)
      || typeof elementToken !== 'string' || elementToken.length === 0 || elementToken.length > 128) {
      return protocolError('The cua-driver element token is invalid.', 'invalid_request');
    }
    result.elementToken = elementToken;
  }
  if (action === 'click') {
    if (button !== undefined && button !== 'left' && button !== 'right' && button !== 'middle') {
      return protocolError('The cua-driver click button is invalid.', 'invalid_request');
    }
    if (count !== undefined && count !== 1 && count !== 2) {
      return protocolError('The cua-driver click count is invalid.', 'invalid_request');
    }
    result.button = button ?? 'left';
    result.count = count ?? 1;
  }
  if (action === 'scroll') {
    if (!Number.isFinite(amount)) return protocolError('The cua-driver scroll amount is invalid.', 'invalid_request');
    if (axis !== undefined && axis !== 'vertical' && axis !== 'horizontal') {
      return protocolError('The cua-driver scroll axis is invalid.', 'invalid_request');
    }
    result.amount = amount;
    result.axis = axis ?? 'vertical';
  }
  if (action === 'type') {
    if (typeof text !== 'string' || text.length === 0 || Buffer.byteLength(text, 'utf8') > CUA_MAX_TYPE_TEXT_BYTES) {
      return protocolError('The cua-driver type text is invalid or too large.', 'invalid_request');
    }
    result.text = text;
  }
  if (action === 'key') {
    if (typeof keyCombo !== 'string' || keyCombo.length === 0 || keyCombo.length > CUA_MAX_KEY_LENGTH) {
      return protocolError('The cua-driver key combo is invalid.', 'invalid_request');
    }
    result.keyCombo = keyCombo;
  }
  if (action === 'drag') {
    if (![fromX, fromY, toX, toY].every(isFiniteCoordinate)) {
      return protocolError('The cua-driver drag requires valid window-local start and end coordinates.', 'invalid_request');
    }
    if (durationMs !== undefined && (!Number.isInteger(durationMs) || durationMs < 0 || durationMs > 10_000)) {
      return protocolError('The cua-driver drag duration is invalid.', 'invalid_request');
    }
    if (steps !== undefined && (!Number.isInteger(steps) || steps < 1 || steps > 200)) {
      return protocolError('The cua-driver drag steps value is invalid.', 'invalid_request');
    }
    if (button !== undefined && button !== 'left' && button !== 'right' && button !== 'middle') {
      return protocolError('The cua-driver drag button is invalid.', 'invalid_request');
    }
    Object.assign(result, {
      fromX, fromY, toX, toY,
      durationMs: durationMs ?? 500,
      steps: steps ?? 20,
      button: button ?? 'left',
    });
  }
  return result;
}

/** Never let a request/response payload cross the loopback bridge unbounded. */
function assertBoundedJsonSize(value, maxBytes, label) {
  const size = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
  if (size > maxBytes) protocolError(`The cua-driver ${label} exceeds its size limit.`, `${label}_too_large`);
  return size;
}

/** Log lines must never contain typed text, AX strings, or labels -- length only. */
function redactForLog(action, args) {
  const redacted = { action };
  if (args && typeof args === 'object') {
    for (const [key, value] of Object.entries(args)) {
      if (typeof value === 'string') redacted[key] = `<redacted:${value.length}b>`;
      else if (Buffer.isBuffer(value)) redacted[key] = `<redacted:${value.length}b>`;
      else redacted[key] = typeof value;
    }
  }
  return redacted;
}

/**
 * Pure LRU + idle-TTL + single-in-flight-call session bookkeeping. The
 * `createClient`/`disposeClient` callbacks own the actual driver connection;
 * this class only owns lifecycle and never touches captured content.
 */
class CuaSessionRegistry {
  constructor({ createClient, disposeClient, maxClients = MAX_SESSION_CLIENTS, idleTtlMs = SESSION_IDLE_TTL_MS, now = Date.now } = {}) {
    if (typeof createClient !== 'function' || typeof disposeClient !== 'function') {
      throw new TypeError('CuaSessionRegistry requires createClient and disposeClient callbacks.');
    }
    this._createClient = createClient;
    this._disposeClient = disposeClient;
    this._maxClients = maxClients;
    this._idleTtlMs = idleTtlMs;
    this._now = now;
    /** @type {Map<string, { client: unknown, lastUsedAt: number, inFlight: Promise<unknown> | null }>} */
    this._entries = new Map();
    /** In-flight entry creation per key, so two concurrent calls for the same
     * brand-new key share one client instead of racing to create two. */
    this._creating = new Map();
  }

  size() {
    return this._entries.size;
  }

  has(key) {
    return this._entries.has(key);
  }

  async _evictIdle() {
    const cutoff = this._now() - this._idleTtlMs;
    for (const [key, entry] of this._entries) {
      if (!entry.inFlight && entry.lastUsedAt < cutoff) {
        this._entries.delete(key);
        await this._disposeClient(entry.client).catch(() => {});
      }
    }
  }

  async _evictLruIfFull() {
    if (this._entries.size < this._maxClients) return;
    // Map preserves insertion order; re-inserting on touch keeps it LRU-ordered.
    let oldestKey = null;
    let oldestTime = Infinity;
    for (const [key, entry] of this._entries) {
      if (entry.inFlight) continue; // never evict a session with a call in flight
      if (entry.lastUsedAt < oldestTime) {
        oldestTime = entry.lastUsedAt;
        oldestKey = key;
      }
    }
    if (oldestKey === null) protocolError('All cua-driver sessions are busy.', 'sessions_exhausted');
    const evicted = this._entries.get(oldestKey);
    this._entries.delete(oldestKey);
    await this._disposeClient(evicted.client).catch(() => {});
  }

  async _entryFor(key) {
    await this._evictIdle();
    let entry = this._entries.get(key);
    if (entry) {
      // Touch: move to the end for LRU recency by re-inserting.
      this._entries.delete(key);
      this._entries.set(key, entry);
      return entry;
    }
    const existingCreation = this._creating.get(key);
    if (existingCreation) return existingCreation;
    const creation = (async () => {
      await this._evictLruIfFull();
      const client = await this._createClient(key);
      const created = { client, lastUsedAt: this._now(), inFlight: null };
      this._entries.set(key, created);
      return created;
    })();
    this._creating.set(key, creation);
    try {
      return await creation;
    } finally {
      this._creating.delete(key);
    }
  }

  /**
   * Runs exactly one call at a time per session key. A second concurrent call
   * for the same key waits for the first to settle rather than racing the
   * same driver connection -- an ambiguous mutating call is never retried
   * automatically.
   */
  async call(key, fn) {
    const entry = await this._entryFor(key);
    const previous = entry.inFlight || Promise.resolve();
    const run = previous.then(() => fn(entry.client), () => fn(entry.client));
    const settled = run.finally(() => {
      entry.lastUsedAt = this._now();
      if (entry.inFlight === settled) entry.inFlight = null;
    });
    entry.inFlight = settled;
    return settled;
  }

  /** Releases exactly the caller's own session; never another key's. */
  async release(key) {
    const entry = this._entries.get(key);
    if (!entry) return false;
    this._entries.delete(key);
    if (entry.inFlight) await entry.inFlight.catch(() => {});
    await this._disposeClient(entry.client).catch(() => {});
    return true;
  }

  async releaseAll() {
    const keys = [...this._entries.keys()];
    for (const key of keys) await this.release(key);
  }
}

module.exports = {
  CUA_READ_ACTIONS,
  CUA_MUTATING_ACTIONS,
  CUA_ACTIONS,
  CUA_CAPTURE_MODES,
  MAX_SESSION_CLIENTS,
  SESSION_IDLE_TTL_MS,
  MAX_TIMEOUT_MS,
  CUA_IMAGE_MAX_LONG_EDGE_PX,
  CUA_IMAGE_MAX_BYTES,
  CUA_AX_TEXT_MAX_BYTES,
  CUA_ELEMENT_LIST_MAX,
  MAX_CALL_REQUEST_BYTES,
  MAX_CALL_RESPONSE_BYTES,
  CuaDriverProtocolError,
  validateCallRequest,
  assertBoundedJsonSize,
  redactForLog,
  CuaSessionRegistry,
};

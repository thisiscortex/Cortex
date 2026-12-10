// Guards that sit between "a message arrived" and "ask the engine", shared by
// every messenger sidecar.
//
// - The batcher waits for a short quiet gap so several quick messages from one
//   person become one turn and one reply, instead of one reply per line.
// - The limiter caps replies per contact in a sliding window. Two auto-replies
//   (or an auto-responder on the other side) would otherwise answer each other
//   forever, each round costing a model turn.

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function createReplyLimiter({ max = 12, windowMs = 10 * 60 * 1000, now = Date.now } = {}) {
  const limit = positiveNumber(max, 12);
  const window = positiveNumber(windowMs, 10 * 60 * 1000);
  const history = new Map();
  const blocked = new Set();

  // Records a reply for `key` when it is under the cap. `firstBlock` is true
  // only for the first refusal of a run, so the caller can log once. `override`
  // ({ max, windowMs }) carries the owner's current setting, read per message.
  function tryAcquire(key, override) {
    const cap = positiveNumber(override && override.max, limit);
    const span = positiveNumber(override && override.windowMs, window);
    const at = now();
    const recent = (history.get(key) || []).filter((t) => at - t < span);
    if (recent.length >= cap) {
      history.set(key, recent);
      const firstBlock = !blocked.has(key);
      blocked.add(key);
      return { ok: false, firstBlock, retryInMs: span - (at - recent[0]), max: cap, windowMs: span };
    }
    recent.push(at);
    history.set(key, recent);
    blocked.delete(key);
    return { ok: true };
  }

  return { tryAcquire, limit, windowMs: window };
}

// Collects items per key and calls `onFlush(key, items)` once the key has been
// quiet for `delayMs`, or `maxWaitMs` after its first item, whichever is first.
function createMessageBatcher({ delayMs = 2500, maxWaitMs = 15000, onFlush, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const delay = Math.max(0, Number(delayMs) || 0);
  const maxWait = Math.max(delay, Number(maxWaitMs) || 0);
  const pending = new Map();

  function flush(key) {
    const entry = pending.get(key);
    if (!entry) return;
    pending.delete(key);
    clearTimer(entry.timer);
    Promise.resolve()
      .then(() => onFlush(key, entry.items))
      .catch((err) => console.error(`⚠️  Auto-reply batch for ${key} failed:`, err && err.message));
  }

  function push(key, item) {
    if (delay === 0) {
      Promise.resolve()
        .then(() => onFlush(key, [item]))
        .catch((err) => console.error(`⚠️  Auto-reply batch for ${key} failed:`, err && err.message));
      return;
    }
    const entry = pending.get(key) || { items: [], firstAt: Date.now(), timer: null };
    entry.items.push(item);
    if (entry.timer) clearTimer(entry.timer);
    const wait = Math.max(0, Math.min(delay, entry.firstAt + maxWait - Date.now()));
    entry.timer = setTimer(() => flush(key), wait);
    if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref();
    pending.set(key, entry);
  }

  return { push, flush, size: () => pending.size };
}

module.exports = { createReplyLimiter, createMessageBatcher };

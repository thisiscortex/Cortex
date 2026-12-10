// Browser → session bridge for agent injections.
//
// A script registered with `browser_inject register` + `bridge` gets a local
// `cortex.ask({ key, vars, capture, maxAgeSec })`. The page side only queues
// requests inside the registration's own isolated world; this module pulls
// them (no page → host channel exists), resumes the registering session with
// the user-approved prompt template, validates the answer against the
// approved response schema, and resolves the page's promise.
//
// Protocol and limits: docs/INTERFACES.md ("Browser → session bridge").

const fs = require('fs');
const path = require('path');
const {
  buildBridgePrompt,
  buildRepairPrompt,
  normalizePageRequest,
  parseBridgeAnswer,
} = require('./internal-browser-bridge-policy');
const { consumeSessionNdjson, sessionTurnUrls } = require('./cortex-session-turn-client');

const PUMP_INTERVAL_MS = 1000;
const MAX_DRAIN_PER_PULL = 8;
const MAX_OUTBOX = 20;
const MAX_CAPTURES_PER_ENTRY = 20;
const BUSY_RETRY_MIN_MS = 2000;
const BUSY_RETRY_MAX_MS = 30_000;
const PAGE_CALL_TIMEOUT_MS = 5000;
const BUSY_CODES = new Set(['session_turn_in_progress', 'external_session_active', 'http_409']);

// Runs inside the registration's isolated world, before the agent source.
// `cortex` is a local of the injection wrapper, never a global.
function bridgePreludeCode() {
  return `const cortex = (() => {
  const S = globalThis.__cortexBridge || (globalThis.__cortexBridge = { seq: 0, outbox: [], waiters: new Map() });
  return Object.freeze({
    ask(input = {}) {
      return new Promise((resolve) => {
        // Set when the injection is removed: timers the script left running
        // in this document must not wait forever on a host that stopped pulling.
        if (S.closed) {
          resolve(S.closed);
          return;
        }
        if (S.outbox.length >= ${MAX_OUTBOX}) {
          resolve({ ok: false, code: 'queue_full', error: 'Too many unsent bridge requests on this page.' });
          return;
        }
        const rid = 'r' + Date.now().toString(36) + '_' + (++S.seq);
        let request;
        try {
          request = JSON.parse(JSON.stringify({ rid, key: input.key, vars: input.vars, capture: input.capture, maxAgeSec: input.maxAgeSec }));
        } catch (error) {
          resolve({ ok: false, code: 'invalid_request', error: 'cortex.ask input must be JSON-serializable.' });
          return;
        }
        S.waiters.set(rid, resolve);
        S.outbox.push(request);
      });
    },
  });
})();
`;
}

function drainCode() {
  return `(() => {
  const S = globalThis.__cortexBridge;
  if (!S || !S.outbox.length) return null;
  return S.outbox.splice(0, ${MAX_DRAIN_PER_PULL});
})()`;
}

function resolveCode(rid, result) {
  return `(() => {
  const S = globalThis.__cortexBridge;
  const waiter = S && S.waiters.get(${JSON.stringify(rid)});
  if (!waiter) return false;
  S.waiters.delete(${JSON.stringify(rid)});
  waiter(${JSON.stringify(result)});
  return true;
})()`;
}

function rejectAllCode(result) {
  return `(() => {
  const S = globalThis.__cortexBridge;
  if (!S) return 0;
  S.closed = ${JSON.stringify(result)};
  const waiters = [...S.waiters.values()];
  S.waiters.clear();
  S.outbox.length = 0;
  for (const waiter of waiters) waiter(${JSON.stringify(result)});
  return waiters.length;
})()`;
}

function selectorRectCode(selector) {
  return `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const x = Math.max(0, Math.floor(r.left));
  const y = Math.max(0, Math.floor(r.top));
  const width = Math.min(Math.ceil(r.right), innerWidth) - x;
  const height = Math.min(Math.ceil(r.bottom), innerHeight) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
})()`;
}

function failure(code, error) {
  return { ok: false, code, error };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Page did not respond in time.')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function defaultLog(event, fields) {
  console.log(`[browser-bridge] ${JSON.stringify({ event: `browser_bridge.${event}`, ...fields })}`);
}

function createInternalBrowserAgentBridge({
  getAppUrl,
  getPages,
  executeInEntryWorld,
  log = defaultLog,
  now = () => Date.now(),
  fetchImpl = (...args) => fetch(...args),
  pumpIntervalMs = PUMP_INTERVAL_MS,
  busyRetryMinMs = BUSY_RETRY_MIN_MS,
}) {
  // entry.id -> bridge state
  const attached = new Map();
  // `${provider}:${sessionId}` -> tail promise; bridge turns for one session
  // run strictly one at a time, in arrival order.
  const sessionQueues = new Map();
  let pumpTimer = null;
  let pumping = false;

  function pageEligible(page, entry) {
    const webContents = page.webContents;
    if (page.background || !webContents || webContents.isDestroyed()) return false;
    const url = webContents.getURL();
    return /^https?:\/\//i.test(url) && entry.regex.test(url);
  }

  function callPage(state, page, code) {
    return withTimeout(executeInEntryWorld(state.entry, page.webContents, code), PAGE_CALL_TIMEOUT_MS);
  }

  function publicStatus(entryId) {
    const state = attached.get(entryId);
    if (!state) return null;
    return {
      targetProvider: state.target.provider,
      targetSessionId: state.target.sessionId,
      responseSchema: Boolean(state.config.responseSchema),
      allowCapture: state.config.allowCapture,
      pending: state.pending,
      done: state.done,
      failed: state.failed,
      ...(state.lastError ? { lastError: state.lastError } : {}),
      ...(state.lastDecisionAt ? { lastDecisionAt: new Date(state.lastDecisionAt).toISOString() } : {}),
    };
  }

  function attach(entry) {
    attached.set(entry.id, {
      entry,
      config: entry.bridge,
      target: entry.bridgeTarget,
      pending: 0,
      done: 0,
      failed: 0,
      lastError: undefined,
      lastDecisionAt: 0,
      lastAcceptedAt: 0,
      acceptedTimes: [],
      activeKeys: new Set(),
      captures: [],
      removed: false,
    });
    ensurePump();
  }

  async function detach(entry, pages) {
    const state = attached.get(entry.id);
    if (!state) return;
    state.removed = true;
    attached.delete(entry.id);
    if (!attached.size) stopPump();
    const removed = failure('removed', 'The injection was removed or expired.');
    await Promise.all(pages.filter((page) => pageEligible(page, entry)).map((page) => (
      callPage(state, page, rejectAllCode(removed)).catch(() => 0)
    )));
    for (const file of state.captures.splice(0)) fs.promises.unlink(file).catch(() => {});
    log('detached', { injectionId: entry.id });
  }

  function ensurePump() {
    if (pumpTimer || !attached.size) return;
    pumpTimer = setInterval(() => { void pump(); }, pumpIntervalMs);
    pumpTimer.unref?.();
  }

  function stopPump() {
    if (pumpTimer) clearInterval(pumpTimer);
    pumpTimer = null;
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      for (const state of [...attached.values()]) {
        for (const page of getPages()) {
          if (state.removed || !pageEligible(page, state.entry)) continue;
          let drained = null;
          try {
            drained = await callPage(state, page, drainCode());
          } catch {
            continue;
          }
          if (!Array.isArray(drained)) continue;
          for (const raw of drained) accept(state, page, raw);
        }
      }
    } finally {
      pumping = false;
    }
  }

  function deliver(state, page, rid, result, fields = {}) {
    const webContents = page.webContents;
    if (!webContents || webContents.isDestroyed()) {
      log('dropped', { injectionId: state.entry.id, requestId: rid, reason: 'page_closed', ...fields });
      return Promise.resolve(false);
    }
    return callPage(state, page, resolveCode(rid, result))
      .then((delivered) => {
        if (!delivered) log('dropped', { injectionId: state.entry.id, requestId: rid, reason: 'document_changed', ...fields });
        return delivered;
      })
      .catch(() => false);
  }

  function accept(state, page, raw) {
    const rid = typeof raw?.rid === 'string' ? raw.rid.slice(0, 64) : '';
    if (!rid) return;
    const reject = (code, error) => {
      log(code === 'rate_limited' || code === 'too_soon' ? 'rate_limited' : 'rejected', { injectionId: state.entry.id, requestId: rid, code });
      void deliver(state, page, rid, failure(code, error));
    };
    const checked = normalizePageRequest(raw, state.config);
    if (!checked.ok) return reject(checked.code, checked.error);
    const request = checked.request;
    const at = now();
    if (request.key && state.activeKeys.has(request.key)) return reject('duplicate', 'A request with this key is still pending.');
    if (state.pending >= state.config.maxPending) return reject('queue_full', `At most ${state.config.maxPending} bridge requests may be pending.`);
    if (state.lastAcceptedAt && at - state.lastAcceptedAt < state.config.minIntervalSec * 1000) {
      return reject('too_soon', `Requests must be at least ${state.config.minIntervalSec}s apart.`);
    }
    state.acceptedTimes = state.acceptedTimes.filter((time) => at - time < 3_600_000);
    if (state.acceptedTimes.length >= state.config.ratePerHour) {
      return reject('rate_limited', `At most ${state.config.ratePerHour} bridge requests per hour.`);
    }
    state.acceptedTimes.push(at);
    state.lastAcceptedAt = at;
    state.pending += 1;
    if (request.key) state.activeKeys.add(request.key);
    log('enqueued', { injectionId: state.entry.id, requestId: rid });

    const job = { state, page, rid, request, requestedAt: at, pageUrl: page.webContents.getURL() };
    const queueKey = `${state.target.provider}:${state.target.sessionId}`;
    const tail = (sessionQueues.get(queueKey) || Promise.resolve()).then(() => runJob(job));
    const settled = tail.catch(() => {});
    sessionQueues.set(queueKey, settled);
    void settled.then(() => {
      if (sessionQueues.get(queueKey) === settled) sessionQueues.delete(queueKey);
    });
  }

  async function capture(job) {
    const { state, page, request, rid } = job;
    let rect;
    if (request.capture.kind === 'selector') {
      rect = await callPage(state, page, selectorRectCode(request.capture.selector));
      if (!rect) throw Object.assign(new Error('The capture selector matched no visible element.'), { code: 'capture_failed' });
    }
    const image = await page.webContents.capturePage(rect || undefined);
    if (!image || image.isEmpty()) {
      throw Object.assign(new Error('The page produced an empty screenshot (is the browser tab visible?).'), { code: 'capture_failed' });
    }
    const dir = state.target.uploadsDir;
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${state.entry.id}-${rid.replace(/[^\w-]/g, '_')}.png`);
    await fs.promises.writeFile(file, image.toPNG());
    state.captures.push(file);
    while (state.captures.length > MAX_CAPTURES_PER_ENTRY) fs.promises.unlink(state.captures.shift()).catch(() => {});
    log('captured', { injectionId: state.entry.id, requestId: rid });
    return file;
  }

  // One resumed turn, retried while the session is busy with another turn.
  async function runTurn(job, message, attachments, deadline) {
    const { state } = job;
    const { url, approvalUrl } = sessionTurnUrls(getAppUrl(), state.target);
    let delay = busyRetryMinMs;
    while (true) {
      if (state.removed) throw Object.assign(new Error('The injection was removed.'), { code: 'removed' });
      const remaining = deadline - now();
      if (remaining <= 0) throw Object.assign(new Error('The session did not answer in time.'), { code: 'timeout' });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remaining);
      let turnId = '';
      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-cortex-notification-owner': 'browser-bridge' },
          body: JSON.stringify({
            message,
            provider: state.target.provider,
            // Page data is untrusted: never let a bridge turn inherit Full or
            // approve-all. Every approval it raises is denied by the client.
            permissionMode: 'default',
            ...(attachments.length ? { attachments } : {}),
          }),
        });
        const done = await consumeSessionNdjson(response, approvalUrl, {
          label: 'Browser bridge turn',
          fetchImpl,
          onEvent: (event) => { if (event?.type === 'turn' && typeof event.turnId === 'string') turnId = event.turnId; },
        });
        if (!done || typeof done.reply !== 'string') {
          throw Object.assign(new Error('The session finished without a reply.'), { code: 'turn_failed' });
        }
        return done.reply;
      } catch (error) {
        if (controller.signal.aborted) {
          if (turnId) {
            void fetchImpl(new URL(`/api/session/${encodeURIComponent(state.target.slug)}/${encodeURIComponent(state.target.sessionId)}/interrupt`, getAppUrl()), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ turnId }),
            }).catch(() => {});
          }
          throw Object.assign(new Error('The session did not answer in time.'), { code: 'timeout' });
        }
        if (!BUSY_CODES.has(error?.code)) {
          throw Object.assign(new Error(error?.message || 'The session turn failed.'), { code: error?.code === 'removed' ? 'removed' : 'turn_failed' });
        }
        log('busy', { injectionId: state.entry.id, requestId: job.rid, retryInMs: delay });
        await sleep(Math.min(delay, Math.max(0, deadline - now())));
        delay = Math.min(delay * 2, BUSY_RETRY_MAX_MS);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  async function runJob(job) {
    const { state, page, rid, request, requestedAt } = job;
    const deadline = requestedAt + state.config.timeoutSec * 1000;
    const startedAt = now();
    let result;
    try {
      if (state.removed) throw Object.assign(new Error('The injection was removed.'), { code: 'removed' });
      const attachments = request.capture ? [await capture(job)] : [];
      log('dispatched', { injectionId: state.entry.id, requestId: rid });
      const prompt = buildBridgePrompt({
        config: state.config,
        injectionId: state.entry.id,
        pageUrl: job.pageUrl,
        requestedAt,
        varsJson: request.varsJson,
        attachmentLabel: request.capture ? (request.capture.kind === 'selector' ? `"${request.capture.selector}"` : 'the viewport') : '',
      });
      let text = await runTurn(job, prompt, attachments, deadline);
      let answer = parseBridgeAnswer(state.config, text);
      if (!answer.ok) {
        log('invalid', { injectionId: state.entry.id, requestId: rid, attempt: 1 });
        text = await runTurn(job, buildRepairPrompt({ config: state.config, problems: answer.problems }), [], deadline);
        answer = parseBridgeAnswer(state.config, text);
        if (!answer.ok) {
          throw Object.assign(new Error(`The answer did not match the schema: ${answer.problems.slice(0, 5).join('; ')}`), { code: 'invalid_response' });
        }
      }
      const completedAt = now();
      if (request.maxAgeSec && completedAt - requestedAt > request.maxAgeSec * 1000) {
        throw Object.assign(new Error(`The answer arrived after ${request.maxAgeSec}s.`), { code: 'stale' });
      }
      result = {
        ok: true,
        ...(answer.data !== undefined ? { data: answer.data } : {}),
        text,
        requestId: rid,
        requestedAt: new Date(requestedAt).toISOString(),
        completedAt: new Date(completedAt).toISOString(),
      };
      state.done += 1;
      state.lastDecisionAt = completedAt;
      state.lastError = undefined;
      log('done', { injectionId: state.entry.id, requestId: rid, durationMs: completedAt - startedAt });
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'turn_failed';
      result = failure(code, String(error?.message || error).slice(0, 500));
      state.failed += 1;
      state.lastError = `${code}: ${result.error}`;
      log(code === 'stale' ? 'stale' : 'failed', { injectionId: state.entry.id, requestId: rid, code, durationMs: now() - startedAt });
    } finally {
      state.pending = Math.max(0, state.pending - 1);
      if (request.key) state.activeKeys.delete(request.key);
    }
    if (!state.removed) await deliver(state, page, rid, result);
  }

  function dispose() {
    stopPump();
    for (const state of attached.values()) state.removed = true;
    attached.clear();
  }

  return { attach, detach, publicStatus, pump, dispose };
}

module.exports = {
  createInternalBrowserAgentBridge,
  bridgePreludeCode,
  __bridgeTestUtils: { drainCode, resolveCode, rejectAllCode },
};

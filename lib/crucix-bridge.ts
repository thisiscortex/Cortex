import { crucixUrl } from './crucix-env';
import { crucixHealth, crucixResponds } from './crucix-runtime';
import { crucixInstalled } from './crucix-installer';
import { SseParser, frameJson } from './crucix-sse';
import {
  deltaFromSweepPayload,
  extractCrucixMarketSnapshot,
  normalizeCrucixNewsFeed,
  selectFiredEvents,
  type CrucixDispatchState,
  type CrucixEvent,
} from './crucix-events';
import { loadCrucixDispatchState, saveCrucixDispatchState } from './crucix-dispatch-state';

// The long-lived link between Crucix and Cortex.
//
// It lives in the Next server process rather than the Electron main process,
// because Electron main has no access to this codebase's TypeScript — every
// existing electron/*.js file reaches app logic over HTTP instead (see
// electron/native-automation-main.js). Hosting the bridge here lets it reuse
// lib/crucix-events.ts directly instead of duplicating the whole event contract
// in plain JS. Process-wide state is anchored on `global`, the same technique
// lib/postiz-runtime.ts and lib/turn-control-registry.ts already use, so a single
// connection survives Next's module reloads.

export type CrucixBridgeState = 'stopped' | 'connecting' | 'connected' | 'disconnected';

export interface CrucixBridgeStatus {
  state: CrucixBridgeState;
  since: string | null;
  lastFrameAt: string | null;
  lastSweepAt: string | null;
  lastError: string | null;
  attempts: number;
  /** Sweeps seen since start (including ones that produced no events). */
  sweeps: number;
  /** Events that crossed a rising edge since start. */
  firedEvents: number;
  /** Non-null when a reconnect discovered we had missed at least one sweep. */
  missedSweepGapMinutes: number | null;
}

/** Called with the events that crossed a rising edge. Supplied by the dispatcher. */
export type CrucixEventHandler = (events: CrucixEvent[], context: CrucixSweepContext) => void | Promise<void>;

export interface CrucixSweepContext {
  sweepAt: string | null;
  /** How stale our picture is, when a reconnect skipped sweeps. */
  missedSweepGapMinutes: number | null;
  /** Total events in the sweep, before edge-triggering. */
  totalInSweep: number;
  /** Prices captured by Crucix in this exact sweep. */
  marketSnapshot?: import('./crucix-events').CrucixMarketSnapshot | null;
}

interface BridgeStore {
  state: CrucixBridgeState;
  since: number | null;
  lastFrameAt: number | null;
  lastError: string | null;
  attempts: number;
  sweeps: number;
  firedEvents: number;
  missedSweepGapMinutes: number | null;
  controller: AbortController | null;
  reconnectTimer: NodeJS.Timeout | null;
  watchdog: NodeJS.Timeout | null;
  running: boolean;
  handler: CrucixEventHandler | null;
  dispatchState: CrucixDispatchState;
}

declare global {
  // eslint-disable-next-line no-var
  var __crucixBridge: BridgeStore | undefined;
}

function store(): BridgeStore {
  if (!global.__crucixBridge) {
    global.__crucixBridge = {
      state: 'stopped',
      since: null,
      lastFrameAt: null,
      lastError: null,
      attempts: 0,
      sweeps: 0,
      firedEvents: 0,
      missedSweepGapMinutes: null,
      controller: null,
      reconnectTimer: null,
      watchdog: null,
      running: false,
      handler: null,
      dispatchState: loadCrucixDispatchState(),
    };
  }
  return global.__crucixBridge;
}

// A silent SSE socket is indistinguishable from a healthy idle one, and Crucix
// only speaks every 15 minutes. Anything longer than a sweep interval plus slack
// means the connection is dead, not quiet.
const IDLE_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_BACKOFF_MS = 30_000;

function backoffMs(attempts: number): number {
  const base = Math.min(MAX_BACKOFF_MS, 1_000 * (2 ** Math.min(Math.max(attempts - 1, 0), 5)));
  // ±20% jitter so several Cortex windows don't reconnect in lockstep.
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export function getCrucixBridgeStatus(): CrucixBridgeStatus {
  const s = store();
  return {
    state: s.state,
    since: s.since ? new Date(s.since).toISOString() : null,
    lastFrameAt: s.lastFrameAt ? new Date(s.lastFrameAt).toISOString() : null,
    lastSweepAt: s.dispatchState.lastSweepAt,
    lastError: s.lastError,
    attempts: s.attempts,
    sweeps: s.sweeps,
    firedEvents: s.firedEvents,
    missedSweepGapMinutes: s.missedSweepGapMinutes,
  };
}

/** Register the dispatcher. Safe to call before or after `startCrucixBridge`. */
export function setCrucixEventHandler(handler: CrucixEventHandler | null): void {
  store().handler = handler;
}

function setState(s: BridgeStore, state: CrucixBridgeState, error: string | null = null) {
  if (s.state !== state) s.since = Date.now();
  s.state = state;
  s.lastError = error;
}

/**
 * Process one sweep payload: normalize, edge-trigger, persist, then hand the
 * rising-edge events to the dispatcher.
 *
 * State is persisted BEFORE the handler runs. If Cortex dies in between, the
 * sweep counts as handled and its turns are lost — deliberate, because a
 * duplicated "close the position" turn is worse than a missed one and the next
 * sweep is minutes away.
 */
async function processSweep(
  s: BridgeStore,
  payload: unknown,
  missedSweepGapMinutes: number | null,
): Promise<void> {
  const delta = deltaFromSweepPayload(payload);
  // Upstream's first sweep has no previous run to diff against, so `delta` is
  // null. That is a normal state, not an error — record the sweep and move on.
  // Conversations subscribe to the Live News Ticker, not collector health or
  // macro/source-count deltas. Individual ticker items are point events and are
  // deduplicated by URL/hash in selectFiredEvents().
  const events = normalizeCrucixNewsFeed(payload);
  const sweepAt = (delta?.timestamp as string | undefined)
    ?? (payload as { meta?: { timestamp?: string } })?.meta?.timestamp
    ?? null;

  const result = selectFiredEvents(events, s.dispatchState, {
    sweepAt,
    // On upgrade/first start, the current ticker is context, not "new news".
    // Capture it once so only subsequent additions wake a conversation.
    seedPointEvents: !s.dispatchState.newsBaselineAt,
  });
  if (result.stale) return;

  s.sweeps += 1;
  s.dispatchState = result.state;
  try {
    saveCrucixDispatchState(result.state);
  } catch (error) {
    // If we cannot persist, we cannot promise at-most-once, so do not dispatch.
    s.lastError = `Could not persist Crucix dispatch state: ${(error as Error).message}`;
    return;
  }

  if (result.fired.length === 0) return;
  s.firedEvents += result.fired.length;

  const handler = s.handler;
  if (!handler) return;
  try {
    await handler(result.fired, {
      sweepAt,
      missedSweepGapMinutes,
      totalInSweep: events.length,
      marketSnapshot: extractCrucixMarketSnapshot(payload),
    });
  } catch (error) {
    s.lastError = `Crucix dispatch failed: ${(error as Error).message}`;
  }
}

/**
 * On (re)connect, ask Crucix whether it swept while we were away and, if so,
 * process the current sweep only.
 *
 * There is deliberately no backfill: upstream keeps no queue of past deltas, so
 * intermediate sweeps are simply gone. Acting on the newest picture and telling
 * the model how big the hole was beats replaying stale OSINT into a skill that
 * may move money.
 */
async function catchUp(s: BridgeStore): Promise<void> {
  const health = await crucixHealth();
  if (!health?.lastSweep) return;

  const seen = s.dispatchState.lastSweepAt;
  if (seen && Date.parse(health.lastSweep) <= Date.parse(seen)) {
    s.missedSweepGapMinutes = null;
    return;
  }

  let gap: number | null = null;
  if (seen) {
    const minutes = (Date.parse(health.lastSweep) - Date.parse(seen)) / 60_000;
    // One interval of drift is just the sweep we reconnected for.
    if (Number.isFinite(minutes) && minutes > (health.refreshIntervalMinutes || 15) * 1.5) {
      gap = Math.round(minutes);
    }
  }
  s.missedSweepGapMinutes = gap;

  try {
    const res = await fetch(crucixUrl('/api/data'), {
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/json' },
    });
    // 503 simply means the first sweep has not finished yet.
    if (!res.ok) return;
    await processSweep(s, await res.json(), gap);
  } catch {
    // A failed catch-up is not fatal; the next SSE update carries the delta.
  }
}

function armWatchdog(s: BridgeStore) {
  if (s.watchdog) clearTimeout(s.watchdog);
  s.watchdog = setTimeout(() => {
    // Force a reconnect: a socket that has gone silent behind a dead NAT mapping
    // never errors, it just stops delivering.
    s.lastError = 'No data from Crucix for 20 minutes; reconnecting.';
    try { s.controller?.abort(); } catch {}
  }, IDLE_TIMEOUT_MS);
  s.watchdog.unref?.();
}

function scheduleReconnect(s: BridgeStore) {
  if (!s.running) return;
  if (s.reconnectTimer) clearTimeout(s.reconnectTimer);
  const delay = backoffMs(s.attempts);
  s.reconnectTimer = setTimeout(() => { void connect(s); }, delay);
  s.reconnectTimer.unref?.();
}

async function connect(s: BridgeStore): Promise<void> {
  if (!s.running) return;

  if (!crucixInstalled()) {
    setState(s, 'disconnected', 'Crucix is not installed.');
    s.attempts += 1;
    scheduleReconnect(s);
    return;
  }

  s.attempts += 1;
  setState(s, 'connecting');

  const controller = new AbortController();
  s.controller = controller;

  try {
    const res = await fetch(crucixUrl('/events'), {
      signal: controller.signal,
      headers: { Accept: 'text/event-stream' },
    });
    if (!res.ok || !res.body) throw new Error(`Crucix /events responded ${res.status}`);

    setState(s, 'connected');
    s.attempts = 0;
    s.lastFrameAt = Date.now();
    armWatchdog(s);

    // Crucix pushes a full payload only every REFRESH_INTERVAL_MINUTES, so on a
    // fresh connection we ask directly whether we missed anything.
    await catchUp(s);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      s.lastFrameAt = Date.now();
      armWatchdog(s);

      for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
        const message = frameJson(frame);
        if (!message) continue;
        // Unknown types are ignored on purpose: upstream may add more, and an
        // unrecognized message must never take the bridge down.
        if (message.type === 'update') {
          await processSweep(s, message.data, s.missedSweepGapMinutes);
          s.missedSweepGapMinutes = null;
        }
        // 'connected', 'sweep_start' are liveness only; 'sweep_error' means the
        // sweep failed upstream, so there is no delta to act on.
        if (message.type === 'sweep_error') {
          s.lastError = `Crucix sweep failed: ${String(message.error || 'unknown error')}`;
        }
      }
    }
    throw new Error('Crucix closed the event stream.');
  } catch (error) {
    const message = controller.signal.aborted && !s.running
      ? null
      : (error as Error)?.message || 'Crucix connection failed';
    if (s.running) {
      setState(s, 'disconnected', message);
      scheduleReconnect(s);
    }
  } finally {
    if (s.controller === controller) s.controller = null;
  }
}

/** Idempotent. Starts Crucix if it is installed but not yet answering. */
export async function startCrucixBridge(): Promise<CrucixBridgeStatus> {
  const s = store();
  if (s.running) return getCrucixBridgeStatus();
  s.running = true;
  s.attempts = 0;
  s.dispatchState = loadCrucixDispatchState();

  // Don't block the caller on the first connection attempt.
  void (async () => {
    // Give Crucix a moment if it is starting; a failure here just means the
    // first connect attempt fails and backs off like any other.
    if (crucixInstalled()) await crucixResponds(2_000);
    void connect(s);
  })();

  return getCrucixBridgeStatus();
}

export function stopCrucixBridge(): CrucixBridgeStatus {
  const s = store();
  s.running = false;
  if (s.reconnectTimer) clearTimeout(s.reconnectTimer);
  if (s.watchdog) clearTimeout(s.watchdog);
  s.reconnectTimer = null;
  s.watchdog = null;
  try { s.controller?.abort(); } catch {}
  s.controller = null;
  setState(s, 'stopped');
  return getCrucixBridgeStatus();
}

/**
 * Feed a payload as though it arrived over SSE. Used by the verify script and by
 * the "test fire" action, so a synthetic event traverses the identical
 * normalization, edge-trigger, fence, and dispatch path as a real one.
 */
export async function injectCrucixSweep(payload: unknown): Promise<CrucixBridgeStatus> {
  await processSweep(store(), payload, null);
  return getCrucixBridgeStatus();
}

import fs from 'fs';
import { crucixSkillPaths } from './crucix-skill';
import { buildCrucixTurn } from './crucix-turn';
import {
  conversationKey,
  loadCrucixSubscriptions,
  matchesSubscription,
  pruneFiredWindow,
  recentFireCount,
  saveCrucixSubscriptions,
  type CrucixSubscription,
} from './crucix-subscriptions';
import { CRUCIX_SEVERITY_ORDER, type CrucixEvent } from './crucix-events';
import type { CrucixSweepContext } from './crucix-bridge';

// Turns fired events into conversation turns.
//
// Ordering rules that matter:
//  - One in-flight turn per CONVERSATION, not per subscription. Two
//    subscriptions bound to the same conversation must not interleave turns into
//    one CLI session.
//  - A rate cap per subscription, because a single sweep can fan out into dozens
//    of signals and each turn costs tokens.
//  - Overflow coalesces rather than drops: nothing is lost silently, and if
//    anything ever is dropped the count rides along in the next turn.

// Where to POST turns. Recorded from a real inbound request rather than guessed
// from PORT: with `next dev --autoPort` the server rarely sits on 3000, and
// guessing sent a full-permission turn into a DIFFERENT Cortex instance that
// happened to hold that port. There is no safe default here, so dispatch refuses
// to run until the base URL has been observed — the same technique the session
// route already uses for `approvalBaseUrl` (`new URL(req.url).origin`).
declare global {
  // eslint-disable-next-line no-var
  var __crucixAppBaseUrl: string | undefined;
}

/** Called by the bridge route with the origin of a request Cortex actually served. */
export function setCrucixAppBaseUrl(origin: string): void {
  global.__crucixAppBaseUrl = origin.replace(/\/$/, '');
}

function appBaseUrl(): string {
  const observed = global.__crucixAppBaseUrl || process.env.CORTEX_APP_URL;
  if (!observed) {
    throw new Error(
      'Crucix dispatch has no Cortex base URL yet. Start the bridge via /api/crucix/bridge so it can record this server\'s origin.',
    );
  }
  return observed.replace(/\/$/, '');
}

interface QueueItem {
  subscriptionId: string;
  events: CrucixEvent[];
  context: CrucixSweepContext;
  queuedAt: number;
}

interface DispatcherStore {
  /** conversationKey -> pending items. */
  queues: Map<string, QueueItem[]>;
  /** conversationKey -> true while a turn is in flight. */
  inFlight: Set<string>;
  /** conversationKey -> re-arm timer while a rate gate holds. */
  timers: Map<string, NodeJS.Timeout>;
  dispatched: number;
  failed: number;
  lastError: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __crucixDispatcher: DispatcherStore | undefined;
}

function store(): DispatcherStore {
  if (!global.__crucixDispatcher) {
    global.__crucixDispatcher = {
      queues: new Map(),
      inFlight: new Set(),
      timers: new Map(),
      dispatched: 0,
      failed: 0,
      lastError: null,
    };
  }
  return global.__crucixDispatcher;
}

export interface CrucixDispatcherStatus {
  queued: number;
  inFlight: number;
  dispatched: number;
  failed: number;
  lastError: string | null;
}

export function getCrucixDispatcherStatus(): CrucixDispatcherStatus {
  const s = store();
  let queued = 0;
  for (const items of s.queues.values()) queued += items.length;
  return {
    queued,
    inFlight: s.inFlight.size,
    dispatched: s.dispatched,
    failed: s.failed,
    lastError: s.lastError,
  };
}

// ---------------------------------------------------------------------------
// Subscription state
// ---------------------------------------------------------------------------

function patchSubscription(id: string, patch: (sub: CrucixSubscription) => void): void {
  const subs = loadCrucixSubscriptions();
  const target = subs.find((s) => s.id === id);
  if (!target) return;
  patch(target);
  target.updatedAt = new Date().toISOString();
  saveCrucixSubscriptions(subs);
}

/** Milliseconds until this subscription is allowed to fire again, 0 when ready. */
function rateDelayMs(sub: CrucixSubscription, now: number): number {
  const sinceLast = sub.state.lastFiredAt ? now - Date.parse(sub.state.lastFiredAt) : Infinity;
  const spacing = sub.rate.minSecondsBetweenTurns * 1000;
  const spacingWait = Number.isFinite(sinceLast) ? Math.max(0, spacing - sinceLast) : 0;

  if (recentFireCount(sub, now) < sub.rate.maxTurnsPerHour) return spacingWait;

  // Hourly cap reached: wait until the oldest fire in the window ages out.
  const window = pruneFiredWindow(sub.state.firedWindow, now).map((iso) => Date.parse(iso)).sort((a, b) => a - b);
  const oldest = window[0];
  const hourlyWait = Number.isFinite(oldest) ? Math.max(0, 3_600_000 - (now - oldest)) : 3_600_000;
  return Math.max(spacingWait, hourlyWait);
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Consume the NDJSON turn stream.
 *
 * Approvals are answered according to the subscription's own permission mode.
 * In 'full' the engine raises none at all (it runs with
 * --dangerously-skip-permissions), so this only matters for a subscription that
 * has been explicitly downgraded — where nobody is watching, so the safe answer
 * is deny.
 */
async function consumeNdjson(response: Response, approvalUrl: string): Promise<Record<string, unknown> | null> {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error((data as { error?: string })?.error || `Crucix turn failed (${response.status})`);
  }
  if (!response.body) throw new Error('Crucix turn returned no response stream');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamError: string | null = null;
  let result: Record<string, unknown> | null = null;

  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let event: Record<string, unknown>;
      try { event = JSON.parse(line); } catch { continue; }
      if (event?.type === 'approval' && typeof event.id === 'string') {
        await fetch(approvalUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: event.id, decision: 'deny' }),
        }).catch(() => {});
      }
      if (event?.type === 'done') result = event;
      if (event?.type === 'error' || event?.type === 'auth_required') {
        streamError = String(event.error || event.message || 'Crucix turn failed');
      }
      if (event?.type === 'stopped') streamError = 'Crucix turn was stopped';
    }
    if (done) break;
  }
  if (streamError) throw new Error(streamError);
  return result;
}

async function dispatchTurn(sub: CrucixSubscription, item: QueueItem): Promise<void> {
  const { skillPath, envPath } = crucixSkillPaths(sub.skill.dirName);
  const dropped = sub.state.droppedSinceLastTurn;
  const turn = buildCrucixTurn(item.events, sub, { skillPath, envPath }, {
    dropped,
    missedSweepGapMinutes: item.context.missedSweepGapMinutes,
    totalInSweep: item.context.totalInSweep,
    marketSnapshot: item.context.marketSnapshot,
  });

  const base = appBaseUrl();
  const body = {
    message: turn.message,
    provider: sub.target.provider,
    systemPrompt: turn.systemPrompt,
    browserMemory: turn.browserMemory,
    permissionMode: sub.permissionMode,
  };

  // First event for this subscription: create its own conversation, then record
  // the ids so every later event continues the same thread instead of spawning
  // a new one per sweep.
  const isFirst = !sub.target.slug || !sub.target.sessionId;
  const path = isFirst
    ? '/api/session/new'
    : `/api/session/${encodeURIComponent(sub.target.slug!)}/${encodeURIComponent(sub.target.sessionId!)}`;

  const url = new URL(path, base);
  if (!isFirst) url.searchParams.set('provider', sub.target.provider);

  if (isFirst) fs.mkdirSync(sub.target.cwd, { recursive: true });

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(isFirst ? { ...body, cwd: sub.target.cwd } : body),
  });

  const result = await consumeNdjson(response, new URL(`${path}/approval`, base).toString());

  if (isFirst) {
    const sessionId = typeof result?.sessionId === 'string' ? result.sessionId : null;
    const slug = typeof result?.slug === 'string' ? result.slug : null;
    if (!sessionId || !slug) {
      throw new Error('Cortex did not report the new conversation id, so later events would start a second thread.');
    }
    patchSubscription(sub.id, (target) => {
      target.target.slug = slug;
      target.target.sessionId = sessionId;
    });
  }
}

function drain(key: string): void {
  const s = store();
  if (s.inFlight.has(key)) return;

  const queue = s.queues.get(key);
  if (!queue || queue.length === 0) {
    s.queues.delete(key);
    return;
  }

  const subs = loadCrucixSubscriptions();
  const now = Date.now();

  // Group everything pending for the same subscription so a rate gate coalesces
  // rather than firing a burst the moment it lifts.
  const head = queue[0];
  const sub = subs.find((x) => x.id === head.subscriptionId);
  if (!sub || !sub.enabled) {
    s.queues.set(key, queue.filter((i) => i.subscriptionId !== head.subscriptionId));
    return drain(key);
  }

  const delay = rateDelayMs(sub, now);
  if (delay > 0) {
    if (!s.timers.has(key)) {
      const timer = setTimeout(() => {
        s.timers.delete(key);
        drain(key);
      }, Math.min(delay, 15 * 60_000));
      timer.unref?.();
      s.timers.set(key, timer);
    }
    return;
  }

  const mine = queue.filter((i) => i.subscriptionId === sub.id);
  const rest = queue.filter((i) => i.subscriptionId !== sub.id);
  const events = mine.flatMap((i) => i.events);
  const context = mine[mine.length - 1].context;
  s.queues.set(key, rest);

  s.inFlight.add(key);
  void (async () => {
    const firedAt = new Date().toISOString();
    try {
      await dispatchTurn(sub, { subscriptionId: sub.id, events, context, queuedAt: now });
      s.dispatched += 1;
      patchSubscription(sub.id, (target) => {
        target.state.lastFiredAt = firedAt;
        target.state.lastEventId = events[events.length - 1]?.id ?? null;
        target.state.firedWindow = [...pruneFiredWindow(target.state.firedWindow, now), firedAt];
        target.state.droppedSinceLastTurn = 0;
        target.state.lastError = null;
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Crucix turn failed';
      s.failed += 1;
      s.lastError = message;
      patchSubscription(sub.id, (target) => {
        target.state.lastFiredAt = firedAt;
        target.state.firedWindow = [...pruneFiredWindow(target.state.firedWindow, now), firedAt];
        target.state.lastError = message;
      });
    } finally {
      s.inFlight.delete(key);
      drain(key);
    }
  })();
}

/**
 * Bridge handler: route a sweep's rising-edge events to every matching
 * subscription. Called by lib/crucix-bridge.ts after edge-triggering, so
 * everything arriving here is already known to be new.
 */
export function dispatchCrucixEvents(events: CrucixEvent[], context: CrucixSweepContext): void {
  const s = store();
  const subs = loadCrucixSubscriptions().filter((sub) => sub.enabled && sub.skill.dirName);
  if (subs.length === 0) return;

  for (const sub of subs) {
    const matched = events.filter((event) => matchesSubscription(event, sub));
    if (matched.length === 0) continue;

    // Most severe first, so a coalesced turn leads with what matters and a
    // drop_oldest overflow sheds the least important signals.
    matched.sort((a, b) => CRUCIX_SEVERITY_ORDER[b.severity] - CRUCIX_SEVERITY_ORDER[a.severity]);

    const key = conversationKey(sub.id, sub.target);
    const queue = s.queues.get(key) || [];
    queue.push({ subscriptionId: sub.id, events: matched, context, queuedAt: Date.now() });

    const pending = queue
      .filter((i) => i.subscriptionId === sub.id)
      .reduce((n, i) => n + i.events.length, 0);

    if (pending > sub.rate.maxQueueDepth) {
      if (sub.rate.overflow === 'drop_oldest') {
        const excess = pending - sub.rate.maxQueueDepth;
        let toDrop = excess;
        for (const item of queue.filter((i) => i.subscriptionId === sub.id)) {
          if (toDrop <= 0) break;
          const drop = Math.min(toDrop, item.events.length);
          item.events.splice(0, drop);
          toDrop -= drop;
        }
        // Never drop silently — the count rides along in the next turn so the
        // model knows its picture was truncated.
        patchSubscription(sub.id, (target) => {
          target.state.droppedSinceLastTurn += excess;
        });
      }
      // 'coalesce' needs no action: drain() already merges everything pending
      // for a subscription into a single turn.
    }

    s.queues.set(key, queue);
    drain(key);
  }
}

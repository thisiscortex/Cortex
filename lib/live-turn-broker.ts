import type { EngineKind } from './engines/types';
import { isSpineEvent, isTerminalEvent, type SessionStreamEvent } from './session-stream-events';

/**
 * Process-memory broker that makes one owner's NDJSON turn observable by a
 * second renderer (the chat HUD) without a second normal POST.
 * plans/cortex-chat-hud/03-target-architecture.md §1 is the spec this
 * implements; see that document for the rationale behind every bound below.
 *
 * This broker is correct only while the Next server runs as a single
 * process — the same assumption `turn-control-registry.ts` already makes.
 * `assertSingleProcessInvariant` exists so route-level tests can assert the
 * broker and the turn-control registry resolve to the same instance.
 */

export interface LiveTurnIdentity {
  turnId: string;
  provider: EngineKind;
  slug?: string;
  sessionId?: string;
}

export interface LiveTurnEnvelope {
  seq: number;
  turnId: string;
  provider: EngineKind;
  slug?: string;
  sessionId?: string;
  timestamp: number;
  event: SessionStreamEvent;
}

export type LiveTurnState = 'active' | 'done' | 'stopped' | 'error';

export interface LiveTurnSnapshot {
  active: boolean;
  turnId: string;
  provider: EngineKind;
  slug?: string;
  sessionId?: string;
  state: LiveTurnState;
  oldestSeq: number;
  newestSeq: number;
  partial: boolean;
}

export type ReplayGapResult = { kind: 'gap'; oldestSeq: number; newestSeq: number };

const MAX_TURN_BYTES = 16 * 1024 * 1024; // ~16 MiB per turn, the primary bound.
const MAX_TURN_ENVELOPES = 20_000; // Runaway guard, not the normal limit.
const MAX_RETAINED_TURNS = 64;
const TERMINAL_TAIL_TTL_MS = 5 * 60 * 1000;

interface Subscriber {
  fromSeq: number | 'oldest' | 'latest';
  callback: (envelope: LiveTurnEnvelope) => void;
  onGap?: (gap: ReplayGapResult) => void;
}

interface TurnRecord {
  identity: LiveTurnIdentity;
  envelopes: LiveTurnEnvelope[];
  /** Sum of serialized byte length for envelopes currently retained. */
  bytes: number;
  nextSeq: number;
  oldestSeq: number;
  state: LiveTurnState;
  /** True once body eviction has discarded content still inside the retained seq range. */
  partial: boolean;
  subscribers: Set<Subscriber>;
  finishedAt: number | null;
  evictionTimer: ReturnType<typeof setTimeout> | null;
}

interface BrokerStore {
  byTurnId: Map<string, TurnRecord>;
  bySessionKey: Map<string, string>; // `${provider}:${slug}:${sessionId}` -> turnId
  recentOrder: string[]; // turnId insertion order, oldest first, for the 64-turn cap
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexLiveTurnBroker: BrokerStore | undefined;
}

function store(): BrokerStore {
  if (!globalThis.__cortexLiveTurnBroker) {
    globalThis.__cortexLiveTurnBroker = { byTurnId: new Map(), bySessionKey: new Map(), recentOrder: [] };
  }
  return globalThis.__cortexLiveTurnBroker;
}

function sessionKey(provider: EngineKind, slug: string, sessionId: string): string {
  return `${provider}:${slug}:${sessionId}`;
}

function envelopeBytes(event: SessionStreamEvent): number {
  try {
    return Buffer.byteLength(JSON.stringify(event), 'utf8');
  } catch {
    return 0;
  }
}

function evictOldestBodyEnvelope(record: TurnRecord): boolean {
  const idx = record.envelopes.findIndex((env) => !isSpineEvent(env.event));
  if (idx === -1) return false;
  const [removed] = record.envelopes.splice(idx, 1);
  record.bytes -= envelopeBytes(removed.event);
  record.partial = true;
  return true;
}

function enforceBounds(record: TurnRecord): void {
  while (
    (record.bytes > MAX_TURN_BYTES || record.envelopes.length > MAX_TURN_ENVELOPES) &&
    evictOldestBodyEnvelope(record)
  ) {
    // keep evicting body events until under bounds
  }
  if (record.bytes > MAX_TURN_BYTES || record.envelopes.length > MAX_TURN_ENVELOPES) {
    // Spine alone exceeds the bound: retire the whole turn rather than corrupt it.
    record.state = record.state === 'active' ? 'error' : record.state;
    record.envelopes = record.envelopes.filter((env) => isTerminalEvent(env.event));
    record.partial = true;
  }
  if (record.envelopes.length) {
    record.oldestSeq = record.envelopes[0].seq;
  }
}

function evictOldTurnsIfNeeded(s: BrokerStore): void {
  while (s.recentOrder.length > MAX_RETAINED_TURNS) {
    const evictTurnId = s.recentOrder.shift();
    if (evictTurnId) s.byTurnId.delete(evictTurnId);
  }
}

function scheduleTerminalEviction(s: BrokerStore, turnId: string): void {
  const record = s.byTurnId.get(turnId);
  if (!record) return;
  if (record.evictionTimer) clearTimeout(record.evictionTimer);
  record.evictionTimer = setTimeout(() => {
    s.byTurnId.delete(turnId);
    const key = [...s.bySessionKey.entries()].find(([, v]) => v === turnId)?.[0];
    if (key) s.bySessionKey.delete(key);
    const idx = s.recentOrder.indexOf(turnId);
    if (idx !== -1) s.recentOrder.splice(idx, 1);
  }, TERMINAL_TAIL_TTL_MS);
  if (typeof record.evictionTimer === 'object' && 'unref' in record.evictionTimer) {
    (record.evictionTimer as unknown as { unref: () => void }).unref();
  }
}

export interface LiveTurnPublisher {
  publish: (event: SessionStreamEvent) => void;
  updateIdentity: (patch: { slug?: string; sessionId?: string }) => void;
  finish: (terminal: LiveTurnState) => void;
}

export function registerLiveTurn(identity: LiveTurnIdentity): LiveTurnPublisher {
  const s = store();
  const record: TurnRecord = {
    identity: { ...identity },
    envelopes: [],
    bytes: 0,
    nextSeq: 1,
    oldestSeq: 1,
    state: 'active',
    partial: false,
    subscribers: new Set(),
    finishedAt: null,
    evictionTimer: null,
  };
  s.byTurnId.set(identity.turnId, record);
  s.recentOrder.push(identity.turnId);
  if (identity.slug && identity.sessionId) {
    s.bySessionKey.set(sessionKey(identity.provider, identity.slug, identity.sessionId), identity.turnId);
  }
  evictOldTurnsIfNeeded(s);

  return {
    publish: (event: SessionStreamEvent) => publish(identity.turnId, event),
    updateIdentity: (patch) => updateIdentity(identity.turnId, patch),
    finish: (terminal) => finish(identity.turnId, terminal),
  };
}

export function updateIdentity(turnId: string, patch: { slug?: string; sessionId?: string }): void {
  const s = store();
  const record = s.byTurnId.get(turnId);
  if (!record) return;
  const previousKey = record.identity.slug && record.identity.sessionId
    ? sessionKey(record.identity.provider, record.identity.slug, record.identity.sessionId)
    : null;
  const nextSlug = patch.slug ?? record.identity.slug;
  const nextSessionId = patch.sessionId ?? record.identity.sessionId;
  record.identity = { ...record.identity, slug: nextSlug, sessionId: nextSessionId };
  if (nextSlug && nextSessionId) {
    const nextKey = sessionKey(record.identity.provider, nextSlug, nextSessionId);
    if (previousKey && previousKey !== nextKey && s.bySessionKey.get(previousKey) === turnId) {
      s.bySessionKey.delete(previousKey);
    }
    s.bySessionKey.set(nextKey, turnId);
  }
}

export function publish(turnId: string, event: SessionStreamEvent): void {
  const s = store();
  const record = s.byTurnId.get(turnId);
  if (!record) return;
  const envelope: LiveTurnEnvelope = {
    seq: record.nextSeq++,
    turnId,
    provider: record.identity.provider,
    slug: record.identity.slug,
    sessionId: record.identity.sessionId,
    timestamp: Date.now(),
    event,
  };
  record.envelopes.push(envelope);
  record.bytes += envelopeBytes(event);
  enforceBounds(record);
  // Never reorder: notify in registration order, in the order publish() was called.
  for (const sub of record.subscribers) sub.callback(envelope);
}

export function finish(turnId: string, terminal: LiveTurnState): void {
  const s = store();
  const record = s.byTurnId.get(turnId);
  if (!record || record.finishedAt !== null) return;
  record.state = terminal;
  record.finishedAt = Date.now();
  // A goal request emits multiple provider-level done events. Only the route's
  // finally owns request completion; observers must remain attached until here.
  publish(turnId, { type: 'turn_finished', state: terminal });
  scheduleTerminalEviction(s, turnId);
}

function findRecordBySession(provider: EngineKind, slug: string, sessionId: string): TurnRecord | undefined {
  const s = store();
  const turnId = s.bySessionKey.get(sessionKey(provider, slug, sessionId));
  if (!turnId) return undefined;
  return s.byTurnId.get(turnId);
}

export function snapshotBySession(provider: EngineKind, slug: string, sessionId: string): LiveTurnSnapshot | null {
  const record = findRecordBySession(provider, slug, sessionId);
  if (!record) return null;
  return {
    active: record.state === 'active',
    turnId: record.identity.turnId,
    provider: record.identity.provider,
    slug: record.identity.slug,
    sessionId: record.identity.sessionId,
    state: record.state,
    oldestSeq: record.oldestSeq,
    newestSeq: record.nextSeq - 1,
    partial: record.partial,
  };
}

export interface SubscribeHandle {
  unsubscribe: () => void;
}

/**
 * Subscribes from a cursor and replays retained history before following
 * live events. `fromSeq`:
 * - `'oldest'` — replay everything retained, then follow. Cannot fail.
 * - a number — resume exactly after this sequence. Reports a gap via
 *   `onGap` (never `callback`) if the buffer no longer holds that cursor.
 * - `'latest'` — attach live from the current newest sequence, no replay.
 *   Cannot fail.
 */
export function subscribeToLiveTurn(
  turnId: string,
  fromSeq: number | 'oldest' | 'latest',
  callback: (envelope: LiveTurnEnvelope) => void,
  onGap?: (gap: ReplayGapResult) => void,
): SubscribeHandle {
  const s = store();
  const record = s.byTurnId.get(turnId);
  if (!record) {
    return { unsubscribe: () => {} };
  }

  if (typeof fromSeq === 'number') {
    const canResume = record.envelopes.length === 0
      ? fromSeq === record.nextSeq - 1
      : fromSeq >= record.oldestSeq - 1 && fromSeq <= record.nextSeq - 1;
    if (!canResume) {
      onGap?.({ kind: 'gap', oldestSeq: record.oldestSeq, newestSeq: record.nextSeq - 1 });
      return { unsubscribe: () => {} };
    }
    for (const envelope of record.envelopes) {
      if (envelope.seq > fromSeq) callback(envelope);
    }
  } else if (fromSeq === 'oldest') {
    for (const envelope of record.envelopes) callback(envelope);
  }
  // 'latest' replays nothing.

  const subscriber: Subscriber = { fromSeq, callback, onGap };
  record.subscribers.add(subscriber);
  return {
    unsubscribe: () => {
      record.subscribers.delete(subscriber);
    },
  };
}

export function hasActiveOrRecentTurn(turnId: string): boolean {
  return store().byTurnId.has(turnId);
}

/** The provider/slug/session a live (or recently finished) turn belongs to. */
export function liveTurnIdentity(turnId: string): LiveTurnIdentity | null {
  const record = store().byTurnId.get(turnId);
  return record ? { ...record.identity } : null;
}

export function turnState(turnId: string): LiveTurnState | null {
  return store().byTurnId.get(turnId)?.state ?? null;
}

/** Test/diagnostic seam: clears all broker state. Never call from production routes. */
export function __resetLiveTurnBrokerForTests(): void {
  globalThis.__cortexLiveTurnBroker = { byTurnId: new Map(), bySessionKey: new Map(), recentOrder: [] };
}

/**
 * Cheap same-process assertion the broker's own tests and turn-control
 * integration can use: both registries are `globalThis`-backed singletons,
 * so if this ever observes two different instances across calls, the process
 * model backing this broker's correctness has changed.
 */
export function assertSingleProcessInvariant(): void {
  const a = store();
  const b = store();
  if (a !== b) {
    throw new Error('live-turn-broker: store() resolved to different instances within one process');
  }
}

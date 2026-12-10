import type { EngineKind } from '@/lib/engines/types';
import type { SessionSideChatEvent } from './types';

/**
 * Lets an agent (the Cortex MCP, and so Jarvis voice) drive the side chat panel.
 * Each Cortex window reports the session it shows; the agent's side chat actions
 * are queued per window, and the window polls its queue so the panel shows what
 * the agent asked and what the fork answered. Polling (not a held-open stream)
 * keeps the window under the browser's six-connections-per-host limit, which its
 * session streams already approach. Panel-driven turns never pass through here:
 * the panel already streams those itself. In memory only, like the side chats.
 */

export interface SideChatActiveTarget {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId: string;
  readonly model?: string;
  readonly effort?: string;
}

export type SideChatFeedEvent =
  /**
   * Show the panel for this session; `prefill` puts text in its composer. A
   * running fork's `sideChatId` is adopted so the panel does not start (and so
   * replace) another one.
   */
  | { readonly kind: 'open'; readonly provider: EngineKind; readonly sessionId: string; readonly sideChatId?: string; readonly prefill?: string }
  /** The agent started a fork; the panel adopts it instead of starting another. */
  | { readonly kind: 'started'; readonly provider: EngineKind; readonly sessionId: string; readonly sideChatId: string }
  /** The agent sent a message; `turnId` tags the reply's events below. */
  | { readonly kind: 'user'; readonly provider: EngineKind; readonly sessionId: string; readonly turnId: string; readonly text: string }
  | { readonly kind: 'event'; readonly provider: EngineKind; readonly sessionId: string; readonly turnId: string; readonly event: SessionSideChatEvent }
  /** The agent ended the side chat; the panel forgets it and closes. */
  | { readonly kind: 'stopped'; readonly provider: EngineKind; readonly sessionId: string };

interface FeedClient {
  target: SideChatActiveTarget | null;
  /** Rank of the last report made while focused (or the first report). */
  activeAt: number;
  /** Wall clock of the last poll or report; silent windows are dropped. */
  seenAt: number;
  queue: Array<{ seq: number; event: SideChatFeedEvent }>;
}

interface FeedState {
  /** Per Cortex window, so a window without a session never erases another's. */
  clients: Map<string, FeedClient>;
  /** In-process subscribers (verifiers). */
  listeners: Set<(event: SideChatFeedEvent) => void>;
  seq: number;
  rank: number;
}

declare global {
  // Route bundles duplicate module state; the feed must be process-wide.
  // eslint-disable-next-line no-var
  var __cortexSessionSideChatFeedV2: FeedState | undefined;
}

const FEED: FeedState = globalThis.__cortexSessionSideChatFeedV2 ??= { clients: new Map(), listeners: new Set(), seq: 0, rank: 0 };
const DEFAULT_CLIENT = 'default';
const MAX_CLIENTS = 32;
const MAX_QUEUE = 200;
/**
 * A window polls every few seconds even when hidden, but a busy host can stall
 * its polls for minutes, so only a long silence drops it (a closed window).
 */
export const SIDE_CHAT_FEED_CLIENT_TTL_MS = 10 * 60_000;
/** A window that polled this recently is open and will act on `open`. */
const SHOWN_WITHIN_MS = 60_000;

function client(clientId: string, now = Date.now()): FeedClient {
  let entry = FEED.clients.get(clientId);
  if (!entry) {
    entry = { target: null, activeAt: ++FEED.rank, seenAt: now, queue: [] };
    FEED.clients.set(clientId, entry);
    if (FEED.clients.size > MAX_CLIENTS) {
      const oldest = [...FEED.clients.entries()].sort((a, b) => a[1].seenAt - b[1].seenAt)[0];
      FEED.clients.delete(oldest[0]);
    }
  }
  entry.seenAt = now;
  return entry;
}

function pruneSilentClients(now = Date.now()): void {
  for (const [id, entry] of FEED.clients) {
    if (id !== DEFAULT_CLIENT && now - entry.seenAt > SIDE_CHAT_FEED_CLIENT_TTL_MS) FEED.clients.delete(id);
  }
}

/**
 * A window reports the session it shows. `focused` marks it as the window the
 * user is in, which makes its session the agents' default.
 */
export function setSideChatClientTarget(clientId: string, target: SideChatActiveTarget | null, focused: boolean): void {
  const known = FEED.clients.has(clientId);
  const entry = client(clientId);
  entry.target = target;
  if (focused && known) entry.activeAt = ++FEED.rank;
}

export function removeSideChatClient(clientId: string): void {
  FEED.clients.delete(clientId);
}

/** Single-window shorthand (tests, callers without a window id). */
export function setSideChatActiveTarget(target: SideChatActiveTarget | null): void {
  if (target) setSideChatClientTarget(DEFAULT_CLIENT, target, true);
  else FEED.clients.clear();
}

/** The session of the most recently focused live window that shows one. */
export function sideChatActiveTarget(): SideChatActiveTarget | null {
  pruneSilentClients();
  let best: FeedClient | null = null;
  for (const entry of FEED.clients.values()) {
    if (entry.target && (!best || entry.activeAt > best.activeAt)) best = entry;
  }
  return best?.target ?? null;
}

/** Whether a live Cortex window shows this session, and so will open its panel. */
export function sideChatShownInWindow(provider: EngineKind, sessionId: string): boolean {
  const now = Date.now();
  for (const [id, entry] of FEED.clients) {
    if (id !== DEFAULT_CLIENT && now - entry.seenAt <= SHOWN_WITHIN_MS
      && entry.target?.provider === provider && entry.target.sessionId === sessionId) return true;
  }
  return false;
}

export function publishSideChatFeed(event: SideChatFeedEvent): void {
  const seq = ++FEED.seq;
  for (const entry of FEED.clients.values()) {
    entry.queue.push({ seq, event });
    if (entry.queue.length > MAX_QUEUE) entry.queue.splice(0, entry.queue.length - MAX_QUEUE);
  }
  for (const listener of [...FEED.listeners]) {
    try { listener(event); } catch { /* one broken subscriber must not stop the others */ }
  }
}

/**
 * One poll: the window's events after `after` (none on the first poll, so a
 * reload never replays old actions). `known: false` asks the window to report
 * its session again (the server restarted or dropped it).
 */
export function pollSideChatFeed(clientId: string, after: number | null): { seq: number; known: boolean; events: SideChatFeedEvent[] } {
  pruneSilentClients();
  const known = FEED.clients.has(clientId);
  const entry = client(clientId);
  const events = after === null ? [] : entry.queue.filter((item) => item.seq > after).map((item) => item.event);
  entry.queue = [];
  return { seq: FEED.seq, known, events };
}

export function subscribeSideChatFeed(listener: (event: SideChatFeedEvent) => void): () => void {
  FEED.listeners.add(listener);
  return () => { FEED.listeners.delete(listener); };
}

import { publishSessionNotification } from '../session-completion-feed';
import { fetchDotMessages, fetchDots, isDotsAuthError, markDotRoomRead, postDotMessage, type RawDot } from './api';
import { readChatGptAppStatus } from './chatgpt-app';
import { dotMessagePreview } from './preview';
import type { DotMessage, DotsAvailability, DotsSnapshot } from './types';

/**
 * One process-wide poller for the account's dots. It keeps the newest window
 * of each room in memory, serves the renderer from that cache, and publishes a
 * `dot_message` notification for every new message the dot writes while the
 * user is not looking at that dot.
 *
 * Cadence follows attention: fast while a dot panel is open, medium while a
 * reply is expected, slow otherwise, and very slow when there is no dot or no
 * login. While a dot's panel is in view, the room's read mark also moves
 * forward on chatgpt.com, so the phone stops listing those replies as new.
 * It lives on globalThis because Next duplicates module state per route
 * bundle (AGENTS.md, "Non-obvious traps").
 */

const VIEWING_INTERVAL_MS = 2_500;
const AWAITING_INTERVAL_MS = 4_000;
const IDLE_INTERVAL_MS = 15_000;
const ABSENT_INTERVAL_MS = 120_000;
const MAX_ERROR_BACKOFF_MS = 60_000;
/** The dot list also carries the room's read mark, so a read on the phone shows up within this. */
const DOT_LIST_TTL_MS = 60_000;
/** A browser task still "running" after this long is treated as abandoned. */
const ACTIVITY_STALE_MS = 30 * 60_000;
const VIEWER_TTL_MS = 6_000;
const AWAITING_TTL_MS = 5 * 60_000;
const KEPT_MESSAGES = 60;
const MAX_SEEN_IDS = 2_000;
/** A renderer arriving with no dot known re-checks at most this often. */
const RECHECK_ABSENT_MS = 20_000;
const STATE_KEY = Symbol.for('cortex.dotsWatcher');
/** Bumped when the loop's code changes, so a hot reload replaces the old loop. */
const LOOP_VERSION = 3;

interface WatcherState {
  loopVersion: number;
  availability: DotsAvailability;
  dots: RawDot[];
  dotsFetchedAt: number;
  messages: Map<string, DotMessage[]>;
  /** Dots whose room has been read once; only later messages notify. */
  baselined: Set<string>;
  seenIds: Set<string>;
  awaiting: Map<string, number>;
  viewerUntil: Map<string, number>;
  /** Newest read mark per dot, from chatgpt.com or sent by Cortex. */
  readAt: Map<string, string>;
  refreshedAt: number | null;
  error: string | null;
  consecutiveErrors: number;
  timer: ReturnType<typeof setTimeout> | null;
  nextTickAt: number;
  inFlight: Promise<void> | null;
}

function state(): WatcherState {
  const root = globalThis as typeof globalThis & { [STATE_KEY]?: WatcherState };
  root[STATE_KEY] ||= {
    loopVersion: LOOP_VERSION,
    availability: 'unknown',
    dots: [],
    dotsFetchedAt: 0,
    messages: new Map(),
    baselined: new Set(),
    seenIds: new Set(),
    awaiting: new Map(),
    viewerUntil: new Map(),
    readAt: new Map(),
    refreshedAt: null,
    error: null,
    consecutiveErrors: 0,
    timer: null,
    nextTickAt: 0,
    inFlight: null,
  };
  // A state object from before a hot reload may predate newer fields.
  root[STATE_KEY]!.readAt ||= new Map();
  return root[STATE_KEY]!;
}

function isViewing(s: WatcherState, dotId: string, now = Date.now()): boolean {
  return (s.viewerUntil.get(dotId) ?? 0) > now;
}

function nextInterval(s: WatcherState): number {
  const now = Date.now();
  if (s.consecutiveErrors > 0 && s.availability !== 'signed_out') {
    return Math.min(MAX_ERROR_BACKOFF_MS, IDLE_INTERVAL_MS * 2 ** Math.min(s.consecutiveErrors - 1, 3));
  }
  if (s.availability === 'signed_out' || s.availability === 'none') return ABSENT_INTERVAL_MS;
  if ([...s.viewerUntil.values()].some((until) => until > now)) return VIEWING_INTERVAL_MS;
  if (s.awaiting.size > 0) return AWAITING_INTERVAL_MS;
  if ([...s.messages.values()].some((messages) => runningActivity(messages, now))) return AWAITING_INTERVAL_MS;
  return IDLE_INTERVAL_MS;
}

function schedule(s: WatcherState, delayMs = nextInterval(s)): void {
  const at = Date.now() + delayMs;
  // Only ever pull the next tick earlier; a later request keeps the sooner one.
  if (s.timer && s.nextTickAt <= at) return;
  if (s.timer) clearTimeout(s.timer);
  s.nextTickAt = at;
  s.timer = setTimeout(() => {
    s.timer = null;
    void tick();
  }, Math.max(0, delayMs));
  (s.timer as { unref?: () => void }).unref?.();
}

function remember(s: WatcherState, id: string): void {
  s.seenIds.add(id);
  if (s.seenIds.size > MAX_SEEN_IDS) s.seenIds.delete(s.seenIds.values().next().value!);
}

function mergeMessages(current: DotMessage[], incoming: DotMessage[]): DotMessage[] {
  const byKey = new Map<string, DotMessage>();
  // A locally sent message is replaced by the server copy with the same send id.
  const serverRequestIds = new Set(incoming.map((m) => m.requestId).filter(Boolean));
  for (const message of current) {
    if (message.id.startsWith('local:') && message.requestId && serverRequestIds.has(message.requestId)) continue;
    byKey.set(message.id, message);
  }
  for (const message of incoming) byKey.set(message.id, message);
  return [...byKey.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-KEPT_MESSAGES);
}

function notifyNewDotMessages(s: WatcherState, dot: RawDot, incoming: DotMessage[]): void {
  const dotId = dot.summary.id;
  const firstRead = !s.baselined.has(dotId);
  for (const message of incoming) {
    if (s.seenIds.has(message.id)) continue;
    // A browser task in progress notifies once, when it ends, not when it starts.
    if (!firstRead && message.activity?.status === 'running') continue;
    remember(s, message.id);
    if (firstRead || !message.fromDot) continue;
    // The dot answered: whatever was pending for it is no longer pending. Its
    // browser work is progress, not the answer.
    if (!message.activity) s.awaiting.delete(dotId);
    if (isViewing(s, dotId)) continue;
    publishSessionNotification({
      kind: 'dot_message',
      activation: { type: 'dot', dotId },
      label: dot.summary.name,
      body: dotMessagePreview(message),
      dedupKey: `dot:${message.id}`.slice(0, 512),
    });
  }
  s.baselined.add(dotId);
}

function runningActivity(messages: DotMessage[], now = Date.now()): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message.fromDot || !message.activity) continue;
    if (message.activity.status !== 'running') return null;
    return now - Date.parse(message.createdAt) < ACTIVITY_STALE_MS ? message.activity.title : null;
  }
  return null;
}

function noteReadAt(s: WatcherState, dotId: string, at: string | null): void {
  if (at && at > (s.readAt.get(dotId) ?? '')) s.readAt.set(dotId, at);
}

/**
 * The panel is open on this dot: move the account's read mark to the newest
 * message, once per new message. A refused write only costs the phone badge.
 */
async function syncReadMark(s: WatcherState, dot: RawDot): Promise<void> {
  const dotId = dot.summary.id;
  if (!isViewing(s, dotId)) return;
  const newest = (s.messages.get(dotId) ?? []).filter((m) => !m.id.startsWith('local:')).at(-1);
  if (!newest || newest.createdAt <= (s.readAt.get(dotId) ?? '')) return;
  noteReadAt(s, dotId, newest.createdAt);
  try {
    await markDotRoomRead(dot.summary.roomId, newest.createdAt);
  } catch {
    // Read sync is best effort; the next new message tries again.
  }
}

async function refresh(s: WatcherState): Promise<void> {
  const now = Date.now();
  if (s.availability !== 'ready' || now - s.dotsFetchedAt > DOT_LIST_TTL_MS) {
    const dots = await fetchDots();
    s.dots = dots;
    s.dotsFetchedAt = now;
    s.availability = dots.length ? 'ready' : 'none';
    for (const dot of dots) noteReadAt(s, dot.summary.id, dot.lastReadAt);
    const ids = new Set(dots.map((dot) => dot.summary.id));
    for (const id of [...s.messages.keys()]) if (!ids.has(id)) s.messages.delete(id);
  }
  for (const [dotId, since] of s.awaiting) if (now - since > AWAITING_TTL_MS) s.awaiting.delete(dotId);
  for (const [dotId, until] of s.viewerUntil) if (until <= now) s.viewerUntil.delete(dotId);
  for (const dot of s.dots) {
    const incoming = await fetchDotMessages(dot.summary.roomId, dot.ownerAccountUserId);
    notifyNewDotMessages(s, dot, incoming);
    s.messages.set(dot.summary.id, mergeMessages(s.messages.get(dot.summary.id) ?? [], incoming));
    await syncReadMark(s, dot);
  }
  s.refreshedAt = Date.now();
}

async function tick(): Promise<void> {
  const s = state();
  if (s.inFlight) return s.inFlight;
  s.inFlight = (async () => {
    try {
      await refresh(s);
      s.error = null;
      s.consecutiveErrors = 0;
    } catch (error) {
      if (isDotsAuthError(error)) {
        s.availability = 'signed_out';
        s.error = null;
        s.consecutiveErrors = 0;
      } else {
        s.consecutiveErrors += 1;
        s.error = 'ChatGPT is not responding. Cortex will keep trying.';
      }
    } finally {
      s.inFlight = null;
      schedule(s);
    }
  })();
  return s.inFlight;
}

/** Runs one refresh now and waits for it (used by verifiers and explicit refresh). */
export function refreshDotsNow(): Promise<void> {
  return tick();
}

/** Starts the loop once per process; safe to call on every request. */
export function ensureDotsWatcher(): void {
  const s = state();
  if (s.loopVersion !== LOOP_VERSION) {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    s.loopVersion = LOOP_VERSION;
  }
  if (!s.timer && !s.inFlight) schedule(s, 0);
}

/** A renderer heartbeat: the user has this dot's panel open and visible. */
export function markDotViewing(dotId: string | null): void {
  const s = state();
  if (dotId && s.dots.some((dot) => dot.summary.id === dotId)) {
    s.viewerUntil.set(dotId, Date.now() + VIEWER_TTL_MS);
    schedule(s, VIEWING_INTERVAL_MS);
  }
}

export async function readDotsSnapshot(options: { waitForFirst?: boolean } = {}): Promise<DotsSnapshot> {
  ensureDotsWatcher();
  const s = state();
  // A renderer that just mounted should not wait out the slow "no dot" cadence:
  // the user may have signed in to Codex or created a dot a moment ago.
  const stale = s.availability !== 'ready' && Date.now() - (s.refreshedAt ?? s.dotsFetchedAt) > RECHECK_ABSENT_MS;
  if (options.waitForFirst && (s.availability === 'unknown' || stale)) {
    await Promise.race([tick(), new Promise((resolve) => setTimeout(resolve, 10_000))]);
  }
  const chatgptApp = s.availability === 'ready' ? await readChatGptAppStatus().catch(() => null) : null;
  return {
    availability: s.availability,
    refreshedAt: s.refreshedAt,
    error: s.error,
    chatgptApp,
    threads: s.dots.map((dot) => {
      const messages = s.messages.get(dot.summary.id) ?? [];
      return {
        dot: { ...dot.summary },
        messages: messages.map((message) => ({ ...message })),
        awaitingReply: s.awaiting.has(dot.summary.id),
        runningActivity: runningActivity(messages),
        lastReadAt: s.readAt.get(dot.summary.id) ?? null,
      };
    }),
  };
}

export async function sendDotMessage(dotId: string, text: string, requestId: string): Promise<DotMessage> {
  const s = state();
  if (!s.dots.length) await tick();
  const dot = s.dots.find((candidate) => candidate.summary.id === dotId);
  if (!dot) throw new Error('This dot is not available on the signed-in ChatGPT account.');
  const message = await postDotMessage(dot.summary.roomId, dot.ownerAccountUserId, text, requestId);
  remember(s, message.id);
  s.messages.set(dotId, mergeMessages(s.messages.get(dotId) ?? [], [message]));
  s.awaiting.set(dotId, Date.now());
  schedule(s, 1_500);
  return { ...message };
}

export async function readEarlierDotMessages(dotId: string, before: string): Promise<DotMessage[]> {
  const s = state();
  const dot = s.dots.find((candidate) => candidate.summary.id === dotId);
  if (!dot) throw new Error('This dot is not available on the signed-in ChatGPT account.');
  const page = await fetchDotMessages(dot.summary.roomId, dot.ownerAccountUserId, before);
  // Older history never notifies.
  for (const message of page) remember(s, message.id);
  return page;
}

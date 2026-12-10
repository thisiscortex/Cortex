/**
 * Durable Codex app-servers kept alive after their turn ("held"), like the
 * Codex desktop app keeps a thread loaded: while the thread still has
 * background terminals running, and (idle hold) for a while after its last
 * activity so the next message skips spawn, MCP startup and resume.
 *
 * The app-server owns the thread's rollout writer lock, so a held process must
 * be the only Cortex writer for its thread: the next turn and every thread
 * operation take or borrow it instead of spawning a second process. A holder
 * ends when it has no terminals and has been inactive for the inactive TTL
 * (immediately when idle hold is off), after MAX_HOLD_MS since its last
 * activity, on eviction, when the process exits, when Cortex quits, or when
 * another Cortex instance asks for an idle thread back (codex-held-thread-peers).
 */

import {
  clearPeerReleaseRequest,
  hasPeerReleaseRequest,
  markCodexThreadHeld,
  unmarkCodexThreadHeld,
} from './codex-held-thread-peers';

export interface HeldCodexClient {
  isAlive(): boolean;
  request(method: string, params: any): Promise<any>;
  whenExited(): Promise<void>;
  emergencyKillProcessTreeSync(): void;
  readonly pid?: number;
}

export interface HeldCodexEntry {
  client: HeldCodexClient;
}

interface Holder {
  threadId: string;
  entry: HeldCodexEntry;
  terminate: (entry: HeldCodexEntry) => Promise<void>;
  heldSince: number;
  /** Last turn end or chat open; inactivity is measured from here. */
  lastActivityAt: number;
  /** Kept with no terminals running (idle hold) rather than released at once. */
  idle: boolean;
  /** This holder's inactive TTL (shorter while Remote Control may need the writer). */
  inactiveTtlMs: number;
  borrowers: number;
  pollTimer?: NodeJS.Timeout;
}

interface HeldThreadTiming {
  pollMs: number;
  /** An idle holder (no terminals) ends this long after its last activity; 0 disables idle hold. */
  inactiveTtlMs: number;
  /** Any holder ends this long after its last activity, terminals or not. */
  maxHoldMs: number;
  maxHeld: number;
  listTimeoutMs: number;
}

declare global {
  // Next bundles this module per route; one process-wide registry.
  // eslint-disable-next-line no-var
  var __cortexCodexHeldThreads: Map<string, Holder> | undefined;
  // eslint-disable-next-line no-var
  var __cortexCodexHeldThreadTiming: HeldThreadTiming | undefined;
  // eslint-disable-next-line no-var
  var __cortexCodexHeldPeerWatch: { timer?: NodeJS.Timeout; checking: boolean } | undefined;
}

// The Codex desktop app unloads an unviewed thread after 3 h. Cortex runs one
// process (with its MCP children) per chat rather than one per app, so it keeps
// fewer: at most four, least recently active evicted first.
const DEFAULT_TIMING: HeldThreadTiming = {
  pollMs: 15_000,
  inactiveTtlMs: 3 * 60 * 60_000,
  maxHoldMs: 3 * 60 * 60_000,
  maxHeld: 4,
  listTimeoutMs: 2_000,
};

const BORROW_WAIT_MS = 10_000;
const BORROW_WAIT_STEP_MS = 50;
const PEER_WATCH_MS = 500;

const holders: Map<string, Holder> = globalThis.__cortexCodexHeldThreads ??= new Map();

function timing(): HeldThreadTiming {
  return globalThis.__cortexCodexHeldThreadTiming ?? DEFAULT_TIMING;
}

/** Verifier hook: shorter poll/hold bounds instead of real 15 s / 3 h waits. */
export function setHeldCodexThreadTimingForTests(overrides: Partial<HeldThreadTiming> | null): void {
  globalThis.__cortexCodexHeldThreadTiming = overrides ? { ...DEFAULT_TIMING, ...overrides } : undefined;
}

function logHolder(event: string, holder: Holder, fields: Record<string, unknown> = {}): void {
  console.info(`[codex-app-server] held thread ${event}`, {
    threadId: holder.threadId,
    pid: holder.entry.client.pid,
    heldMs: Date.now() - holder.heldSince,
    ...fields,
  });
}

/** Count of background terminals, or null when the bounded list call failed. */
async function countBackgroundTerminals(client: HeldCodexClient, threadId: string): Promise<number | null> {
  if (!client.isAlive()) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const listed: any = await Promise.race([
      client.request('thread/backgroundTerminals/list', { threadId }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('list timed out')), timing().listTimeoutMs);
        timer.unref?.();
      }),
    ]);
    return Array.isArray(listed?.data) ? listed.data.length : 0;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function stopPolling(holder: Holder): void {
  if (holder.pollTimer) clearTimeout(holder.pollTimer);
  holder.pollTimer = undefined;
}

function schedulePoll(holder: Holder, delayMs = timing().pollMs): void {
  stopPolling(holder);
  holder.pollTimer = setTimeout(() => { void pollHolder(holder); }, delayMs);
  holder.pollTimer.unref?.();
}

async function endHolder(holder: Holder, reason: string, fields: Record<string, unknown> = {}): Promise<void> {
  if (holders.get(holder.threadId) !== holder) return;
  holders.delete(holder.threadId);
  stopPolling(holder);
  logHolder('released', holder, { reason, ...fields });
  try {
    await holder.terminate(holder.entry);
  } catch (error) {
    console.warn('[codex-app-server] held thread termination failed', {
      threadId: holder.threadId,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    // The writer lock is free once the process is gone; a new holder marks itself.
    if (!holders.has(holder.threadId)) unmarkCodexThreadHeld(holder.threadId);
  }
}

const peerWatch = globalThis.__cortexCodexHeldPeerWatch ??= { checking: false };

/** Ends a holder that is only kept warm; keeps one with terminals or an operation. */
async function yieldIfOnlyWarm(holder: Holder, reason: string): Promise<boolean> {
  const terminals = holder.borrowers > 0 ? null : await countBackgroundTerminals(holder.entry.client, holder.threadId);
  if (holders.get(holder.threadId) !== holder) return true;
  if (terminals === 0) {
    await endHolder(holder, reason);
    return true;
  }
  logHolder('kept for request', holder, { reason, terminals, borrowers: holder.borrowers });
  return false;
}

/**
 * Another process (a messenger worker) needs to write `threadId`. True when
 * this instance no longer holds it, false when its holder is in active use.
 */
export async function yieldHeldCodexThreadIfIdle(threadId: string, reason: string): Promise<boolean> {
  const holder = holders.get(threadId);
  return holder ? yieldIfOnlyWarm(holder, reason) : true;
}

/**
 * Another instance hit the writer lock this instance holds. Yield a thread
 * that is only being kept warm; keep one with background terminals or an
 * operation in flight (the peer then reports the conflict as before).
 */
async function answerPeerRequests(): Promise<void> {
  if (peerWatch.checking) return;
  if (!holders.size) {
    clearInterval(peerWatch.timer);
    peerWatch.timer = undefined;
    return;
  }
  peerWatch.checking = true;
  try {
    for (const holder of [...holders.values()]) {
      if (!hasPeerReleaseRequest(holder.threadId)) continue;
      await yieldIfOnlyWarm(holder, 'peer_requested');
      clearPeerReleaseRequest(holder.threadId);
    }
  } finally {
    peerWatch.checking = false;
  }
}

function watchPeerRequests(): void {
  if (peerWatch.timer) return;
  peerWatch.timer = setInterval(() => { void answerPeerRequests(); }, PEER_WATCH_MS);
  peerWatch.timer.unref?.();
}

async function pollHolder(holder: Holder): Promise<void> {
  if (holders.get(holder.threadId) !== holder) return;
  if (holder.borrowers > 0) return schedulePoll(holder);
  const inactiveMs = Date.now() - holder.lastActivityAt;
  if (inactiveMs >= timing().maxHoldMs) return endHolder(holder, 'max_hold');
  const terminals = await countBackgroundTerminals(holder.entry.client, holder.threadId);
  if (holders.get(holder.threadId) !== holder) return;
  if (terminals === null) return endHolder(holder, 'list_failed');
  if (terminals === 0 && !holder.idle) return endHolder(holder, 'terminals_finished');
  if (terminals === 0 && inactiveMs >= holder.inactiveTtlMs) return endHolder(holder, 'inactive');
  schedulePoll(holder);
}

function evictForRoom(exceptThreadId: string): boolean {
  const others = [...holders.values()].filter((holder) => holder.threadId !== exceptThreadId);
  if (others.length < timing().maxHeld) return true;
  const idle = others.filter((holder) => holder.borrowers === 0)
    .sort((a, b) => a.lastActivityAt - b.lastActivityAt);
  if (!idle.length) return false;
  void endHolder(idle[0], 'evicted');
  return true;
}

/** Idle hold is on unless the inactive TTL is 0; the caller may also refuse it per thread. */
export function codexIdleHoldEnabled(): boolean {
  return timing().inactiveTtlMs > 0;
}

/**
 * Called when a durable turn ended normally on a spawned client. Holds the
 * process and returns true when the thread still has background terminals, or
 * when `options.idle` asks to keep it warm anyway; returns false (the caller
 * terminates as usual) when there is nothing to keep, the list call fails or
 * times out, or no room can be made.
 */
export async function holdCodexThread<E extends HeldCodexEntry>(
  threadId: string,
  entry: E,
  terminate: (entry: E) => Promise<void>,
  options: { idle?: boolean; inactiveTtlMs?: number } = {},
): Promise<boolean> {
  const terminals = await countBackgroundTerminals(entry.client, threadId);
  if (terminals === null) return false;
  const idle = options.idle === true && codexIdleHoldEnabled();
  if (!terminals && !idle) return false;
  if (!evictForRoom(threadId)) return false;
  const existing = holders.get(threadId);
  if (existing) await endHolder(existing, 'replaced');
  const now = Date.now();
  const holder: Holder = {
    threadId,
    entry,
    terminate: terminate as (entry: HeldCodexEntry) => Promise<void>,
    heldSince: now,
    lastActivityAt: now,
    idle,
    inactiveTtlMs: Math.min(timing().inactiveTtlMs, options.inactiveTtlMs ?? Infinity),
    borrowers: 0,
  };
  holders.set(threadId, holder);
  markCodexThreadHeld(threadId);
  watchPeerRequests();
  entry.client.whenExited().catch(() => {}).finally(() => {
    if (holders.get(threadId) !== holder) return;
    holders.delete(threadId);
    stopPolling(holder);
    unmarkCodexThreadHeld(threadId);
    logHolder('exited', holder);
  });
  logHolder('entered', holder, { terminals, idle });
  schedulePoll(holder);
  return true;
}

/**
 * Takes the held process for a new turn on `threadId`, removing it from the
 * registry while the turn runs (the turn's own `finally` may hold it again).
 * A holder that `compatible` rejects (different spawn options or policy) is
 * terminated first so the caller's new process is the only writer.
 */
export async function takeHeldCodexThread<E extends HeldCodexEntry>(
  threadId: string | undefined,
  compatible: (entry: E) => boolean,
): Promise<E | null> {
  if (!threadId) return null;
  const holder = holders.get(threadId);
  if (!holder) return null;
  if (!holder.entry.client.isAlive()) {
    await endHolder(holder, 'dead');
    return null;
  }
  if (!compatible(holder.entry as E)) {
    await endHolder(holder, 'incompatible_turn');
    return null;
  }
  // A borrowed holder is serving a short thread operation; let it finish.
  for (let waited = 0; holder.borrowers > 0 && waited < BORROW_WAIT_MS; waited += BORROW_WAIT_STEP_MS) {
    await new Promise((resolve) => setTimeout(resolve, BORROW_WAIT_STEP_MS));
  }
  if (holders.get(threadId) !== holder) return null;
  if (holder.borrowers > 0) {
    await endHolder(holder, 'busy_with_operation');
    return null;
  }
  holders.delete(threadId);
  stopPolling(holder);
  // A running turn is not idle; a peer must not be told it can have the thread.
  unmarkCodexThreadHeld(threadId);
  logHolder('reused', holder);
  return holder.entry as E;
}

/**
 * Lends the held process to a one-off thread operation (goal, rename,
 * compaction, revert). The operation must not close it; `release` returns it
 * to the holder and re-arms the poll.
 */
export function borrowHeldCodexThread<E extends HeldCodexEntry>(
  threadId: string | undefined,
): { entry: E; release: () => void } | null {
  if (!threadId) return null;
  const holder = holders.get(threadId);
  if (!holder || !holder.entry.client.isAlive()) return null;
  holder.borrowers += 1;
  stopPolling(holder);
  let released = false;
  return {
    entry: holder.entry as E,
    release: () => {
      if (released) return;
      released = true;
      holder.borrowers = Math.max(0, holder.borrowers - 1);
      if (holders.get(threadId) === holder && holder.borrowers === 0) schedulePoll(holder);
    },
  };
}

/** The chat was opened or used: its warm process counts as active again. */
export function touchHeldCodexThread(threadId: string): void {
  const holder = holders.get(threadId);
  if (holder) holder.lastActivityAt = Date.now();
}

/** Terminates the holder of `threadId`, if any (its terminals end). */
export async function releaseHeldCodexThread(threadId: string, reason: string): Promise<void> {
  const holder = holders.get(threadId);
  if (holder) await endHolder(holder, reason);
}

/** Re-checks a holder now, e.g. right after its last terminal was stopped. */
export function recheckHeldCodexThread(threadId: string): void {
  const holder = holders.get(threadId);
  if (holder && holder.borrowers === 0) schedulePoll(holder, 0);
}

export function heldCodexThreadIds(): string[] {
  return [...holders.keys()];
}

/** Cortex is quitting: end every holder. `emergency` kills synchronously (process `exit`). */
export async function releaseAllHeldCodexThreads(options: { emergency?: boolean } = {}): Promise<void> {
  const all = [...holders.values()];
  if (options.emergency) {
    for (const holder of all) {
      holders.delete(holder.threadId);
      stopPolling(holder);
      try { holder.entry.client.emergencyKillProcessTreeSync(); } catch { /* already gone */ }
      unmarkCodexThreadHeld(holder.threadId);
    }
    return;
  }
  await Promise.all(all.map((holder) => endHolder(holder, 'app_quit')));
}

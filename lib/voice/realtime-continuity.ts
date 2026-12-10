import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
/**
 * Speech memory across Codex realtime voice calls.
 *
 * A second call on the same thread used to open with no idea the first had
 * happened — ask "what did you just do" after a Stop and the assistant answers
 * "I didn't run anything yet" about work it performed a minute earlier.
 *
 * `realtimeSessionId` is not the mechanism. Measured on 2026-08-04: a second
 * start sent it (`requestedResume=true`, see the continuity lines in
 * `logs/install-voice-realtime.log`) and the speech model was still blank. Its
 * contract is narrower than it reads — resuming a *paused* call, not carrying
 * context between separate ones.
 *
 * The real mechanism is client-side. Codex Desktop keeps
 * `~/.codex/realtime-voice-continuity.json`, `{threads: {<id>: {items: [{role,
 * text}]}}}` — the exact shape of `initialItems` — and replays it when a call
 * starts. That file contains only Codex Desktop's own threads; none of Cortex's
 * appear in it, which is what proves the client owns this. So Cortex keeps its
 * own equivalent here.
 *
 * A wrong entry is not a crash, it is a stranger's conversation resurfacing in
 * this one. Reuse therefore requires the complete canonical conversation
 * identity. The ephemeral speech thread is never part of that identity.
 *
 * Deliberately process-scoped: an app restart drops speech memory, which is the
 * intended blast radius for something reconstructed from transcript text.
 */

import {
  sameVoiceConversationIdentity,
  voiceConversationKey,
  type VoiceConversationIdentity,
} from './conversation-identity';

export type RealtimeContinuityRole = 'user' | 'assistant';

export interface RealtimeContinuityItem {
  role: RealtimeContinuityRole;
  text: string;
}

interface RealtimeContinuityEntry {
  identity: VoiceConversationIdentity;
  items: RealtimeContinuityItem[];
  /** Resume handle for a paused call; kept separate from speech memory. */
  realtimeSessionId: string | null;
}

declare global {
  // Next route entry points can load separate copies of this module; the store
  // must still be shared within one server process.
  // eslint-disable-next-line no-var
  var __cortexRealtimeContinuityV2: Map<string, RealtimeContinuityEntry> | undefined;
}

const threads = globalThis.__cortexRealtimeContinuityV2
  || new Map<string, RealtimeContinuityEntry>();
globalThis.__cortexRealtimeContinuityV2 = threads;

/** Bounds. Speech memory is a hint for the next call, not a transcript store. */
const MAX_TRACKED_THREADS = 32;
const MAX_ITEMS_PER_THREAD = 12;
const MAX_ITEM_CHARS = 1_200;
const MAX_THREAD_CHARS = 12 * 1_024;

function normalized(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function entryFor(identity: VoiceConversationIdentity): RealtimeContinuityEntry | null {
  const key = voiceConversationKey(identity);
  const entry = threads.get(key);
  if (!entry) return null;
  if (!sameVoiceConversationIdentity(entry.identity, identity)) {
    // A hash collision or stale identity is ambiguous. Drop it rather than
    // exposing another conversation's speech history.
    threads.delete(key);
    return null;
  }
  return entry;
}

function ensureEntry(identity: VoiceConversationIdentity): RealtimeContinuityEntry {
  const key = voiceConversationKey(identity);
  const existing = entryFor(identity);
  if (existing) {
    // Refresh insertion order so the oldest genuinely-idle thread is evicted.
    threads.delete(key);
    threads.set(key, existing);
    return existing;
  }
  const created: RealtimeContinuityEntry = { identity, items: [], realtimeSessionId: null };
  threads.set(key, created);
  while (threads.size > MAX_TRACKED_THREADS) {
    const oldest = threads.keys().next();
    if (oldest.done) break;
    threads.delete(oldest.value);
  }
  return created;
}

/**
 * Append one finalized spoken turn. Consecutive duplicates are dropped: the
 * transport can finalize the same utterance more than once, and replaying it
 * twice makes the next call read as if the user repeated themselves.
 */
export function recordRealtimeContinuityTurn(
  identity: VoiceConversationIdentity,
  role: unknown,
  text: unknown,
): void {
  const value = normalized(text).replace(/\s+/g, ' ').slice(0, MAX_ITEM_CHARS);
  if (!value) return;
  if (role !== 'user' && role !== 'assistant') return;

  const entry = ensureEntry(identity);
  const last = entry.items[entry.items.length - 1];
  if (last && last.role === role && last.text === value) return;
  entry.items.push({ role, text: value });
  let totalChars = entry.items.reduce((sum, item) => sum + item.text.length, 0);
  while (entry.items.length > MAX_ITEMS_PER_THREAD || totalChars > MAX_THREAD_CHARS) {
    const removed = entry.items.shift();
    totalChars -= removed?.text.length || 0;
  }
}

/**
 * Prior spoken turns to seed a new call for this exact thread/cwd pair. Empty
 * for a first call, a mismatched workspace, or a thread minted during a start.
 */
export function realtimeContinuityItems(
  identity: VoiceConversationIdentity,
): RealtimeContinuityItem[] {
  return entryFor(identity)?.items.map((item) => ({ ...item })) || [];
}

/** Remember the paused-call resume handle alongside this thread's speech memory. */
export function rememberRealtimeContinuity(
  identity: VoiceConversationIdentity,
  realtimeSessionId: unknown,
): void {
  const handle = normalized(realtimeSessionId);
  if (!handle) return;
  ensureEntry(identity).realtimeSessionId = handle;
}

/** The paused-call resume handle for this exact thread/cwd pair, if any. */
export function realtimeContinuityHandle(identity: VoiceConversationIdentity): string | null {
  return entryFor(identity)?.realtimeSessionId || null;
}

/** Move a fresh-draft conversation to the provider's canonical session. A
 * pre-existing target is ambiguous, so both entries are discarded. */
export function adoptRealtimeContinuityIdentity(
  from: VoiceConversationIdentity,
  to: VoiceConversationIdentity,
): boolean {
  if (sameVoiceConversationIdentity(from, to)) return true;
  const fromKey = voiceConversationKey(from);
  const toKey = voiceConversationKey(to);
  const source = entryFor(from);
  if (!source) return true;
  const target = entryFor(to);
  if (target) {
    threads.delete(fromKey);
    threads.delete(toKey);
    return false;
  }
  threads.delete(fromKey);
  source.identity = to;
  threads.set(toKey, source);
  return true;
}

/**
 * Forget a thread entirely. Called when a start fails, so a handle is never
 * attributed to a session that did not open.
 *
 * Not called on ordinary teardown: Stop is a terminal close, and dropping there
 * would defeat continuity — which is the whole point of this module.
 */
export function forgetRealtimeContinuity(identity: VoiceConversationIdentity): void {
  threads.delete(voiceConversationKey(identity));
}

/** Test seam. */
export function resetRealtimeContinuity(): void {
  threads.clear();
}


/** Drop transcript hints when their canonical owner is deleted or sealed. */
export function forgetRealtimeContinuityForSession(provider: VoiceConversationIdentity['provider'], providerHomeKey: string, sessionId: string, productId = ACTIVE_PRODUCT_ID): void {
  for (const [key, entry] of threads) {
    if (entry.identity.productId === productId && entry.identity.provider === provider && entry.identity.providerHomeKey === providerHomeKey && entry.identity.sessionId === sessionId) threads.delete(key);
  }
}

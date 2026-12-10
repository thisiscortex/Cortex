import type { EngineKind } from './engines/types';

/**
 * Predicted next user message ("prompt suggestion") per local session.
 *
 * Engines produce at most one suggestion per finished turn:
 * - Claude emits a `prompt_suggestion` stream-json event (`--prompt-suggestions`).
 * - Codex answers a `thread/sample` request sent when the turn completes.
 *
 * Both can land after the turn's `done` event closed its NDJSON stream, so the
 * suggestion is held here and the composer asks for it through
 * `POST /api/prompt-suggestion`. One slot per session: a newer turn replaces
 * (and cancels) the previous one, and a read consumes it.
 */

export const PROMPT_SUGGESTION_PROVIDERS = ['claude', 'codex'] as const;
export type PromptSuggestionProvider = (typeof PROMPT_SUGGESTION_PROVIDERS)[number];

export const PROMPT_SUGGESTION_MAX_CHARS = 120;
/** How long a finished slot is kept for a composer that asks late. */
const READY_TTL_MS = 2 * 60_000;
/** A pending slot that never settles is treated as empty after this. */
const PENDING_TTL_MS = 45_000;

interface Slot {
  token: number;
  createdAt: number;
  settled: boolean;
  text: string | null;
  cancel?: () => void;
  waiters: Set<(text: string | null) => void>;
}

interface Registry {
  slots: Map<string, Slot>;
  nextToken: number;
}

// Route bundles and engines can load separate module instances in Next; keep
// one registry per server process.
const REGISTRY_KEY = Symbol.for('cortex.promptSuggestions.registry');
function registry(): Registry {
  const holder = globalThis as unknown as Record<symbol, Registry | undefined>;
  holder[REGISTRY_KEY] ??= { slots: new Map(), nextToken: 1 };
  return holder[REGISTRY_KEY]!;
}

function slotKey(provider: EngineKind, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

export function isPromptSuggestionProvider(value: unknown): value is PromptSuggestionProvider {
  return typeof value === 'string' && (PROMPT_SUGGESTION_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Normalizes model output into one short line, or null when it is not a usable
 * suggestion (empty, NONE, too long to be a message, or a repeat of `previous`).
 */
export function cleanPromptSuggestion(raw: unknown, previous?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  let text = raw.replace(/\s+/g, ' ').trim();
  text = text.replace(/^(?:user|you|next message|suggestion)\s*:\s*/i, '').trim();
  for (let i = 0; i < 2; i += 1) {
    const quoted = /^(["'“”‘’`])(.*)(["'“”‘’`])$/.exec(text);
    if (!quoted) break;
    text = quoted[2].trim();
  }
  if (!text || /^none\.?$/i.test(text)) return null;
  if (text.length > PROMPT_SUGGESTION_MAX_CHARS * 2) return null;
  if (text.length > PROMPT_SUGGESTION_MAX_CHARS) {
    const cut = text.slice(0, PROMPT_SUGGESTION_MAX_CHARS);
    const space = cut.lastIndexOf(' ');
    text = `${(space > PROMPT_SUGGESTION_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  if (previous && text.toLowerCase() === previous.replace(/\s+/g, ' ').trim().toLowerCase()) return null;
  return text;
}

function settle(key: string, slot: Slot, text: string | null): void {
  if (slot.settled) return;
  slot.settled = true;
  slot.text = text;
  slot.cancel = undefined;
  const waiters = [...slot.waiters];
  slot.waiters.clear();
  for (const waiter of waiters) waiter(text);
  if (text === null && registry().slots.get(key) === slot) registry().slots.delete(key);
}

/**
 * Opens the session's slot for the turn that is ending. A previous slot is
 * cancelled. Returns a token for {@link settlePromptSuggestion}.
 */
export function beginPromptSuggestion(provider: EngineKind, sessionId: string, cancel?: () => void): number {
  const reg = registry();
  const key = slotKey(provider, sessionId);
  const previous = reg.slots.get(key);
  if (previous && !previous.settled) {
    try { previous.cancel?.(); } catch { /* best effort */ }
    settle(key, previous, null);
  }
  const token = reg.nextToken++;
  reg.slots.set(key, { token, createdAt: Date.now(), settled: false, text: null, cancel, waiters: new Set() });
  return token;
}

/** Fills the slot opened with `token`; ignored when a newer turn replaced it. */
export function settlePromptSuggestion(provider: EngineKind, sessionId: string, token: number, text: string | null): void {
  const key = slotKey(provider, sessionId);
  const slot = registry().slots.get(key);
  if (!slot || slot.token !== token) return;
  settle(key, slot, text);
}

/** Lets a pending producer cancel itself later (e.g. a Codex sample request id). */
export function setPromptSuggestionCancel(provider: EngineKind, sessionId: string, token: number, cancel: () => void): void {
  const slot = registry().slots.get(slotKey(provider, sessionId));
  if (slot && slot.token === token && !slot.settled) slot.cancel = cancel;
}

/** Drops the session's slot, cancelling a pending producer (new turn, user typed). */
export function cancelPromptSuggestion(provider: EngineKind, sessionId: string): void {
  const key = slotKey(provider, sessionId);
  const slot = registry().slots.get(key);
  if (!slot) return;
  if (!slot.settled) {
    try { slot.cancel?.(); } catch { /* best effort */ }
    settle(key, slot, null);
  }
  registry().slots.delete(key);
}

/**
 * Resolves with the session's suggestion and consumes it. Resolves null at
 * once when no turn opened a slot, or when `timeoutMs` passes or `signal`
 * aborts while the producer is still working.
 */
export function takePromptSuggestion(
  provider: EngineKind,
  sessionId: string,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<string | null> {
  const key = slotKey(provider, sessionId);
  const slot = registry().slots.get(key);
  if (!slot) return Promise.resolve(null);
  const age = Date.now() - slot.createdAt;
  if (slot.settled) {
    registry().slots.delete(key);
    return Promise.resolve(age <= READY_TTL_MS ? slot.text : null);
  }
  if (age > PENDING_TTL_MS) {
    cancelPromptSuggestion(provider, sessionId);
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (text: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      slot.waiters.delete(finish);
      if (text !== null && registry().slots.get(key) === slot) registry().slots.delete(key);
      resolve(text);
    };
    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), Math.max(0, options.timeoutMs));
    timer.unref?.();
    if (options.signal?.aborted) {
      finish(null);
      return;
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });
    slot.waiters.add(finish);
  });
}

/** Test seam: forget every slot. */
export function resetPromptSuggestionsForTest(): void {
  registry().slots.clear();
}

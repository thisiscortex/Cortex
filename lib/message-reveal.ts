import type { ChatMessage } from './types';

/**
 * Pointing at one message of a conversation from outside it (a Global Search
 * match). The target is found by its text, not by position: a paged transcript
 * only holds a suffix of the conversation, so an index into the full one would
 * point at the wrong row.
 */
export type MessageRevealTarget =
  | { kind: 'local'; provider: string; sessionId: string }
  | { kind: 'web'; source: string; id: string };

export interface MessageRevealRequest {
  target: MessageRevealTarget;
  /** Normalized text that identifies the message (see `makeRevealNeedle`). */
  needle: string;
  /**
   * How many LATER messages in the whole conversation contain the needle. A
   * loaded suffix always holds those, so it still picks the right duplicate.
   */
  fromEnd: number;
  nonce: number;
}

const NEEDLE_MAX = 64;
const NEEDLE_TRIM = 8;

/** Letters and digits only, so markdown/escapes/whitespace never break a match. */
export function normalizeRevealText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * A short, stable slice from the middle of an excerpt. An excerpt begins and
 * ends mid-word and may carry ellipses, so its edges are dropped.
 */
export function makeRevealNeedle(excerpt: string): string {
  const text = normalizeRevealText(excerpt);
  if (text.length <= NEEDLE_MAX + NEEDLE_TRIM * 2) return text;
  return text.slice(NEEDLE_TRIM, NEEDLE_TRIM + NEEDLE_MAX);
}

/**
 * Like `makeRevealNeedle`, for a server-built excerpt. Such an excerpt can glue
 * a highlighted hit to its neighbour ("Hua" + "Sideload"), so the text around
 * the query is not trustworthy: take the longest piece away from it.
 */
export function makeRevealNeedleAwayFromQuery(excerpt: string, query: string): string {
  const q = query.trim();
  if (!q) return makeRevealNeedle(excerpt);
  const pieces = excerpt.split(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  const longest = pieces.reduce((best, piece) => (
    normalizeRevealText(piece).length > normalizeRevealText(best).length ? piece : best
  ), '');
  return makeRevealNeedle(longest);
}

/** How many messages after `index` also contain `needle`. */
export function countLaterNeedleMatches(
  messages: readonly Pick<ChatMessage, 'text'>[],
  needle: string,
  index: number,
): number {
  let later = 0;
  for (let i = index + 1; i < messages.length; i += 1) {
    if (typeof messages[i].text === 'string' && normalizeRevealText(messages[i].text).includes(needle)) later += 1;
  }
  return later;
}

/** The loaded message the request points at, or -1 while it is not loaded. */
export function findRevealIndex(
  messages: readonly Pick<ChatMessage, 'text'>[],
  request: Pick<MessageRevealRequest, 'needle' | 'fromEnd'>,
): number {
  if (!request.needle) return -1;
  let skip = Math.max(0, request.fromEnd);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const text = messages[i].text;
    if (typeof text !== 'string' || !normalizeRevealText(text).includes(request.needle)) continue;
    if (skip === 0) return i;
    skip -= 1;
  }
  return -1;
}

export function revealTargetMatches(
  target: MessageRevealTarget,
  scope: { kind: 'local'; conversationKey: string } | { kind: 'web'; source: string; id: string },
): boolean {
  if (target.kind === 'web') {
    return scope.kind === 'web' && scope.source === target.source && scope.id === target.id;
  }
  // Local keys are `<provider>:<source>:<slug>:<sessionId>`.
  return scope.kind === 'local'
    && scope.conversationKey.startsWith(`${target.provider}:`)
    && scope.conversationKey.endsWith(`:${target.sessionId}`);
}

let lastRevealActivityAt = Number.NEGATIVE_INFINITY;

/** A reveal was requested or is scrolling; views must not snap back to the tail meanwhile. */
export function markRevealActivity(): void {
  if (typeof performance !== 'undefined') lastRevealActivityAt = performance.now();
}

export function revealRecentlyActive(withinMs = 6000): boolean {
  return typeof performance !== 'undefined' && performance.now() - lastRevealActivityAt < withinMs;
}

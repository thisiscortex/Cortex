/**
 * How many auto-replies one contact can receive in a time window. The cap stops
 * two auto-replies (or an auto-responder on the other side) from answering each
 * other without end. Pure and client-safe: the settings normalizer, the settings
 * route and the panels' editor share these bounds. The messenger workers mirror
 * them in `bot/shared/settings.js`, which cannot import TypeScript.
 */

export const DEFAULT_MAX_REPLIES = 12;
export const MIN_MAX_REPLIES = 1;
export const MAX_MAX_REPLIES = 100;

export const DEFAULT_REPLY_WINDOW_MINUTES = 10;
export const MIN_REPLY_WINDOW_MINUTES = 1;
export const MAX_REPLY_WINDOW_MINUTES = 1440;

export type ReplyLimitField = 'maxReplies' | 'windowMinutes';

const BOUNDS: Record<ReplyLimitField, { min: number; max: number; fallback: number }> = {
  maxReplies: { min: MIN_MAX_REPLIES, max: MAX_MAX_REPLIES, fallback: DEFAULT_MAX_REPLIES },
  windowMinutes: { min: MIN_REPLY_WINDOW_MINUTES, max: MAX_REPLY_WINDOW_MINUTES, fallback: DEFAULT_REPLY_WINDOW_MINUTES },
};

export function replyLimitBounds(field: ReplyLimitField): { min: number; max: number } {
  const { min, max } = BOUNDS[field];
  return { min, max };
}

/** A stored value: a whole number inside the bounds, or the default. */
export function normalizeReplyLimit(field: ReplyLimitField, value: unknown): number {
  const { min, max, fallback } = BOUNDS[field];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

/** Whether `value` is acceptable input for `field`; the route rejects anything else. */
export function isValidReplyLimit(field: ReplyLimitField, value: unknown): value is number {
  const { min, max } = BOUNDS[field];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Renderer poll cadence that follows the user's attention.
 *
 * A focused window polls at its base interval. A window that is only visible
 * on screen (another app or window has focus) stretches it, and a hidden or
 * minimized window slows down further. Pollers must also refresh at once on
 * `focus` / `visibilitychange`, so returning to the window never waits out a
 * stretched interval.
 *
 * Every renderer poll is a full request through the development Next server,
 * so idle windows polling at their focused rate kept it busy most of the time.
 */
export const UNFOCUSED_POLL_FACTOR = 3;
export const MIN_UNFOCUSED_POLL_MS = 3_000;
export const HIDDEN_POLL_MS = 30_000;

export interface AttentionPollOptions {
  /** Delay while visible but not focused; defaults to 3x the base, at least 3 s. */
  unfocusedMs?: number;
  /** Delay while hidden; defaults to 30 s. */
  hiddenMs?: number;
}

export function attentionPollDelay(focusedMs: number, options: AttentionPollOptions = {}): number {
  if (typeof document === 'undefined') return focusedMs;
  if (document.visibilityState !== 'visible') return Math.max(focusedMs, options.hiddenMs ?? HIDDEN_POLL_MS);
  if (!document.hasFocus()) {
    return Math.max(focusedMs, options.unfocusedMs ?? Math.max(focusedMs * UNFOCUSED_POLL_FACTOR, MIN_UNFOCUSED_POLL_MS));
  }
  return focusedMs;
}

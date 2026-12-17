// Scheduler brain for the screen-memory capture daemon (Step 7 runtime).
// Pure decision function: given the current signals, should the daemon spend
// a screenshot + AX snapshot right now? Keeps the daemon loop thin.
export const DEFAULT_SCHEDULE = { idleMs: 30_000, minGapMs: 2_000 };

export function nextCaptureDecision(signals, config = {}) {
  const cfg = { ...DEFAULT_SCHEDULE, ...config };
  const now = Number(signals?.now);
  if (!Number.isFinite(now)) throw new Error('signals.now must be a finite timestamp.');
  const last = signals?.lastCaptureAt == null ? null : Number(signals.lastCaptureAt);
  if (last !== null && !Number.isFinite(last)) throw new Error('signals.lastCaptureAt must be null or a finite timestamp.');
  const sinceLast = last === null ? Infinity : now - last;

  if (last === null) return { capture: true, reason: 'initial' };
  if (sinceLast >= cfg.idleMs) return { capture: true, reason: 'idle-heartbeat' };
  if (sinceLast < cfg.minGapMs) return { capture: false, reason: 'min-gap' };
  if (signals?.focusChanged) return { capture: true, reason: 'focus-change' };
  if (signals?.pixelsChanged) return { capture: true, reason: 'screen-change' };
  return { capture: false, reason: 'quiet' };
}

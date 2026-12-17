// Loop rules for computer-use turns (PLAN.md step 4, Skydive shape).
// Ported from the reversed agent instructions: batch deterministic actions
// with a single state read, never re-observe without an intervening action,
// and stop as soon as the expected effect is visible. Appended to the
// screenshot tool description so every model sees it where it acts.

export const SCREEN_LOOP_RULES = [
  'Batch deterministic actions with one capture instead of capturing between every step.',
  'Never capture again without an intervening action: a repeat capture that answers unchanged means the screen did not move, so act instead of re-capturing.',
  'Stop acting as soon as the expected effect is visible; do not keep verifying a completed result.',
].join(' ');

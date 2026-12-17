import fs from 'node:fs';
import path from 'node:path';

// Human-takeover guard states for computer control (PLAN.md step 8,
// opendesk shape, MIT). One state file re-read on every mutating call:
// running (default, no file), stopped (fresh file), or takeover (fresh file
// whose reason says so). Takeover refuses with an actionable error naming
// handback instead of failing silent.

export const GUARD_RUNNING = 'running';
export const GUARD_STOPPED = 'stopped';
export const GUARD_TAKEOVER = 'takeover';

export function writeGuardState(stopFile, state, reason, sessionId) {
  fs.mkdirSync(path.dirname(stopFile), { recursive: true });
  fs.writeFileSync(stopFile, JSON.stringify({
    ts: new Date().toISOString(),
    session: sessionId || 'unscoped',
    state,
    reason: reason || state,
  }, null, 2));
}

export function readGuardState(stopFile, maxAgeMs) {
  let stat = null;
  try {
    stat = fs.statSync(stopFile);
  } catch {
    return { state: GUARD_RUNNING, reason: '' };
  }
  if (Date.now() - stat.mtimeMs > maxAgeMs) return { state: GUARD_RUNNING, reason: '' };
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(stopFile, 'utf8'));
  } catch {
    return { state: GUARD_STOPPED, reason: 'unreadable guard file' };
  }
  if (parsed && parsed.state === GUARD_TAKEOVER) {
    return { state: GUARD_TAKEOVER, reason: String(parsed.reason || 'takeover') };
  }
  return { state: GUARD_STOPPED, reason: String((parsed && parsed.reason) || 'stopped') };
}

export function guardRefusalMessage(guard) {
  if (guard.state === GUARD_TAKEOVER) {
    return `REFUSED: a human has taken over the computer (${guard.reason}). Stop acting and wait for handback before calling mutating tools again.`;
  }
  return 'computer-control is stopped for this session';
}

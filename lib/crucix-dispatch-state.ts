import fs from 'fs';
import path from 'path';
import { CRUCIX_DISPATCH_STATE_FILE } from './paths';
import {
  emptyDispatchState,
  normalizeDispatchState,
  type CrucixDispatchState,
} from './crucix-events';

// Persistence for the edge-trigger state. Kept separate from lib/crucix-events.ts
// so the whole event contract stays pure and unit-testable without a filesystem.

export function loadCrucixDispatchState(): CrucixDispatchState {
  try {
    return normalizeDispatchState(JSON.parse(fs.readFileSync(CRUCIX_DISPATCH_STATE_FILE, 'utf8')));
  } catch {
    return emptyDispatchState();
  }
}

/**
 * Atomic owner-only write. Callers persist BEFORE dispatching: if Cortex dies
 * between the two, the sweep is recorded as handled and its turns are lost. That
 * is the intended trade — a duplicated "close the position" turn is worse than a
 * missed one, and the next sweep is only minutes away.
 */
export function saveCrucixDispatchState(state: CrucixDispatchState): void {
  fs.mkdirSync(path.dirname(CRUCIX_DISPATCH_STATE_FILE), { recursive: true });
  const tmp = `${CRUCIX_DISPATCH_STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, CRUCIX_DISPATCH_STATE_FILE);
}

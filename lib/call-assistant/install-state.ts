import fs from 'fs';
import path from 'path';
import { STATE_DIR } from '../paths';

/** Installer-owned run state: paths produced during install, not user settings. */
export const CALL_ASSISTANT_RUN_DIR = path.join(STATE_DIR, '.cortex-run', 'call-assistant');
export const CALL_ASSISTANT_STATE_FILE = path.join(CALL_ASSISTANT_RUN_DIR, 'state.json');

export interface CallAssistantRunState {
  /** Absolute path to the read-only BlackHole contention guard built at install. */
  blackHoleUsageGuardPath: string | null;
}

export function readCallAssistantRunState(): CallAssistantRunState {
  try {
    const raw = JSON.parse(fs.readFileSync(CALL_ASSISTANT_STATE_FILE, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object') return { blackHoleUsageGuardPath: null };
    const value = (raw as Record<string, unknown>).blackHoleUsageGuardPath;
    return { blackHoleUsageGuardPath: typeof value === 'string' && value.length > 0 ? value : null };
  } catch {
    return { blackHoleUsageGuardPath: null };
  }
}

export function writeCallAssistantRunState(state: CallAssistantRunState): void {
  fs.mkdirSync(CALL_ASSISTANT_RUN_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CALL_ASSISTANT_STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

/** Accept only the exact executable produced by setup, never a symlink. */
export function usableBlackHoleUsageGuardPath(): string | null {
  const configured = readCallAssistantRunState().blackHoleUsageGuardPath;
  if (!configured || !path.isAbsolute(configured)) return null;
  try {
    const stats = fs.lstatSync(configured);
    if (!stats.isFile() || stats.isSymbolicLink()) return null;
    fs.accessSync(configured, fs.constants.X_OK);
    return configured;
  } catch {
    return null;
  }
}

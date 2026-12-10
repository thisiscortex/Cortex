/**
 * Local action log: one JSON line per thing Cortex did, with when and why, so a
 * report like "my prompt ran in another session" can be read back afterwards.
 * Stays on this machine. Never put message text or credentials in an entry.
 * MCP server processes write to the same file (scripts/action-log/tap.mjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { CORTEX_DATA_DIR } from './paths';

export const ACTION_LOG_DIR = path.join(CORTEX_DATA_DIR, 'logs');
// One file per local day, a week of them, and one overflow file per busy day.
const KEEP_DAYS = 7;
const MAX_BYTES = 5 * 1024 * 1024;

export function actionLogEnv(): { CORTEX_ACTION_LOG_DIR: string } {
  return { CORTEX_ACTION_LOG_DIR: ACTION_LOG_DIR };
}

const dayName = (date: Date) => `actions-${[date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part) => String(part).padStart(2, '0')).join('-')}.jsonl`;

export function logAction(entry: {
  source: string;
  action: string;
  why: string;
  provider?: string;
  sessionId?: string;
  [detail: string]: unknown;
}): void {
  try {
    const now = new Date();
    const file = path.join(ACTION_LOG_DIR, dayName(now));
    fs.mkdirSync(ACTION_LOG_DIR, { recursive: true, mode: 0o700 });
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size;
    if (size === undefined) {
      const oldest = dayName(new Date(now.getFullYear(), now.getMonth(), now.getDate() - KEEP_DAYS + 1));
      for (const name of fs.readdirSync(ACTION_LOG_DIR)) {
        if (/^actions-\d{4}-\d\d-\d\d\.jsonl/.test(name) && name < oldest) fs.rmSync(path.join(ACTION_LOG_DIR, name), { force: true });
      }
    } else if (size > MAX_BYTES) {
      fs.renameSync(file, `${file}.1`);
    }
    fs.appendFileSync(file, `${JSON.stringify({ at: now.toISOString(), ...entry })}\n`, { mode: 0o600 });
  } catch {
    // Logging must never fail the work it describes.
  }
}

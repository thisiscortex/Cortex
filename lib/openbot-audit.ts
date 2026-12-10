import fs from 'fs';
import { OPENBOT_AUDIT_FILE, OPENBOT_DATA_DIR } from './paths';
import type { PolicyDecision } from './openbot-policy';

/**
 * What every bot action was allowed or refused, and why.
 *
 * JSONL rather than a database, for two reasons. A trail that can be read with
 * `tail` survives Cortex not running, which is exactly when somebody wants to
 * know what a bot did. And append-only is the shape of the thing: a row is
 * written once and never updated, so the storage that makes updates cheap buys
 * nothing here.
 *
 * Secret values are never a field. `secret.requested` records that one was
 * asked for and how many characters were supplied, which is what an audit needs
 * and is the most that can be recorded without the trail becoming the leak.
 */

export type AuditEvent =
  | 'action.allowed'
  | 'action.refused'
  | 'action.failed'
  | 'computer.ensured'
  | 'computer.stopped'
  | 'computer.reset'
  | 'computer.help_requested'
  | 'computer.control_taken'
  | 'computer.control_released'
  | 'secret.requested'
  | 'secret.supplied';

export interface AuditRow {
  at: string;
  event: AuditEvent;
  botId: string;
  /**
   * Who asked for this — a Cortex session driving the bot over MCP, or a person
   * in the dashboard. Provenance, not a security boundary: every caller is on
   * loopback and already trusted. It is here because "the model did that" and
   * "I did that" are the first question anybody asks of a refusal.
   */
  actor?: 'session' | 'dashboard';
  /** The tool or verb this row is about. */
  tool?: string;
  /** Which policy expression decided it; null when the floor applied. */
  matched?: string | null;
  source?: PolicyDecision['source'];
  mode?: PolicyDecision['mode'];
  host?: string;
  path?: string;
  command?: string;
  /** How many characters a secret was, never the secret. */
  characters?: number;
  detail?: string;
}

const MAX_BYTES = 8 * 1024 * 1024;

export function appendAudit(row: Omit<AuditRow, 'at'>): void {
  try {
    fs.mkdirSync(OPENBOT_DATA_DIR, { recursive: true, mode: 0o700 });
    // Rotate by truncation to a single previous file. A trail that grows
    // without bound eventually fills the disk of the laptop it was protecting.
    try {
      if (fs.statSync(OPENBOT_AUDIT_FILE).size > MAX_BYTES) {
        fs.renameSync(OPENBOT_AUDIT_FILE, `${OPENBOT_AUDIT_FILE}.1`);
      }
    } catch { /* no file yet */ }
    const line = JSON.stringify({ at: new Date().toISOString(), ...row });
    fs.appendFileSync(OPENBOT_AUDIT_FILE, `${line}\n`, { mode: 0o600 });
  } catch {
    // An action must never fail because its audit row could not be written, but
    // it must be visible that the trail has a hole in it.
    console.error(JSON.stringify({ type: 'openbot-audit-write-failed', event: row.event }));
  }
}

/** The most recent rows, newest first. */
export function readAudit(limit = 200, botId?: string): AuditRow[] {
  let raw = '';
  try {
    raw = fs.readFileSync(OPENBOT_AUDIT_FILE, 'utf8');
  } catch {
    return [];
  }
  const rows: AuditRow[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as AuditRow;
      if (botId && row.botId !== botId) continue;
      rows.push(row);
    } catch {
      // A torn last line (a write interrupted by a crash) is skipped rather
      // than making the whole trail unreadable.
    }
  }
  return rows.slice(-limit).reverse();
}

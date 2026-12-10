import { execFileSync } from 'child_process';

/**
 * Fills an empty `threads.name` in a Codex `state_<n>.sqlite` from the rename
 * log (`session_index.jsonl`).
 *
 * Codex's `thread/name/set` writes both stores, but a user's working session
 * was seen with the log naming the thread while `threads.name` stayed empty,
 * so Codex's own UI and anything else reading the database showed no name.
 *
 * The write is the statement Codex itself issues for a rename
 * (`UPDATE threads SET name = ? WHERE id = ?`), narrowed so it can only fill a
 * blank: it never inserts a row, never replaces an existing name and touches
 * no other column. A missing table or column, a locked database or any other
 * failure leaves the database as it was.
 */

export interface CodexThreadNameRepair {
  readonly id: string;
  readonly name: string;
}

const ID_PATTERN = /^[A-Za-z0-9-]{1,128}$/;
const MAX_NAME_LENGTH = 1_000;
const BUSY_TIMEOUT_MS = 5_000;

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function validRepairs(repairs: readonly CodexThreadNameRepair[]): CodexThreadNameRepair[] {
  return repairs.filter((repair) => ID_PATTERN.test(repair.id)
    && repair.name.trim().length > 0
    && repair.name.length <= MAX_NAME_LENGTH
    && !repair.name.includes('\0'));
}

/** The SQL script for `repairs`; exported for verification. */
export function codexThreadNameRepairSql(repairs: readonly CodexThreadNameRepair[]): string {
  const statements = validRepairs(repairs).map((repair) => (
    `UPDATE threads SET name = ${sqlString(repair.name.trim())} WHERE id = ${sqlString(repair.id)} AND (name IS NULL OR trim(name) = '');`
  ));
  return statements.length ? `BEGIN IMMEDIATE;\n${statements.join('\n')}\nCOMMIT;\nSELECT total_changes();\n` : '';
}

/**
 * Fill blank names; returns how many threads were updated, or null when the
 * database could not be written (the caller treats that as "try later").
 */
export function fillBlankCodexThreadNames(dbPath: string, repairs: readonly CodexThreadNameRepair[]): number | null {
  const sql = codexThreadNameRepairSql(repairs);
  if (!sql) return 0;
  try {
    const out = execFileSync('sqlite3', ['-cmd', `.timeout ${BUSY_TIMEOUT_MS}`, dbPath], {
      input: sql,
      encoding: 'utf8',
      timeout: BUSY_TIMEOUT_MS + 5_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const count = Number(out.trim().split('\n').pop());
    return Number.isFinite(count) ? count : 0;
  } catch (error) {
    console.warn('[codex-thread-names] could not fill blank thread names', {
      count: repairs.length,
      error: error instanceof Error ? error.message.split('\n')[0] : String(error),
    });
    return null;
  }
}

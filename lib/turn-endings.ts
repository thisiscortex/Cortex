import fs from 'fs';
import path from 'path';
import type { EngineKind } from './engines/types';
import { TURN_ENDINGS_FILE } from './paths';

/**
 * Durable record of which provider sessions a Cortex process is running a
 * turn for, and when that turn ended.
 *
 * Claude's "is a turn active?" answer is read from its own transcript, which
 * Cortex must never write to. When Cortex stops (or fails, or crashes during)
 * a turn before the CLI records a reply, that transcript is left "mid-turn"
 * and would read as an external client for the whole stale window. An ended
 * marker — or a running marker whose owning process is gone — lets readers
 * treat an untouched transcript as settled. It survives restarts and is shared
 * by every Cortex process using the same state directory.
 *
 * Best-effort by design: a read or write failure only falls back to the
 * ordinary transcript observation and never affects a running turn.
 */

// Only providers whose activity is observed from a transcript Cortex cannot
// annotate need a durable marker; Codex-family providers use their own claims.
const PERSISTED_PROVIDERS: Record<EngineKind, boolean> = {
  claude: true,
  codex: false,
  meta: false,
  local: false,
  antigravity: false,
  grok: false,
  kimi: false,
};

const MAX_RECORDS = 512;

type TurnRecord =
  | { readonly state: 'running'; readonly ownerPid: number; readonly since: number }
  | { readonly state: 'ended'; readonly endedAt: number };

let filePathOverride: string | null = null;
let cache: { filePath: string; mtimeMs: number; size: number; records: Map<string, TurnRecord> } | null = null;

function storePath(): string {
  return filePathOverride ?? TURN_ENDINGS_FILE;
}

function recordKey(provider: EngineKind, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

function validRecord(value: unknown): TurnRecord | null {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  if (record?.state === 'ended' && Number.isSafeInteger(record.endedAt)) {
    return { state: 'ended', endedAt: record.endedAt as number };
  }
  if (record?.state === 'running' && Number.isSafeInteger(record.ownerPid) && (record.ownerPid as number) > 0
    && Number.isSafeInteger(record.since)) {
    return { state: 'running', ownerPid: record.ownerPid as number, since: record.since as number };
  }
  return null;
}

function readRecords(): Map<string, TurnRecord> {
  const filePath = storePath();
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return new Map();
  }
  if (cache && cache.filePath === filePath && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.records;
  const records = new Map<string, TurnRecord>();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { version?: unknown; records?: unknown };
    if (parsed.version === 1 && parsed.records && typeof parsed.records === 'object') {
      for (const [key, value] of Object.entries(parsed.records as Record<string, unknown>)) {
        const record = validRecord(value);
        if (record && key.length <= 600) records.set(key, record);
      }
    }
  } catch {
    // A corrupt file only disables the residue shortcut until it is rewritten.
  }
  cache = { filePath, mtimeMs: stat.mtimeMs, size: stat.size, records };
  return records;
}

function writeRecords(records: Map<string, TurnRecord>): void {
  const filePath = storePath();
  // Insertion order is recency; keep the newest records.
  const kept = [...records.entries()].slice(-MAX_RECORDS);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, records: Object.fromEntries(kept) }), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    cache = null;
  } catch {
    // Best-effort; see the module comment.
  }
}

function updateRecord(provider: EngineKind, sessionId: string, record: TurnRecord): void {
  if (!PERSISTED_PROVIDERS[provider] || !sessionId) return;
  const records = new Map(readRecords());
  const key = recordKey(provider, sessionId);
  records.delete(key);
  records.set(key, record);
  writeRecords(records);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/** A Cortex turn in this process now owns this provider session. */
export function recordTurnRunning(provider: EngineKind, sessionId: string, now = Date.now()): void {
  updateRecord(provider, sessionId, { state: 'running', ownerPid: process.pid, since: now });
}

/** The Cortex turn for this provider session ended (done, stopped or failed). */
export function recordTurnEnded(provider: EngineKind, sessionId: string, endedAt = Date.now()): void {
  updateRecord(provider, sessionId, { state: 'ended', endedAt });
}

/**
 * When the last Cortex turn for this session ended, or null when unknown or
 * still running. A running marker whose owning process has exited (crash,
 * quit, restart) is converted to "ended now" once and persisted, so a later
 * external write to the transcript is still recognised as newer activity.
 * Callers must first rule out a live turn in this process (the turn-control
 * registry); a running marker owned by this process is then stale too.
 */
export function persistedTurnEndedAt(
  provider: EngineKind,
  sessionId: string,
  isAlive: (pid: number) => boolean = processAlive,
): number | null {
  if (!PERSISTED_PROVIDERS[provider] || !sessionId) return null;
  const record = readRecords().get(recordKey(provider, sessionId));
  if (!record) return null;
  if (record.state === 'ended') return record.endedAt;
  if (record.ownerPid !== process.pid && isAlive(record.ownerPid)) return null;
  const endedAt = Date.now();
  recordTurnEnded(provider, sessionId, endedAt);
  return endedAt;
}

export function __setTurnEndingsFileForTests(filePath: string | null): void {
  filePathOverride = filePath;
  cache = null;
}

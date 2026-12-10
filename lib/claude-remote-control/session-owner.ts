import fs from 'fs';
import path from 'path';
import { CLAUDE_LIVE_SESSIONS_DIR } from '../paths';

/**
 * Finds a running Claude Code process that already holds a session.
 *
 * Each interactive Claude Code process — a terminal `claude`, Claude Desktop,
 * a session spawned by the `claude remote-control` folder server — writes
 * `<pid>.json` with its `sessionId` to `~/.claude/sessions`. Resuming the same
 * session in a second process would give its transcript two writers, so the
 * per-session Remote Control switch refuses to start while one is alive.
 */

export interface ClaudeSessionOwner {
  pid: number;
  /** CLI `entrypoint`, e.g. `claude-desktop` or `cli`; null when not recorded. */
  entrypoint: string | null;
}

const MAX_ENTRIES = 256;

export function findClaudeSessionOwner(sessionId: string, dir = CLAUDE_LIVE_SESSIONS_DIR): ClaudeSessionOwner | null {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => /^\d+\.json$/.test(name)).slice(0, MAX_ENTRIES);
  } catch {
    return null;
  }
  for (const name of names) {
    const record = readRecord(path.join(dir, name));
    if (!record || record.sessionId !== sessionId) continue;
    if (record.pid === process.pid || !isAlive(record.pid)) continue;
    return { pid: record.pid, entrypoint: record.entrypoint };
  }
  return null;
}

function readRecord(file: string): { pid: number; sessionId: string; entrypoint: string | null } | null {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const pid = data.pid;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;
    if (typeof data.sessionId !== 'string') return null;
    return { pid, sessionId: data.sessionId, entrypoint: typeof data.entrypoint === 'string' ? data.entrypoint : null };
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

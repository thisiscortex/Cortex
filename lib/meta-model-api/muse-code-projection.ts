import fs from 'node:fs';
import path from 'node:path';
import { META_CODEX_SESSIONS_DIR } from '@/lib/paths';
import { MUSE_UUID } from './muse-code-subagent-events';

const ORIGINATOR = 'cortex-muse-code';

/**
 * Cortex's read-only projection of a Muse-owned session. Muse's retained log
 * remains the resume authority; this file lets the existing Meta transcript
 * reader and sidebar render the session without parsing Muse's private log.
 */
export function createMuseCodeProjection(sessionId: string, cwd: string): string {
  if (!MUSE_UUID.test(sessionId) || !path.isAbsolute(cwd)) throw new Error('Invalid Muse session identity.');
  const now = new Date();
  const stamp = now.toISOString();
  const directory = path.join(META_CODEX_SESSIONS_DIR,
    stamp.slice(0, 4), stamp.slice(5, 7), stamp.slice(8, 10));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `rollout-${stamp.replace(/:/g, '-')}-${sessionId}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({
    timestamp: stamp, type: 'session_meta',
    payload: { id: sessionId, session_id: sessionId, timestamp: stamp, cwd, originator: ORIGINATOR, source: 'muse_code' },
  })}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  return file;
}

export function isMuseCodeProjection(file: string | null | undefined): boolean {
  if (!file || !file.endsWith('.jsonl')) return false;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(4096);
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
      const first = buffer.subarray(0, bytes).toString('utf8').split('\n', 1)[0];
      const entry = JSON.parse(first);
      return entry?.type === 'session_meta' && entry.payload?.originator === ORIGINATOR;
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

export function appendMuseCodeProjection(file: string, type: string, payload: Record<string, unknown>): void {
  fs.appendFileSync(file, `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`, 'utf8');
}

/** Only Cortex writes these files. A quiet tool can hold the writer indefinitely. */
export function museProjectionWriterAlive(file: string): boolean | undefined {
  if (!isMuseCodeProjection(file)) return undefined;
  const lock = `${file}.writer`;
  try {
    const stat = fs.lstatSync(lock);
    if (!stat.isFile() || stat.size > 100) return true;
    const pid = Number(fs.readFileSync(lock, 'utf8').split(':')[0]);
    if (!Number.isSafeInteger(pid) || pid <= 0) return true;
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code !== 'ENOENT' && error?.code !== 'ESRCH';
  }
}

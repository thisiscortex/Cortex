import fs from 'node:fs';
import path from 'node:path';
import { rolloutFileIdentity, supersedesRolloutHead } from '@/lib/engines/codex-history-chain';
import type { CleanupSession } from './session-cleanup';

/** `<sessions>/YYYY/MM/DD/rollout-<stamp>-<thread uuid>[_<segment uuid>].jsonl[.zst]` */
const ROLLOUT = /^rollout-.*\.jsonl(?:\.zst)?$/;

async function walk(dir: string, out: string[]): Promise<void> {
  let entries: fs.Dirent[];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile() && ROLLOUT.test(entry.name)) out.push(full);
  }
}

/**
 * One entry per Codex thread: its newest rollout segment is the live file and
 * older segments count toward the thread's size and last activity. The slug and
 * sub-agent checks use the same readers the Codex engine uses, so a sub-agent
 * rollout is never listed on its own (it leaves with the session that spawned it).
 */
export async function listCodexSessionFiles(
  sessionsDir: string,
  readers: {
    slug: (file: string) => string | null;
    isSubagent: (file: string) => boolean;
  },
): Promise<CleanupSession[]> {
  const files: string[] = [];
  await walk(sessionsDir, files);
  const threads = new Map<string, { head: string; all: string[] }>();
  for (const file of files) {
    const identity = rolloutFileIdentity(file);
    if (!identity) continue;
    const entry = threads.get(identity.threadId);
    if (!entry) { threads.set(identity.threadId, { head: file, all: [file] }); continue; }
    entry.all.push(file);
    if (supersedesRolloutHead(identity, rolloutFileIdentity(entry.head)!)) entry.head = file;
  }
  const out: CleanupSession[] = [];
  for (const [sessionId, { head, all }] of threads) {
    if (readers.isSubagent(head)) continue;
    const slug = readers.slug(head);
    if (!slug) continue;
    let mtimeMs = 0;
    let fileBytes = 0;
    for (const file of all) {
      try {
        const stat = await fs.promises.lstat(file);
        mtimeMs = Math.max(mtimeMs, stat.mtimeMs);
        fileBytes += stat.size;
      } catch { /* removed while listing */ }
    }
    if (mtimeMs > 0) out.push({ slug, sessionId, file: head, mtimeMs, fileBytes });
  }
  return out;
}

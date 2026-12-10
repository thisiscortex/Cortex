import fs from 'node:fs';
import path from 'node:path';

import type { CleanupSession } from './session-cleanup';

export type ClaudeSessionFile = CleanupSession;

// A Claude session transcript is `<project slug>/<uuid>.jsonl`. Sub-agent and
// other helper files in the same folder do not match and are never listed.
const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

/** Lists the Claude session transcripts below one projects folder. Unreadable folders are skipped. */
export async function listClaudeSessionFiles(projectsDir: string): Promise<ClaudeSessionFile[]> {
  const out: ClaudeSessionFile[] = [];
  let slugs: fs.Dirent[];
  try { slugs = await fs.promises.readdir(projectsDir, { withFileTypes: true }); } catch { return out; }
  for (const slug of slugs) {
    if (!slug.isDirectory()) continue;
    const dir = path.join(projectsDir, slug.name);
    let files: fs.Dirent[];
    try { files = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of files) {
      const match = entry.isFile() ? SESSION_FILE.exec(entry.name) : null;
      if (!match) continue;
      const file = path.join(dir, entry.name);
      try {
        const stat = await fs.promises.lstat(file);
        out.push({ slug: slug.name, sessionId: match[1], file, mtimeMs: stat.mtimeMs, fileBytes: stat.size });
      } catch { /* removed while listing */ }
    }
  }
  return out;
}

/** Session ids a running Claude Code process holds, from its `<pid>.json` records. */
export function liveClaudeSessionIds(liveDir: string): Set<string> {
  const ids = new Set<string>();
  let names: string[];
  try { names = fs.readdirSync(liveDir); } catch { return ids; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const record = JSON.parse(fs.readFileSync(path.join(liveDir, name), 'utf8')) as { pid?: unknown; sessionId?: unknown };
      if (typeof record.sessionId !== 'string' || typeof record.pid !== 'number') continue;
      try { process.kill(record.pid, 0); ids.add(record.sessionId); } catch (error) {
        // EPERM means the process exists but is not ours: still alive.
        if ((error as { code?: string }).code === 'EPERM') ids.add(record.sessionId);
      }
    } catch { /* unreadable or malformed record */ }
  }
  return ids;
}

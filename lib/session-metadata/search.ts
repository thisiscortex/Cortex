import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexThreadMetadata } from '@/lib/engines/codex-thread-names';
import { SESSION_METADATA_DIR } from '@/lib/paths';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import { normalizeSessionCwd, sessionCwdKey } from './path';

const SEARCH_BUDGET_MS = 1_500;
const SEARCH_MAX_DIRECTORIES = 20_000;
const SEARCH_DEPTH = 3;
const SEARCH_ANCESTORS = 4;
const SEARCH_RETRY_MS = 60_000;
const SKIPPED_NAMES = new Set(['node_modules', 'Library', 'AppData', '$Recycle.Bin', 'System Volume Information', 'Windows', 'Program Files', 'Program Files (x86)', 'ProgramData']);
const failedSearches = new Map<string, number>();

function knownDirectories(root?: string): string[] {
  const dirs: string[] = [];
  const base = root || SESSION_METADATA_DIR;
  const readJson = (file: string) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  for (const [folder, fields] of [[path.join(base, 'directories'), ['current', 'original']], [base, ['cwd']]] as const) {
    let names: string[] = [];
    try { names = fs.readdirSync(folder).filter((name) => name.endsWith('.json')); } catch { continue; }
    for (const name of names) {
      const value = readJson(path.join(folder, name));
      for (const field of fields) if (typeof value?.[field] === 'string') dirs.push(value[field]);
    }
  }
  for (const provider of ['codex', 'meta', 'local'] as const) {
    try {
      for (const thread of codexThreadMetadata(path.dirname(sessionCatalogProviderHome(provider))).values()) {
        if (thread.cwd) dirs.push(thread.cwd);
      }
    } catch { /* Provider not installed. */ }
  }
  return dirs;
}

/**
 * Directories matching `matches`: first every folder Cortex or Codex already
 * knows, then a walk of up to three levels below each of up to four ancestors of
 * `near` (stopping at home). Bounded in time and size; a miss is not retried for
 * a minute under the same `cacheKey`. Needs no OS lookup, so it works everywhere.
 */
export function searchNearbyDirectories(
  near: string,
  matches: (dir: string) => boolean,
  options: { readonly root?: string; readonly cacheKey: string },
): string[] {
  const failedAt = failedSearches.get(options.cacheKey);
  if (failedAt && Date.now() - failedAt < SEARCH_RETRY_MS) return [];
  const deadline = Date.now() + SEARCH_BUDGET_MS;
  const nearKey = sessionCwdKey(near);
  const checked = new Set<string>();
  const walked = new Set<string>();
  const found = new Map<string, string>();
  const check = (candidate: string) => {
    const dir = normalizeSessionCwd(candidate);
    if (!dir) return;
    const key = sessionCwdKey(dir);
    if (key === nearKey || checked.has(key)) return;
    checked.add(key);
    if (matches(dir)) found.set(key, dir);
  };
  for (const dir of knownDirectories(options.root)) check(dir);

  const home = normalizeSessionCwd(os.homedir());
  let ancestor = path.dirname(near);
  for (let level = 0; level < SEARCH_ANCESTORS && Date.now() < deadline && walked.size < SEARCH_MAX_DIRECTORIES; level++) {
    if (path.parse(ancestor).root === ancestor) break;
    const queue: Array<{ dir: string; depth: number }> = [{ dir: ancestor, depth: 0 }];
    for (let index = 0; index < queue.length && Date.now() < deadline && walked.size < SEARCH_MAX_DIRECTORIES; index++) {
      const { dir, depth } = queue[index];
      // A subtree already walked from a closer ancestor is not walked again.
      const key = sessionCwdKey(dir);
      if (walked.has(key)) continue;
      walked.add(key);
      check(dir);
      if (depth >= SEARCH_DEPTH) continue;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || SKIPPED_NAMES.has(entry.name)) continue;
        queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      }
    }
    if (home && sessionCwdKey(ancestor) === sessionCwdKey(home)) break;
    ancestor = path.dirname(ancestor);
  }
  const result = [...found.values()];
  if (!result.length) {
    if (failedSearches.size >= 256) failedSearches.delete(failedSearches.keys().next().value!);
    failedSearches.set(options.cacheKey, Date.now());
  }
  return result;
}

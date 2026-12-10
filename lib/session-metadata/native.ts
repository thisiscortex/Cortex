import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cwdForAntigravitySession } from '@/lib/antigravity-store';
import { codexThreadMetadata } from '@/lib/engines/codex-thread-names';
import type { EngineKind } from '@/lib/engines/types';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import { normalizeSessionCwd } from './path';
import { antigravityDatabaseCwd } from './antigravity';

const jsonCache = new Map<string, { signature: string; value: any }>();

function json(file: string): any {
  try {
    const leaf = fs.lstatSync(file);
    if (!leaf.isFile() || leaf.isSymbolicLink()) return null;
    const signature = `${leaf.dev}:${leaf.ino}:${leaf.size}:${leaf.mtimeMs}:${leaf.ctimeMs}`;
    const cached = jsonCache.get(file);
    if (cached?.signature === signature) return cached.value;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (jsonCache.size >= 256) jsonCache.delete(jsonCache.keys().next().value!);
    jsonCache.set(file, { signature, value });
    return value;
  } catch { return null; }
}

/** Resolve provider-owned metadata only; transcript scanning is a later tier. */
export function nativeSessionCwd(provider: EngineKind, slug: string, sessionId: string, transcript?: string | null): string | null {
  const home = sessionCatalogProviderHome(provider);
  switch (provider) {
    case 'claude': {
      if (!/^[A-Za-z0-9_-]+$/.test(slug)) return null;
      const index = json(path.join(home, slug, 'sessions-index.json'));
      const entry = Array.isArray(index?.entries) ? index.entries.find((item: any) => item.sessionId === sessionId) : null;
      return normalizeSessionCwd(entry?.projectPath) || normalizeSessionCwd(entry?.cwd);
    }
    case 'codex':
    case 'meta':
    case 'local':
      return normalizeSessionCwd(codexThreadMetadata(path.dirname(home)).get(sessionId)?.cwd);
    case 'antigravity': {
      if (sessionId.startsWith('import:')) return (transcript ? antigravityDatabaseCwd(transcript) : null) || normalizeSessionCwd(cwdForAntigravitySession(sessionId));
      const cache = json(path.join(path.dirname(home), 'cache', 'last_conversations.json'));
      for (const [cwd, id] of Object.entries(cache || {})) if (id === sessionId) return normalizeSessionCwd(cwd);
      return /^[A-Za-z0-9_-]+$/.test(sessionId) ? antigravityDatabaseCwd(path.join(home, `${sessionId}.db`)) : null;
    }
    case 'grok':
      return transcript ? normalizeSessionCwd(json(path.join(path.dirname(transcript), 'summary.json'))?.info?.cwd) : null;
    case 'kimi': {
      if (!transcript) return null;
      const workspace = path.basename(path.dirname(path.dirname(transcript)));
      const metadata = json(path.join(path.dirname(home), 'kimi.json'));
      for (const entry of Array.isArray(metadata?.work_dirs) ? metadata.work_dirs : []) {
        if (typeof entry.path !== 'string') continue;
        // Hash the provider's original string before normalizing its separators.
        const hash = createHash('md5').update(entry.path, 'utf8').digest('hex');
        if (workspace === hash || workspace === `${entry.kaos}_${hash}`) return normalizeSessionCwd(entry.path);
      }
      return null;
    }
  }
}

const filesCache = new Map<string, { at: number; files: string[] }>();

/** Fallback for exact-session callers without an engine's own file locator. */
export function providerTranscriptPaths(provider: EngineKind, slug: string, sessionId: string, preferred?: string | null): string[] {
  const home = sessionCatalogProviderHome(provider);
  if (provider === 'claude') {
    if (!/^[A-Za-z0-9_-]+$/.test(slug) || !/^[A-Za-z0-9_-]+$/.test(sessionId)) return [];
    return [preferred || path.join(home, slug, `${sessionId}.jsonl`)];
  }
  if (provider === 'antigravity') {
    if (sessionId.startsWith('import:')) return preferred ? [preferred] : [];
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return [];
    const logs = path.join(path.dirname(home), 'brain', sessionId, '.system_generated', 'logs');
    return [path.join(logs, 'transcript.jsonl'), path.join(logs, 'transcript_full.jsonl')];
  }
  if (preferred) return [preferred];
  const cached = filesCache.get(home);
  let files = cached && Date.now() - cached.at < 2_000 ? cached.files : null;
  if (!files) {
    files = [];
    const walk = (directory: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && /\.jsonl(?:\.zst)?$/.test(entry.name)) files!.push(full);
      }
    };
    walk(home);
    filesCache.set(home, { at: Date.now(), files });
  }
  return files.filter((file) => provider === 'grok' || provider === 'kimi'
    ? path.basename(path.dirname(file)) === sessionId
    : path.basename(file).endsWith(`-${sessionId}.jsonl`) || path.basename(file).endsWith(`-${sessionId}.jsonl.zst`));
}

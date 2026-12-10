import fs from 'node:fs';
import { getEngine } from '@/lib/engines';
import type { Engine } from '@/lib/engines/types';
import { GROK_CLI_HOME, GROK_CLI_SESSIONS_DIR, KIMI_CLI_SESSIONS_DIR, LOCAL_CODEX_SESSIONS_DIR, META_CODEX_SESSIONS_DIR } from '@/lib/paths';
import { isMuseCodeProjection } from '@/lib/meta-model-api/muse-code-projection';
import { deleteProviderSession } from '@/lib/session-delete';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import path from 'node:path';
import { previewCleanup, runCleanup, type CleanupDeps, type CleanupSession } from './session-cleanup';
import type { CleanupProvider, CleanupWindowDays } from './types';
import { measureDirectory } from './walker';

/**
 * Inactive-session cleanup for the providers that go through the engine
 * interface (Meta, Local, Grok, Kimi): sessions come from the engine's own
 * listing, sizes from its session artifacts, and removal from its
 * `deleteSession`. Nothing here knows a provider's on-disk layout.
 */
export type EngineCleanupProvider = Exclude<CleanupProvider, 'claude' | 'codex'>;

const SESSION_DIR: Record<EngineCleanupProvider, string> = {
  meta: META_CODEX_SESSIONS_DIR,
  local: LOCAL_CODEX_SESSIONS_DIR,
  grok: GROK_CLI_SESSIONS_DIR,
  kimi: KIMI_CLI_SESSIONS_DIR,
};

function collectStrings(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') into.add(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, into);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) collectStrings(item, into);
}

/** Sessions the provider CLI says it has open right now (Grok keeps a list). */
function liveSessionIds(provider: EngineCleanupProvider): Set<string> {
  const live = new Set<string>();
  if (provider !== 'grok') return live;
  try { collectStrings(JSON.parse(fs.readFileSync(path.join(GROK_CLI_HOME, 'active_sessions.json'), 'utf8')), live); } catch { /* none open */ }
  return live;
}

async function artifactBytes(engine: Engine, session: CleanupSession): Promise<number> {
  const paths = engine.getSessionArtifactPaths?.(session.slug, session.sessionId) ?? [session.file];
  const seen = new Set<string>();
  let total = 0;
  for (const target of paths) total += (await measureDirectory(target, { seenLinks: seen })).bytes;
  return total;
}

export function defaultEngineCleanupDeps(provider: EngineCleanupProvider, engine: Engine = getEngine(provider)): CleanupDeps {
  const titles = new Map<string, string>();
  return {
    provider,
    now: Date.now,
    projectsDir: SESSION_DIR[provider],
    liveDir: SESSION_DIR[provider],
    list: async () => {
      const sessions: CleanupSession[] = [];
      for (const project of engine.listProjects()) {
        for (const session of project.sessions) {
          const file = engine.getSessionFilePath?.(project.slug, session.sessionId);
          // Without a transcript file there is nothing to re-check at delete time, so it is never offered.
          if (!file) continue;
          // Muse Code logs belong to Muse Code; Cortex cannot delete them.
          if (provider === 'meta' && isMuseCodeProjection(file)) continue;
          titles.set(session.sessionId, session.title);
          sessions.push({ slug: project.slug, sessionId: session.sessionId, file, mtimeMs: session.mtime, fileBytes: 0 });
        }
      }
      return sessions;
    },
    live: () => liveSessionIds(provider),
    hasActiveTurn: (sessionId) => hasActiveTurnForSession(provider, sessionId),
    sessionBytes: (session) => artifactBytes(engine, session),
    title: (session) => titles.get(session.sessionId) || `${session.sessionId.slice(0, 8)}…`,
    remove: async (session) => { await deleteProviderSession({ engine, provider, slug: session.slug, sessionId: session.sessionId }); },
  };
}

export const previewEngineCleanup = (provider: EngineCleanupProvider, days: CleanupWindowDays, deps: CleanupDeps = defaultEngineCleanupDeps(provider)) => previewCleanup(days, deps);
export const runEngineCleanup = (provider: EngineCleanupProvider, token: string, deps: CleanupDeps = defaultEngineCleanupDeps(provider), signal?: AbortSignal) => runCleanup(token, deps, signal);

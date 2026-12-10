import { getEngine } from '@/lib/engines';
import { codexSessionSlugFromRolloutFile, codexSubagentSessionInfoFromRolloutFile } from '@/lib/engines/codex';
import { heldCodexThreadIds } from '@/lib/engines/codex-held-threads';
import { codexThreadNames } from '@/lib/engines/codex-thread-names';
import { CODEX_HOME_DIR, CODEX_SESSIONS_DIR } from '@/lib/paths';
import { deleteProviderSession } from '@/lib/session-delete';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { listCodexSessionFiles } from './codex-sessions';
import { previewCleanup, runCleanup, type CleanupDeps } from './session-cleanup';
import type { CleanupWindowDays } from './types';

/**
 * Codex sessions: rollout files under CODEX_SESSIONS_DIR. Removal goes through
 * the Codex engine, which also takes the thread's history segments and
 * sub-agent rollouts; the Codex CLI's own databases and plugins are not touched.
 */
export function defaultCodexCleanupDeps(): CleanupDeps {
  return {
    provider: 'codex',
    now: Date.now,
    projectsDir: CODEX_SESSIONS_DIR,
    liveDir: CODEX_HOME_DIR,
    list: (dir) => listCodexSessionFiles(dir, {
      slug: codexSessionSlugFromRolloutFile,
      isSubagent: (file) => codexSubagentSessionInfoFromRolloutFile(file) !== null,
    }),
    // Threads Cortex holds open in a resident Codex app-server.
    live: () => new Set(heldCodexThreadIds().map((id) => id.toLowerCase())),
    hasActiveTurn: (sessionId) => hasActiveTurnForSession('codex', sessionId),
    // The listing already sums the thread's rollout and history segments.
    sessionBytes: async (s) => s.fileBytes,
    title: (s) => codexThreadNames(CODEX_HOME_DIR).get(s.sessionId) || `${s.sessionId.slice(0, 8)}…`,
    remove: async (s) => { await deleteProviderSession({ engine: getEngine('codex'), provider: 'codex', slug: s.slug, sessionId: s.sessionId }); },
  };
}

export const previewCodexCleanup = (days: CleanupWindowDays, deps: CleanupDeps = defaultCodexCleanupDeps()) => previewCleanup(days, deps);
export const runCodexCleanup = (token: string, deps: CleanupDeps = defaultCodexCleanupDeps(), signal?: AbortSignal) => runCleanup(token, deps, signal);

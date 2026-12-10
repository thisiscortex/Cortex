import path from 'node:path';
import { getEngine } from '@/lib/engines';
import { CLAUDE_LIVE_SESSIONS_DIR, PROJECTS_DIR } from '@/lib/paths';
import { deleteProviderSession } from '@/lib/session-delete';
import { readSessionTitle } from '@/lib/sessions';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { listClaudeSessionFiles, liveClaudeSessionIds } from './claude-sessions';
import { previewCleanup, runCleanup, type CleanupDeps } from './session-cleanup';
import type { CleanupWindowDays } from './types';
import { measureDirectory } from './walker';

export {
  CleanupBusyError,
  CleanupPreviewExpiredError,
  isCleanupWindow,
  type CleanupDeps,
} from './session-cleanup';

/** Claude sessions: `<projects>/<slug>/<uuid>.jsonl` plus an artifact folder named for the session. */
export function defaultCleanupDeps(): CleanupDeps {
  return {
    provider: 'claude',
    now: Date.now,
    projectsDir: PROJECTS_DIR,
    liveDir: CLAUDE_LIVE_SESSIONS_DIR,
    list: listClaudeSessionFiles,
    live: liveClaudeSessionIds,
    hasActiveTurn: (sessionId) => hasActiveTurnForSession('claude', sessionId),
    sessionBytes: async (s) => s.fileBytes + (await measureDirectory(path.join(path.dirname(s.file), s.sessionId))).bytes,
    title: (s) => readSessionTitle(s.file) || `${s.sessionId.slice(0, 8)}…`,
    remove: async (s) => { await deleteProviderSession({ engine: getEngine('claude'), provider: 'claude', slug: s.slug, sessionId: s.sessionId }); },
  };
}

export const previewClaudeCleanup = (days: CleanupWindowDays, deps: CleanupDeps = defaultCleanupDeps()) => previewCleanup(days, deps);
export const runClaudeCleanup = (token: string, deps: CleanupDeps = defaultCleanupDeps(), signal?: AbortSignal) => runCleanup(token, deps, signal);

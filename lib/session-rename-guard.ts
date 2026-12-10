import { ENGINE_DISPLAY_NAMES } from '@/lib/engine-display-names';
import { resolveCachedSessionSummary } from '@/lib/engines/session-directory';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { PERSISTED_ACTIVE_TURN_PROVIDERS } from '@/lib/session-activity-policy';
import { hasActiveTurnForSessions } from '@/lib/turn-control-registry';

export function sessionRenameResetError(provider: EngineKind): Error & { status: number } {
  return Object.assign(new Error(`${ENGINE_DISPLAY_NAMES[provider]} sessions cannot be reset to the generated title.`), { status: 400 });
}

export function assertSessionCanRename(input: {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  engine: Engine;
  resolveSummary?: typeof resolveCachedSessionSummary;
  hasActive?: typeof hasActiveTurnForSessions;
}): void {
  const cached = (input.resolveSummary ?? resolveCachedSessionSummary)(input.provider, input.slug, input.sessionId);
  let persistedActive = false;
  // A null summary means "not provable from cache" (never parsed in this
  // process, file changed since, unverified thread index), not "missing".
  // Only the full read decides that a session does not exist.
  if (cached.supported && cached.summary) {
    persistedActive = cached.summary.activeTurn === true;
  } else {
    try {
      const session = input.engine.readSession(input.slug, input.sessionId);
      persistedActive = session.activeTurn === true;
    } catch (error) {
      throw Object.assign(error instanceof Error ? error : new Error('Session not found.'), { status: 404 });
    }
  }
  const liveActive = (input.hasActive ?? hasActiveTurnForSessions)(input.provider, new Set([input.sessionId]));
  if (liveActive || (PERSISTED_ACTIVE_TURN_PROVIDERS[input.provider] && persistedActive)) {
    throw Object.assign(new Error('Stop the session before renaming it.'), { status: 409 });
  }
}

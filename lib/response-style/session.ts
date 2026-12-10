import { getEngine } from '@/lib/engines';
import { codexSessionSlug } from '@/lib/engines/codex';
import type { EngineKind } from '@/lib/engines/types';

/** Proves that the provider-owned session belongs to the requested project slug. */
export function assertCanonicalResponseStyleSession(provider: EngineKind, slug: string, sessionId: string): void {
  if (provider === 'codex' && codexSessionSlug(sessionId) !== slug) {
    throw Object.assign(new Error('Session does not belong to this project.'), { status: 404 });
  }
  getEngine(provider).readSession(slug, sessionId);
}

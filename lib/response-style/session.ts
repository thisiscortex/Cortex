import { getEngine } from '@/lib/engines';
import { codexSessionMatchesSlug } from '@/lib/engines/codex';
import type { EngineKind } from '@/lib/engines/types';

/** Proves that the provider-owned session belongs to the requested project slug. */
export function assertCanonicalResponseStyleSession(provider: EngineKind, slug: string, sessionId: string): void {
  if (provider === 'codex') {
    // The catalog may intentionally retain the immutable create/resume
    // directory while a long-lived thread later runs from another cwd. Reuse
    // the transcript ownership proof so all session controls accept the same
    // validated catalog aliases.
    if (!codexSessionMatchesSlug(slug, sessionId)) {
      throw Object.assign(new Error('Session does not belong to this project.'), { status: 404 });
    }
    return;
  }
  getEngine(provider).readSession(slug, sessionId);
}

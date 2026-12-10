import type { EngineKind } from '@/lib/engines/types';
import type { InstalledAppSourceContextValue } from '../installed-apps/types';
import type { Source } from '../ChatView';
import { isAgentCliSource } from './providerInfo';

type SessionIds = { slug: string; sessionId: string };

function validIds(value: SessionIds | null | undefined): value is SessionIds {
  return !!value && typeof value.slug === 'string' && value.slug.length > 0
    && typeof value.sessionId === 'string' && value.sessionId.length > 0;
}

/**
 * Resolve only Cortex-owned provider session identity. Fresh drafts receive
 * `identifiedDraftIds` from the provider's `session_identified` event before
 * their canonical send URL is adopted; neither voice state nor transcript text
 * is provenance.
 */
export function installedAppSourceForSession(
  source: Source,
  provider: EngineKind | null | undefined,
  activeSessionIds: SessionIds | null | undefined,
  identifiedDraftIds: SessionIds | null | undefined,
): InstalledAppSourceContextValue | null {
  if (!provider || !isAgentCliSource(source)) return null;
  const ids = validIds(activeSessionIds)
    ? activeSessionIds
    : validIds(identifiedDraftIds) ? identifiedDraftIds : null;
  return ids ? { provider, slug: ids.slug, sessionId: ids.sessionId } : null;
}

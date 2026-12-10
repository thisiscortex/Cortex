import { useCallback } from 'react';
import { localSessionReadOnly } from '../localSessionReadOnly';
import { requestSessionRename, type SessionNameChangedHandler } from '../sessionRename';
import type { Provider } from '../types';
import type { Project } from '@/lib/types';

interface ActiveSessionRenameInput {
  provider: Provider | undefined;
  /** Conversation key of the open chat. */
  activeKey: string | null | undefined;
  ids: { slug: string; sessionId: string } | null;
  projects: readonly Project[];
  displayedTitle: string;
  onNameChanged: SessionNameChangedHandler;
  onCatalogRefreshNeeded: () => void;
}

/** Rename handler for the open chat's header title, or undefined when it cannot be renamed. */
export function useActiveSessionRename({
  provider, activeKey, ids, projects, displayedTitle, onNameChanged, onCatalogRefreshNeeded,
}: ActiveSessionRenameInput): ((name: string) => Promise<void>) | undefined {
  const slug = ids?.slug;
  const sessionId = ids?.sessionId;
  const session = sessionId ? projects.flatMap((project) => project.sessions).find((row) => row.sessionId === sessionId) : undefined;
  const derivedTitle = session ? session.derivedTitle ?? session.title : displayedTitle;
  const readOnly = provider ? localSessionReadOnly(provider) : false;
  const blocked = !provider || !activeKey || !slug || !sessionId || !session
    || (typeof readOnly === 'function' ? readOnly(session) : readOnly);

  const rename = useCallback(async (name: string) => {
    if (!provider || !activeKey || !slug || !sessionId) return;
    await requestSessionRename({
      provider, key: activeKey, slug, sessionId,
      previousTitle: displayedTitle, derivedTitle, name,
      onNameChanged, onCatalogRefreshNeeded,
    });
  }, [activeKey, derivedTitle, displayedTitle, onCatalogRefreshNeeded, onNameChanged, provider, sessionId, slug]);

  return blocked ? undefined : rename;
}

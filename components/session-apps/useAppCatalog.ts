'use client';

// Which mini apps exist, for the session toolbar. With Cortex Builder installed
// that is Builder's list (generated, adopted and installed apps) and its choice
// of chat; without it, the apps installed with "Install as app".

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMiniApps, type MiniAppChat, type MiniAppSummary } from '../cortex-builder/mini-app/useMiniApps';
import { installedAppsBridge } from '../installed-apps/bridge';
import { useMiniAppAgentChanges } from '../installed-apps/miniAppAgentEvents';
import type { InstalledAppListItem } from '../installed-apps/types';

function summary(record: InstalledAppListItem): MiniAppSummary {
  const entry = record.source.path;
  return {
    key: `app:${record.id}`, kind: 'installed', name: record.title, path: entry.replace(/[\\/][^\\/]*$/, ''),
    entry, idea: '', installedAppId: record.id, updatedAt: record.updatedAt,
  };
}

export function useAppCatalog(builderInstalled: boolean) {
  const builder = useMiniApps(builderInstalled);
  const [records, setRecords] = useState<InstalledAppListItem[]>([]);

  const refreshInstalled = useCallback(async () => {
    try { setRecords((await installedAppsBridge()?.list())?.apps ?? []); } catch { /* the list stays as it was */ }
  }, []);
  useEffect(() => { if (!builderInstalled) void refreshInstalled(); }, [builderInstalled, refreshInstalled]);
  useMiniAppAgentChanges(() => { void refreshInstalled(); }, !builderInstalled);
  const installedApps = useMemo(() => records.map(summary), [records]);

  const resolveInstalledChat = useCallback(async (key: string): Promise<MiniAppChat | null> => {
    const record = records.find((entry) => `app:${entry.id}` === key);
    if (!record?.sourceConversationAvailable) return null;
    const { provider, slug, sessionId } = record.source;
    // A deleted authoring session starts a new chat instead of opening an error.
    try {
      const response = await fetch(`/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}?provider=${provider}`, { cache: 'no-store' });
      void response.body?.cancel();
      if (!response.ok) return null;
    } catch { return null; }
    return { provider, slug, sessionId, title: record.title };
  }, [records]);

  return {
    apps: builderInstalled ? builder.apps : installedApps,
    refresh: builderInstalled ? builder.refresh : refreshInstalled,
    /** The latest chat of one app, or null when a new one should start in its folder. */
    resolveChat: builderInstalled ? builder.resolveChat : resolveInstalledChat,
    /** Builder's "new mini app" project; only with Builder installed. */
    createProject: builder.create,
  };
}

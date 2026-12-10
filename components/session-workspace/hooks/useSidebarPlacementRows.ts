'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Project, ProjectSession } from '@/lib/types';
import type { EngineKind } from '@/lib/engines/types';
import type { SidebarFolderState } from '../sidebarFolders';

interface ResolvedRow { slug: string; session: ProjectSession }

/** Resolve moved rows outside a source's five-row page without changing cursors. */
export function useSidebarPlacementRows(provider: EngineKind, projects: Project[] | null, state: SidebarFolderState, enabled: boolean, refreshKey?: string | null) {
  const refs = useMemo(() => {
    if (!enabled || !projects) return [];
    const native = new Map(projects.map(project => [project.slug, new Set(project.sessions.map(session => session.sessionId))]));
    const targets = new Set([...native.keys(), ...state.folders.map(folder => folder.id)]);
    return state.placements.filter(item => native.has(item.slug) && !native.get(item.slug)!.has(item.sessionId) && (targets.has(item.folderId) || item.folderCwd))
      .map(({ slug, sessionId }) => ({ slug, sessionId }));
  }, [enabled, projects, state]);
  const requestKey = JSON.stringify([provider, refs, refreshKey]);
  const [resolved, setResolved] = useState<{ key: string; rows: ResolvedRow[] }>({ key: '', rows: [] });
  useEffect(() => {
    if (!refs.length) return;
    const controller = new AbortController();
    void (async () => {
      const rows: ResolvedRow[] = [];
      const wanted = new Set(refs.map(ref => `${ref.slug}\0${ref.sessionId}`));
      try {
        for (let offset = 0; offset < refs.length; offset += 200) {
          const response = await fetch('/api/session-catalog/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ provider, refs: refs.slice(offset, offset + 200) }), signal: controller.signal });
          const data = await response.json();
          if (!response.ok || !Array.isArray(data.rows)) return;
          for (const row of data.rows) {
            if (row?.provider !== provider || typeof row.slug !== 'string' || typeof row.sessionId !== 'string'
              || !wanted.has(`${row.slug}\0${row.sessionId}`) || typeof row.title !== 'string' || !Number.isFinite(row.updatedAt)) continue;
            rows.push({ slug: row.slug, session: { sessionId: row.sessionId, title: row.title, mtime: row.updatedAt,
              ...(typeof row.derivedTitle === 'string' ? { derivedTitle: row.derivedTitle } : {}),
              ...(typeof row.contactName === 'string' ? { contactName: row.contactName } : {}) } });
          }
        }
        if (!controller.signal.aborted) setResolved({ key: requestKey, rows });
      } catch { /* Optional overlay; locked/missing/unavailable rows stay hidden. */ }
    })();
    return () => controller.abort();
    // The serialized identity avoids restarting for unrelated catalog refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);
  return useMemo(() => {
    if (!projects || resolved.key !== requestKey || !resolved.rows.length) return projects;
    const extras = new Map<string, ProjectSession[]>();
    for (const row of resolved.rows) extras.set(row.slug, [...(extras.get(row.slug) || []), row.session]);
    return projects.map(project => {
      const sessions = extras.get(project.slug);
      return sessions ? { ...project, sessions: [...project.sessions, ...sessions] } : project;
    });
  }, [projects, requestKey, resolved]);
}

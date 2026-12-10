'use client';

// The folders Cortex Builder knows as mini app projects, for the sidebar's
// Builder badge. A chat can write a mini app in any folder, so the badge cannot
// rely on ~/Documents/Cortex Mini Apps: the sidebar asks Builder which folders
// it lists. One shared read serves every project row.

import { useEffect, useSyncExternalStore } from 'react';
import { projectSlugForCwd } from '@/lib/project-label';
import { sessionAppParent } from '@/lib/installed-apps/session-apps-dir';

const HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };

/** The agent session that wrote a mini app, and the HTML entry it wrote. */
export interface MiniAppOrigin { provider: string; slug: string; sessionId: string; path: string }
interface Known { paths: ReadonlySet<string>; slugs: ReadonlySet<string>; origins: ReadonlyMap<string, MiniAppOrigin> }
const EMPTY: Known = { paths: new Set(), slugs: new Set(), origins: new Map() };
let known: Known = EMPTY;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/, '');

export async function refreshMiniAppProjects(): Promise<void> {
  inflight ||= (async () => {
    try {
      const res = await fetch('/api/builder/miniapps', { headers: HEADERS, cache: 'no-store' });
      if (!res.ok) return;
      const { sources } = await res.json() as { sources: { path: string; origin?: MiniAppOrigin | null }[] };
      // A folder whose conversations made apps leads to them too.
      const folders = sources.flatMap((source) => [source.path, sessionAppParent(source.path) ?? []].flat());
      known = {
        paths: new Set(folders.map(normalize)),
        slugs: new Set(folders.map((folder) => projectSlugForCwd(folder))),
        origins: new Map(sources.flatMap((source) => source.origin ? [[normalize(source.path), source.origin] as const] : [])),
      };
      listeners.forEach((listener) => listener());
    } catch { /* the badge simply stays as it was */ } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Tells Builder a chat wrote a mini app in `dir`, so it becomes a target and gets the badge. */
export async function adoptMiniAppProject(dir: string, origin?: MiniAppOrigin): Promise<void> {
  try {
    const res = await fetch('/api/builder/miniapps', { method: 'POST', headers: HEADERS, body: JSON.stringify({ action: 'adopt', path: dir, origin }) });
    if (res.ok) await refreshMiniAppProjects();
  } catch { /* adopting is a convenience */ }
}

/** Whether a sidebar project (by slug, or by its folder path) is a known mini app folder. */
export function useIsMiniAppProject(enabled: boolean, slug: string, folderPath?: string): boolean {
  const snapshot = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => known,
    () => EMPTY,
  );
  useEffect(() => { if (enabled && snapshot === EMPTY) void refreshMiniAppProjects(); }, [enabled, snapshot]);
  if (!enabled) return false;
  return snapshot.slugs.has(slug) || (folderPath ? snapshot.paths.has(normalize(folderPath)) : false);
}

/** The session that wrote the mini app in `cwd`, for a new chat in that folder to inspect through. */
export function useMiniAppOrigin(enabled: boolean, cwd: string | undefined): MiniAppOrigin | null {
  const snapshot = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => known,
    () => EMPTY,
  );
  useEffect(() => { if (enabled && cwd) void refreshMiniAppProjects(); }, [enabled, cwd]);
  return enabled && cwd ? snapshot.origins.get(normalize(cwd)) ?? null : null;
}

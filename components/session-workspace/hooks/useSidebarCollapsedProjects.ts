'use client';

import { useCallback, useSyncExternalStore, type SetStateAction } from 'react';
import type { EngineKind } from '@/lib/engines/types';

const KEY = 'cortex.sidebar-collapsed-projects';
// Slugs of folders nobody sees any more stay until evicted, oldest first.
const MAX_SLUGS_PER_PROVIDER = 2000;

type CollapsedStore = Readonly<Partial<Record<EngineKind, ReadonlySet<string>>>>;
const EMPTY: CollapsedStore = {};
let store: CollapsedStore | null = null;
const listeners = new Set<() => void>();

function parse(raw: string | null): CollapsedStore {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as { version?: unknown; providers?: unknown };
    if (value?.version !== 1 || !value.providers || typeof value.providers !== 'object') return EMPTY;
    const next: Partial<Record<EngineKind, ReadonlySet<string>>> = {};
    for (const [provider, slugs] of Object.entries(value.providers)) {
      if (Array.isArray(slugs)) next[provider as EngineKind] = new Set(slugs.filter((slug): slug is string => typeof slug === 'string'));
    }
    return next;
  } catch {
    return EMPTY;
  }
}
// Memory is the live copy, so a toggle still works when storage is unavailable.
function read(): CollapsedStore {
  if (store) return store;
  try { store = parse(localStorage.getItem(KEY)); } catch { store = EMPTY; }
  return store;
}
function onStorage(event: StorageEvent) {
  if (event.key !== KEY && event.key !== null) return;
  store = null;
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', onStorage);
  };
}
function serverSnapshot() { return EMPTY; }

export function setSidebarProjectsCollapsed(provider: EngineKind, slugs: readonly string[], collapsed: boolean) {
  const current = read();
  const known = current[provider];
  if (slugs.every(slug => (known?.has(slug) === true) === collapsed)) return;
  const next = new Set(known);
  for (const slug of slugs) { if (collapsed) next.add(slug); else next.delete(slug); }
  for (const slug of next) {
    if (next.size <= MAX_SLUGS_PER_PROVIDER) break;
    next.delete(slug);
  }
  store = { ...current, [provider]: next };
  const providers = Object.fromEntries(Object.entries(store).map(([id, values]) => [id, [...values]]));
  try { localStorage.setItem(KEY, JSON.stringify({ version: 1, providers })); } catch { /* lasts until reload */ }
  listeners.forEach(listener => listener());
}

/** Keeps one folder's open state across remounts and restarts; folders start open. */
export function useSidebarProjectCollapsed(provider: EngineKind, slug: string) {
  const collapsed = useSyncExternalStore(
    subscribe,
    () => read()[provider]?.has(slug) === true,
    () => false,
  );
  const setCollapsed = useCallback((action: SetStateAction<boolean>) => {
    const current = read()[provider]?.has(slug) === true;
    setSidebarProjectsCollapsed(provider, [slug], typeof action === 'function' ? action(current) : action);
  }, [provider, slug]);
  return [collapsed, setCollapsed] as const;
}

export function useAllSidebarProjectsCollapsed(provider: EngineKind, slugs: readonly string[]) {
  const known = useSyncExternalStore(subscribe, read, serverSnapshot)[provider];
  return slugs.length > 0 && slugs.every(slug => known?.has(slug) === true);
}

'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { EngineKind } from '@/lib/engines/types';

const KEY = 'cortex.sidebar-tag-filter';
const MAX_IDS = 100;
const EMPTY: readonly string[] = [];
type Store = Partial<Record<EngineKind, readonly string[]>>;

const EMPTY_STORE: Store = {};
let snapshot = EMPTY_STORE;
let serialized: string | null | undefined;
const listeners = new Set<() => void>();

function parse(raw: string | null): Store {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed.version !== 1 || !parsed.providers || typeof parsed.providers !== 'object') return {};
    const result: Store = {};
    for (const [provider, ids] of Object.entries(parsed.providers)) {
      if (Array.isArray(ids)) result[provider as EngineKind] = ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_IDS);
    }
    return result;
  } catch { return {}; }
}

function read(): Store {
  let raw: string | null;
  try { raw = localStorage.getItem(KEY); } catch { return snapshot; }
  if (raw !== serialized) { serialized = raw; snapshot = parse(raw); }
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) listener(); };
  window.addEventListener('storage', changed);
  return () => { listeners.delete(listener); window.removeEventListener('storage', changed); };
}

function write(provider: EngineKind, ids: readonly string[]) {
  const next = { ...read(), [provider]: ids };
  snapshot = next;
  try {
    const raw = JSON.stringify({ version: 1, providers: next });
    localStorage.setItem(KEY, raw);
    serialized = raw;
  } catch { /* The filter still applies until the app reloads. */ }
  listeners.forEach((listener) => listener());
}

/** Which tags this provider's sidebar shows, remembered per browser origin. */
export function useProjectTagFilter(provider: EngineKind) {
  const store = useSyncExternalStore(subscribe, read, () => EMPTY_STORE);
  const selected = store[provider] ?? EMPTY;
  const toggle = useCallback((id: string) => {
    const current = read()[provider] ?? EMPTY;
    write(provider, current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }, [provider]);
  const clear = useCallback(() => write(provider, EMPTY), [provider]);
  return { selected, toggle, clear };
}

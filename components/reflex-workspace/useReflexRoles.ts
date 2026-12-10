'use client';

import { useEffect, useState } from 'react';
import type { ReflexRole } from '@/lib/reflex-workspace/roles';

/** Fired after a workspace is created so every sidebar row re-reads the roles. */
export const REFLEX_WORKSPACES_CHANGED_EVENT = 'cortex:reflex-workspaces-changed';

export interface ReflexRoleInfo {
  readonly role: ReflexRole;
  readonly workspaceName: string;
}

const REFRESH_MS = 30_000;
let roles: ReadonlyMap<string, ReflexRoleInfo> = new Map();
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

export const reflexRoleKey = (provider: string, sessionId: string) => `${provider}:${sessionId}`;

async function load(): Promise<void> {
  try {
    const response = await fetch('/api/reflex-workspace', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    const next = new Map<string, ReflexRoleInfo>();
    for (const entry of Array.isArray(data.roles) ? data.roles : []) {
      next.set(reflexRoleKey(entry.provider, entry.sessionId), { role: entry.role, workspaceName: entry.workspaceName });
    }
    roles = next;
    listeners.forEach((listener) => listener());
  } catch { /* the icons are decoration; keep the last known roles */ }
}

function refresh(): void {
  inflight ??= load().finally(() => { inflight = null; });
}

/**
 * One shared fetch for every sidebar row: rows subscribe to a module-level map
 * instead of each polling the route.
 */
export function useReflexRoles(): ReadonlyMap<string, ReflexRoleInfo> {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion((value) => value + 1);
    listeners.add(listener);
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener(REFLEX_WORKSPACES_CHANGED_EVENT, refresh);
    return () => {
      listeners.delete(listener);
      window.clearInterval(timer);
      window.removeEventListener(REFLEX_WORKSPACES_CHANGED_EVENT, refresh);
    };
  }, []);
  return roles;
}

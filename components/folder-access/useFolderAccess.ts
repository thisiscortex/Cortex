'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { protectedFolderArea, type ProtectedFolderArea } from '@/lib/folder-access/area';
import { FOLDER_ACCESS_RECHECK_EVENT } from './events';

export type FolderAccessViewStatus = 'ok' | 'denied' | 'missing' | 'pending' | 'unknown';

export interface FolderAccessState {
  /** Null until checked, and always null for a folder macOS does not gate. */
  status: FolderAccessViewStatus | null;
  area: ProtectedFolderArea | null;
  checking: boolean;
  /** `wait` holds the request open while a macOS prompt is answered. */
  recheck: (wait?: boolean) => Promise<FolderAccessViewStatus | null>;
}

async function fetchFolderAccess(cwd: string, wait: boolean, signal?: AbortSignal) {
  const query = new URLSearchParams({ cwd, ...(wait ? { wait: '1' } : {}) });
  const res = await fetch(`/api/folder-access?${query}`, { cache: 'no-store', signal });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null) as { status?: FolderAccessViewStatus; area?: ProtectedFolderArea | null } | null;
  return data?.status ? { status: data.status, area: data.area ?? null } : null;
}

/**
 * This app's read access to a session folder. Folders outside the
 * macOS-protected areas are never requested. Checks run when the folder
 * changes; grants are per app, so this always asks this app's own server.
 */
export function useFolderAccess(cwd: string | null | undefined, enabled = true): FolderAccessState {
  const area = enabled ? protectedFolderArea(cwd) : null;
  const target = area && cwd ? cwd : null;
  const [status, setStatus] = useState<FolderAccessViewStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    setStatus(null);
    if (!target) return undefined;
    let controller = new AbortController();
    const load = () => {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      fetchFolderAccess(target, false, signal)
        .then((result) => { if (!signal.aborted && result) setStatus(result.status); })
        .catch(() => undefined);
    };
    load();
    // A refused send means the answer may have changed since this folder opened.
    window.addEventListener(FOLDER_ACCESS_RECHECK_EVENT, load);
    return () => {
      window.removeEventListener(FOLDER_ACCESS_RECHECK_EVENT, load);
      controller.abort();
    };
  }, [target]);

  const recheck = useCallback(async (wait = true) => {
    const current = targetRef.current;
    if (!current) return null;
    setChecking(true);
    try {
      const result = await fetchFolderAccess(current, wait);
      if (targetRef.current !== current || !result) return null;
      setStatus(result.status);
      return result.status;
    } catch {
      return null;
    } finally {
      if (targetRef.current === current) setChecking(false);
    }
  }, []);

  return { status: target ? status : null, area, checking, recheck };
}

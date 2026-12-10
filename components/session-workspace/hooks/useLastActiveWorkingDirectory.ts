'use client';

import { useCallback, useEffect, useRef } from 'react';

const STORAGE_KEY = 'cortex.last-active-working-directory';

/** Only an opened local session, never an unsent draft, becomes the next default. */
export function useLastActiveWorkingDirectory(activeCwd?: string) {
  const last = useRef('');
  useEffect(() => {
    if (!activeCwd?.trim()) return;
    last.current = activeCwd.trim();
    try { localStorage.setItem(STORAGE_KEY, last.current); } catch { /* In-memory fallback. */ }
  }, [activeCwd]);

  return useCallback(() => {
    if (activeCwd?.trim()) return activeCwd.trim();
    if (last.current) return last.current;
    try { return localStorage.getItem(STORAGE_KEY)?.trim() || ''; } catch { return ''; }
  }, [activeCwd]);
}

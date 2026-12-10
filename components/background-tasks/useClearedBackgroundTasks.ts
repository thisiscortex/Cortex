import { useCallback, useEffect, useState } from 'react';

const MAX_CLEARED = 500;

function storageKey(provider: string, sessionId: string): string {
  return `cortex.backgroundTasks.cleared.${provider}:${sessionId}`;
}

function readCleared(key: string): Set<string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * Finished tasks the viewer cleared from the panel. This is a per-viewer
 * convenience: it only hides rows and never touches the provider transcript.
 */
export function useClearedBackgroundTasks(provider: string | null | undefined, sessionId: string | null | undefined) {
  const key = provider && sessionId ? storageKey(provider, sessionId) : '';
  const [cleared, setCleared] = useState<Set<string>>(() => new Set());

  useEffect(() => { setCleared(key ? readCleared(key) : new Set()); }, [key]);

  const clear = useCallback((ids: string[]) => {
    if (!key || !ids.length) return;
    setCleared((current) => {
      const next = new Set([...current, ...ids]);
      const kept = [...next].slice(-MAX_CLEARED);
      try { window.localStorage.setItem(key, JSON.stringify(kept)); } catch { /* storage unavailable */ }
      return new Set(kept);
    });
  }, [key]);

  return { cleared, clear };
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { normalizePointerContextMode, type PointerContextMode } from '@/lib/pointer-context/settings';
import { setPointerContextActive } from '@/lib/pointer-context/client';

/**
 * Per-session pointer context switch. The stored mode stays "auto" (on) until
 * the user flips it (see pointerContextEnabled).
 */
export function usePointerContextSetting({ sendUrl }: { sendUrl: string | null | undefined }) {
  const [mode, setMode] = useState<PointerContextMode>('auto');
  const [saving, setSaving] = useState(false);

  /** Called wherever SessionsApp applies a session's loaded settings. */
  const load = useCallback((settings: { pointerContext?: unknown } | null | undefined) => {
    setMode(normalizePointerContextMode(settings?.pointerContext));
  }, []);

  const reset = useCallback(() => setMode('auto'), []);

  const setEnabled = useCallback(async (next: boolean) => {
    if (!sendUrl) return;
    const previous = mode;
    const nextMode: PointerContextMode = next ? 'on' : 'off';
    setSaving(true);
    setMode(nextMode);
    try {
      const res = await apiClient.fetch(sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { pointerContext: nextMode } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update pointer context');
      setMode(normalizePointerContextMode(data.settings?.pointerContext));
    } catch {
      setMode(previous);
    } finally {
      setSaving(false);
    }
  }, [mode, sendUrl]);

  return { mode, saving, load, reset, setEnabled };
}

/** Publishes whether the open session records the pointer with each message. */
export function usePublishPointerContextActive(enabled: boolean): void {
  useEffect(() => { setPointerContextActive(enabled); }, [enabled]);
  useEffect(() => () => setPointerContextActive(false), []);
}

/** The switch is shown only where the desktop host supports it (macOS). */
export function pointerContextSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as unknown as { claudeSessions?: { pointerContext?: unknown } }).claudeSessions?.pointerContext;
  return Boolean(bridge) && /Mac/i.test(navigator.platform || navigator.userAgent);
}

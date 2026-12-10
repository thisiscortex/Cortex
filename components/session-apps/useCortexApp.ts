'use client';

// Cortex as one of the apps in the session toolbar: where its source is, what
// its development app is doing, and the clicks on its row. Only with Builder,
// which owns both. The caller sets the pace, as for the mini apps.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CortexAppAction, CortexAppState } from '@/lib/builder/cortex-app';
import type { MiniAppChat } from '../cortex-builder/mini-app/useMiniApps';
import { isDevelopRunActive } from '../cortex-builder/useDevelopRun';

const ENDPOINT = '/api/builder/cortex-app';
const UI_HEADERS = { 'x-cortex-builder-ui': '1' };
const MOVING_POLL_MS = 800;
export const CORTEX_APP_KEY = 'cortex';

async function request<T>(url: string, action?: CortexAppAction): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    ...(action
      ? { method: 'POST', headers: { ...UI_HEADERS, 'content-type': 'application/json' }, body: JSON.stringify({ action }) }
      : { headers: UI_HEADERS }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (${response.status})`);
  return body as T;
}

const comparable = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function useCortexApp(enabled: boolean, pollMs: number) {
  const [app, setApp] = useState<CortexAppState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the newest answer may land, so a slow poll cannot undo a click's.
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const next = (await request<{ app: CortexAppState }>(ENDPOINT)).app;
      if (generation.current === current) setApp(next);
    } catch { /* the row stays as it was */ }
  }, []);

  // A click that is still waiting (dependencies installing) is followed closely too.
  const moving = pending || isDevelopRunActive(app?.run ?? null);
  useEffect(() => {
    if (!enabled) { setApp(null); return; }
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, moving ? MOVING_POLL_MS : pollMs);
    return () => window.clearInterval(timer);
  }, [enabled, moving, pollMs, refresh]);

  const act = useCallback(async (action: CortexAppAction) => {
    setPending(true);
    setError(null);
    try {
      const next = (await request<{ app: CortexAppState }>(ENDPOINT, action)).app;
      generation.current += 1;
      setApp(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      await refresh();
    } finally {
      setPending(false);
    }
  }, [refresh]);

  /** The latest chat in the Cortex checkout, or null to start one there. */
  const resolveChat = useCallback(async (): Promise<MiniAppChat | null> => {
    try { return (await request<{ chat: MiniAppChat | null }>(`${ENDPOINT}?chat=1`)).chat; }
    catch { return null; }
  }, []);

  const state = app?.run?.state;
  return {
    app: enabled ? app : null,
    /** Its development app is up or coming up, so it can be stopped. */
    running: enabled && (state === 'starting' || state === 'running'),
    pending,
    error,
    act,
    resolveChat,
    isFolder: (folder: string | undefined) => Boolean(app && folder && comparable(folder) === comparable(app.path)),
  };
}

export type CortexAppController = ReturnType<typeof useCortexApp>;

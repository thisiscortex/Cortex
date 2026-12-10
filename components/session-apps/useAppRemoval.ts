'use client';

// Deleting an app from the toolbar: ask the desktop app what would go, then,
// once confirmed, delete the app and — only when ticked — the sessions about it.

import { useCallback, useRef, useState } from 'react';
import type { MiniAppRemovalPlan, MiniAppRemovalSession } from '@/lib/builder/mini-app-removal';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { refreshMiniAppProjects } from '../cortex-builder/mini-app/miniAppProjects';
import type { MiniAppSummary } from '../cortex-builder/mini-app/useMiniApps';
import { installedAppsBridge } from '../installed-apps/bridge';
import { MINI_APPS_CHANGED_EVENT } from '../installed-apps/useMiniAppSession';

export interface AppRemoval {
  app: MiniAppSummary;
  /** Null while the desktop app is still working out what would go. */
  plan: MiniAppRemovalPlan | null;
  withSessions: boolean;
  busy: boolean;
  error: string | null;
  /** The app is gone; only the message about what stayed is left to read. */
  done: boolean;
}

async function deleteSession(session: MiniAppRemovalSession): Promise<void> {
  const response = await fetch(`/api/session/${encodeURIComponent(session.slug)}/${encodeURIComponent(session.sessionId)}?provider=${session.provider}`, { method: 'DELETE' });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `HTTP ${response.status}`);
}

export function useAppRemoval({ refresh, onSessionDeleted, partialMessage }: {
  refresh: () => Promise<void>;
  onSessionDeleted: (session: MiniAppRemovalSession) => void;
  partialMessage: (message: string) => string;
}) {
  const [removal, setRemoval] = useState<AppRemoval | null>(null);
  // A late answer must not reopen or overwrite a question that moved on.
  const asked = useRef(0);

  const close = useCallback(() => { asked.current += 1; setRemoval(null); }, []);

  const ask = useCallback(async (app: MiniAppSummary) => {
    const current = ++asked.current;
    setRemoval({ app, plan: null, withSessions: false, busy: false, error: null, done: false });
    try {
      const plan = await installedAppsBridge()!.removalPlan(app.key);
      if (asked.current === current) setRemoval((value) => value && { ...value, plan });
    } catch (cause) {
      if (asked.current === current) setRemoval((value) => value && { ...value, error: ipcErrorMessage(cause, 'The app could not be read.') });
    }
  }, []);

  const setWithSessions = useCallback((withSessions: boolean) => setRemoval((value) => value && { ...value, withSessions }), []);

  const confirm = async () => {
    if (!removal?.plan || removal.busy) return;
    const { app, withSessions } = removal;
    setRemoval({ ...removal, busy: true, error: null });
    let plan: MiniAppRemovalPlan;
    try {
      if (app.entry) await window.claudeSessions?.closeHtmlPreview?.(app.entry).catch(() => undefined);
      ({ plan } = await installedAppsBridge()!.deleteApp(app.key));
    } catch (cause) {
      setRemoval({ ...removal, busy: false, error: ipcErrorMessage(cause, 'The app could not be deleted.') });
      return;
    }
    // Only what the question listed: nothing that appeared since it was asked.
    const listed = new Set(removal.plan.sessions.filter((item) => !item.shared).map((item) => `${item.provider}\n${item.sessionId}`));
    const failures: string[] = [];
    for (const session of withSessions ? plan.sessions : []) {
      if (session.shared || !listed.has(`${session.provider}\n${session.sessionId}`)) continue;
      try { await deleteSession(session); onSessionDeleted(session); }
      catch (cause) { failures.push(`${session.title}: ${cause instanceof Error ? cause.message : String(cause)}`); }
    }
    window.dispatchEvent(new Event(MINI_APPS_CHANGED_EVENT));
    await Promise.all([refresh(), refreshMiniAppProjects()]);
    if (failures.length) setRemoval({ ...removal, busy: false, done: true, error: partialMessage(failures.join('; ')) });
    else close();
  };

  return { removal, ask, close, confirm, setWithSessions };
}

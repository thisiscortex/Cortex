'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CallbotSession } from '@/lib/callbot-sessions';

const REFRESH_MS = 5000;

/** CallBot's calls. Loaded once to decide whether the tab exists, then
 * refreshed while the tab is open so a running call fills in. */
export function useCallbotSessions(active: boolean) {
  const [installed, setInstalled] = useState(false);
  const [sessions, setSessions] = useState<CallbotSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/callbot/sessions', { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json() as { installed: boolean; sessions: CallbotSession[] };
      setInstalled(data.installed);
      setSessions(data.sessions);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', refresh);
    const timer = active ? window.setInterval(refresh, REFRESH_MS) : 0;
    return () => {
      window.removeEventListener('focus', refresh);
      if (timer) window.clearInterval(timer);
    };
  }, [active, load]);

  // The call shown in the main area, only while its tab is open.
  const open = active ? sessions?.find((session) => session.id === openId) ?? null : null;

  return { installed, sessions, failed, reload: load, open, openId, setOpenId };
}

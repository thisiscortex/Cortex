'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionRemoteControlStatus } from '@/lib/claude-remote-control/types';
import { attentionPollDelay } from '@/lib/poll-attention';

const ENDPOINT = '/api/claude-remote-control/session';
const POLL_BUSY_MS = 1_000;
const POLL_IDLE_MS = 5_000;

export interface SessionRemoteControlTarget {
  slug: string;
  sessionId: string;
  title: string;
}

/** Owns one session's Remote Control status poll and its start/stop/answer actions. */
export function useSessionRemoteControl(target: SessionRemoteControlTarget) {
  const [status, setStatus] = useState<SessionRemoteControlStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(target.sessionId);
  current.current = target.sessionId;

  const refresh = useCallback(async () => {
    const sessionId = target.sessionId;
    try {
      const query = new URLSearchParams({ slug: target.slug, sessionId });
      const res = await fetch(`${ENDPOINT}?${query}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (current.current !== sessionId) return;
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      setStatus(data as SessionRemoteControlStatus);
    } catch (err) {
      if (current.current === sessionId) setError(err instanceof Error ? err.message : String(err));
    }
  }, [target.slug, target.sessionId]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    const sessionId = target.sessionId;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: target.slug, sessionId, ...body }),
      });
      const data = await res.json().catch(() => null);
      if (current.current !== sessionId) return;
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      setStatus(data as SessionRemoteControlStatus);
    } catch (err) {
      if (current.current === sessionId) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (current.current === sessionId) setBusy(false);
    }
  }, [target.slug, target.sessionId]);

  const setEnabled = useCallback((enabled: boolean) => post(enabled
    ? { action: 'start', title: target.title }
    : { action: 'stop' }), [post, target.title]);
  const answer = useCallback((yes: boolean) => post({ action: 'answer', yes }), [post]);

  useEffect(() => {
    setStatus(null);
    setError(null);
    void refresh();
  }, [refresh]);

  const phase = status?.phase;
  useEffect(() => {
    const settled = phase === undefined || phase === 'off' || phase === 'active' || phase === 'error';
    // A transition (busy) keeps its 1 s cadence; a settled state follows the
    // window's attention and re-reads at once on return.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = () => {
      timer = setTimeout(() => {
        void Promise.resolve(refresh()).finally(() => { if (!stopped) tick(); });
      }, settled ? attentionPollDelay(POLL_IDLE_MS) : POLL_BUSY_MS);
    };
    tick();
    const onReturn = () => { if (settled && document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [phase, refresh]);

  return { status, busy, error, setEnabled, answer };
}

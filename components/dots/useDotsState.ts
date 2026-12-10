'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DotMessage, DotsSnapshot } from '@/lib/dots/types';
import { useDotsUnread } from './useDotsUnread';

export type DotViewMessage = DotMessage & { status?: 'sending' | 'failed' };

interface PendingSend { dotId: string; text: string; requestId: string; createdAt: string; failed: boolean }
type EarlierState = 'idle' | 'loading' | 'done';

const OPEN_POLL_MS = 2_500;
const IDLE_POLL_MS = 15_000;
const HIDDEN_POLL_MS = 45_000;

const EMPTY: DotsSnapshot = { availability: 'unknown', threads: [], refreshedAt: null, error: null, chatgptApp: null };

function newRequestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/**
 * Feature state for ChatGPT Dots: polls the local watcher cache (fast while a
 * panel is open, slow otherwise), keeps optimistic sends with a stable
 * request id so a retry can never duplicate a message, pages older history,
 * and tracks unread replies.
 */
export function useDotsState({ openDotId, panelVisible }: { openDotId: string | null; panelVisible: boolean }) {
  const [snapshot, setSnapshot] = useState<DotsSnapshot>(EMPTY);
  const [pending, setPending] = useState<PendingSend[]>([]);
  const [earlier, setEarlier] = useState<Record<string, DotMessage[]>>({});
  const [earlierState, setEarlierState] = useState<Record<string, EarlierState>>({});
  const panelRef = useRef<string | null>(null);
  panelRef.current = panelVisible ? openDotId : null;
  // The user only "sees" the dot when its panel is open in a visible, focused
  // window. A panel left open behind other apps must not swallow notifications.
  const [attentive, setAttentive] = useState(false);
  useEffect(() => {
    const update = () => setAttentive(!document.hidden && document.hasFocus());
    update();
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  const viewingRef = useRef<string | null>(null);
  viewingRef.current = attentive ? panelRef.current : null;
  const pollNowRef = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let timer: number | null = null;
    let controller: AbortController | null = null;
    let first = true;
    // Only the newest run may schedule the next one; an aborted run just ends.
    let generation = 0;
    const run = async () => {
      const mine = ++generation;
      if (timer !== null) { window.clearTimeout(timer); timer = null; }
      controller?.abort();
      controller = new AbortController();
      const params = new URLSearchParams();
      if (viewingRef.current) params.set('viewing', viewingRef.current);
      if (first) params.set('wait', '1');
      try {
        const response = await fetch(`/api/dots?${params}`, { cache: 'no-store', signal: controller.signal });
        if (response.ok && !disposed) {
          const next = await response.json() as DotsSnapshot;
          if (mine === generation) {
            setSnapshot(next);
            first = false;
          }
        }
      } catch {
        // Network blips keep the last snapshot; the next poll retries.
      }
      if (disposed || mine !== generation) return;
      const delay = document.hidden ? HIDDEN_POLL_MS : viewingRef.current ? OPEN_POLL_MS : IDLE_POLL_MS;
      timer = window.setTimeout(() => void run(), delay);
    };
    pollNowRef.current = () => void run();
    void run();
    const onVisible = () => { if (!document.hidden) void run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      controller?.abort();
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Opening a panel should feel instant: refresh right away.
  useEffect(() => {
    if (panelVisible && openDotId && attentive) pollNowRef.current();
  }, [panelVisible, openDotId, attentive]);

  // A pending send is done once the server copy (same request id) is in the cache.
  useEffect(() => {
    const confirmed = new Set(snapshot.threads.flatMap((thread) => thread.messages.map((m) => m.requestId).filter(Boolean)));
    setPending((current) => {
      const next = current.filter((item) => !confirmed.has(item.requestId));
      return next.length === current.length ? current : next;
    });
  }, [snapshot]);

  const post = useCallback(async (item: PendingSend) => {
    setPending((current) => current.map((p) => (p.requestId === item.requestId ? { ...p, failed: false } : p)));
    try {
      const response = await fetch('/api/dots', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dotId: item.dotId, text: item.text, requestId: item.requestId }),
      });
      if (!response.ok) throw new Error('send failed');
      pollNowRef.current();
    } catch {
      setPending((current) => current.map((p) => (p.requestId === item.requestId ? { ...p, failed: true } : p)));
    }
  }, []);

  const send = useCallback((dotId: string, text: string) => {
    const body = text.trim();
    if (!body) return;
    const item: PendingSend = { dotId, text: body, requestId: newRequestId(), createdAt: new Date().toISOString(), failed: false };
    setPending((current) => [...current, item]);
    void post(item);
  }, [post]);

  const retry = useCallback((requestId: string) => {
    const item = pending.find((p) => p.requestId === requestId);
    if (item) void post(item);
  }, [pending, post]);

  const discard = useCallback((requestId: string) => {
    setPending((current) => current.filter((p) => p.requestId !== requestId));
  }, []);

  const messagesFor = useCallback((dotId: string): DotViewMessage[] => {
    const thread = snapshot.threads.find((t) => t.dot.id === dotId);
    const recent = thread?.messages ?? [];
    const seen = new Set(recent.map((m) => m.id));
    const older = (earlier[dotId] ?? []).filter((m) => !seen.has(m.id));
    const local: DotViewMessage[] = pending
      .filter((p) => p.dotId === dotId)
      .map((p) => ({ id: `local:${p.requestId}`, fromDot: false, text: p.text, createdAt: p.createdAt, requestId: p.requestId, status: p.failed ? 'failed' : 'sending' }));
    return [...older, ...recent, ...local];
  }, [earlier, pending, snapshot]);

  const loadEarlier = useCallback(async (dotId: string) => {
    if (earlierState[dotId] === 'loading' || earlierState[dotId] === 'done') return;
    const oldest = messagesFor(dotId).find((m) => !m.id.startsWith('local:'));
    if (!oldest) return;
    setEarlierState((current) => ({ ...current, [dotId]: 'loading' }));
    try {
      const response = await fetch(`/api/dots/earlier?${new URLSearchParams({ dotId, before: oldest.id })}`, { cache: 'no-store' });
      const page = response.ok ? ((await response.json()) as { messages?: DotMessage[] }).messages ?? [] : [];
      setEarlier((current) => ({ ...current, [dotId]: [...page, ...(current[dotId] ?? [])] }));
      setEarlierState((current) => ({ ...current, [dotId]: response.ok && page.length === 0 ? 'done' : 'idle' }));
    } catch {
      setEarlierState((current) => ({ ...current, [dotId]: 'idle' }));
    }
  }, [earlierState, messagesFor]);

  const awaitingReply = useCallback((dotId: string) => {
    const thread = snapshot.threads.find((t) => t.dot.id === dotId);
    return !!thread?.awaitingReply || pending.some((p) => p.dotId === dotId && !p.failed);
  }, [pending, snapshot]);

  const runningActivity = useCallback((dotId: string): string | null => (
    snapshot.threads.find((t) => t.dot.id === dotId)?.runningActivity ?? null
  ), [snapshot]);

  const unread = useDotsUnread(snapshot, viewingRef.current);

  return useMemo(() => ({
    availability: snapshot.availability,
    error: snapshot.error,
    chatgptApp: snapshot.chatgptApp ?? null,
    dots: snapshot.threads.map((t) => t.dot),
    messagesFor,
    awaitingReply,
    runningActivity,
    send,
    retry,
    discard,
    loadEarlier,
    earlierState: (dotId: string): EarlierState => earlierState[dotId] ?? 'idle',
    ...unread,
  }), [awaitingReply, discard, earlierState, loadEarlier, messagesFor, retry, runningActivity, send, snapshot, unread]);
}

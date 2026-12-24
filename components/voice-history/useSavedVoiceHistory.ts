'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceHistoryTurn } from '@/lib/voice/history-types';
import { VOICE_HISTORY_CHANGED } from '@/lib/voice/jarvis-live/live-lines';

export function useSavedVoiceHistory(input: {
  provider?: string | null; slug?: string | null; sessionId?: string | null; conversationKey?: string | null; generation: number; epoch?: number; enabled: boolean;
}) {
  const key = input.enabled && input.provider && input.slug && input.sessionId && !input.sessionId.startsWith('draft-voice-')
    ? [input.conversationKey, input.epoch, input.provider, input.slug, input.sessionId].join('\0') : '';
  const [state, setState] = useState<{ key: string; rows: VoiceHistoryTurn[]; before: number | null; loading: boolean; error: string | null }>(
    { key: '', rows: [], before: null, loading: false, error: null });
  const [retry, setRetry] = useState(0);
  const current = useRef(key); current.current = key;
  const version = useRef(0), abort = useRef<AbortController | null>(null);
  // `refresh` reads the newest page again and keeps the earlier ones already shown.
  const load = useCallback(async (before?: number, refresh = false) => {
    if (!key) return false;
    const generation = ++version.current;
    abort.current?.abort(); const controller = new AbortController(); abort.current = controller;
    setState(old => ({ key, rows: old.key === key ? old.rows : [], before: refresh && old.key === key ? old.before : before ?? null, loading: true, error: null }));
    try {
      const params = new URLSearchParams({ provider: input.provider!, slug: input.slug!, sessionId: input.sessionId! });
      if (before !== undefined) params.set('before', String(before));
      const response = await fetch('/api/voice/history?' + params, { signal: controller.signal, cache: 'no-store' });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.rows)) throw new Error(typeof body.error === 'string' ? body.error : 'Could not read voice history.');
      if (controller.signal.aborted || current.current !== key || generation !== version.current) return false;
      setState(old => {
        const kept = old.key === key && (refresh || before !== undefined) ? old.rows : [];
        return { key, rows: [...new Map([...kept, ...body.rows].map((row: VoiceHistoryTurn) => [row.id, row])).values()], before: refresh && kept.length ? old.before : body.before, loading: false, error: null };
      });
      return body.rows.length > 0;
    } catch (error) {
      if (controller.signal.aborted || current.current !== key || generation !== version.current) return false;
      setState(old => ({ ...old, key, loading: false, error: error instanceof Error ? error.message : 'Could not read voice history.' }));
      return false;
    }
  }, [key, input.provider, input.slug, input.sessionId]);
  useEffect(() => {
    if (key) void load();
    else { abort.current?.abort(); ++version.current; setState({ key: '', rows: [], before: null, loading: false, error: null }); }
    return () => { abort.current?.abort(); ++version.current; };
  }, [key, input.generation, retry, load]);
  useEffect(() => {
    if (!key) return undefined;
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === input.sessionId) void load(undefined, true);
    };
    window.addEventListener(VOICE_HISTORY_CHANGED, changed);
    return () => window.removeEventListener(VOICE_HISTORY_CHANGED, changed);
  }, [key, input.sessionId, load]);
  useEffect(() => window.claudeSessions?.chatLock?.onChanged(() => {
    abort.current?.abort(); ++version.current;
    setState({ key: '', rows: [], before: null, loading: false, error: null });
    setRetry(value => value + 1);
  }), []);
  const retryRead = useCallback(() => setRetry(value => value + 1), []);
  const loadEarlier = useCallback(() => state.key === key && state.before !== null && !state.loading
    ? load(state.before) : Promise.resolve(false), [state.key, state.before, state.loading, key, load]);
  return {
    rows: state.key === key ? state.rows : [], before: state.key === key ? state.before : null,
    error: state.key === key ? state.error : null, loading: state.key === key && state.loading,
    retry: retryRead, loadEarlier,
  };
}

'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceHistoryTurn } from '@/lib/voice/history-types';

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
  const load = useCallback(async (before?: number) => {
    if (!key) return false;
    const generation = ++version.current;
    abort.current?.abort(); const controller = new AbortController(); abort.current = controller;
    setState(old => ({ key, rows: old.key === key ? old.rows : [], before: before ?? null, loading: true, error: null }));
    try {
      const params = new URLSearchParams({ provider: input.provider!, slug: input.slug!, sessionId: input.sessionId! });
      if (before !== undefined) params.set('before', String(before));
      const response = await fetch('/api/voice/history?' + params, { signal: controller.signal, cache: 'no-store' });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.rows)) throw new Error(typeof body.error === 'string' ? body.error : 'Could not read voice history.');
      if (controller.signal.aborted || current.current !== key || generation !== version.current) return false;
      setState(old => ({ key, rows: [...new Map([...(before === undefined ? [] : old.key === key ? old.rows : []), ...body.rows].map((row: VoiceHistoryTurn) => [row.id, row])).values()], before: body.before, loading: false, error: null }));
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

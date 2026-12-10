'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MuseLoginSnapshot } from '@/lib/meta-model-api/muse-code-login';

const headers = { 'Content-Type': 'application/json', 'x-cortex-meta-model-api': '1' };
const route = '/api/meta-model-api/login';

async function stopLogin(id: string) {
  await fetch(route, { method: 'POST', headers, body: JSON.stringify({ action: 'stop', id }) }).catch(() => undefined);
}

export function useMuseCodeLogin(callbacks: {
  onOpenBrowser: (url: string) => Promise<void>;
  onCloseBrowser: () => Promise<void>;
  onDismissSetup: () => void;
  onConnected: () => Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState<MuseLoginSnapshot | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const activeRef = useRef<MuseLoginSnapshot | null>(null);
  activeRef.current = snapshot;
  const generation = useRef(0);
  const mounted = useRef(true);
  const opened = useRef<string | null>(null);
  const completed = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      const active = activeRef.current;
      if (active?.status === 'running') void stopLogin(active.id);
    };
  }, []);

  const start = useCallback(async () => {
    const current = ++generation.current;
    const previous = activeRef.current;
    setStarting(true);
    setError('');
    setSnapshot(null);
    opened.current = null;
    completed.current = null;
    try {
      if (previous?.status === 'running') await stopLogin(previous.id);
      const response = await fetch(route, { method: 'POST', headers, body: JSON.stringify({ action: 'start' }) });
      const data = await response.json();
      if (!mounted.current || current !== generation.current) {
        if (typeof data.id === 'string' && data.status === 'running') void stopLogin(data.id);
        return;
      }
      if (!response.ok) throw new Error(data.error || 'Could not start Meta sign-in.');
      if (typeof data.id !== 'string') throw new Error('Meta sign-in did not return a session. Try again.');
      setSnapshot(data);
    } catch (cause) {
      if (mounted.current && current === generation.current) setError(cause instanceof Error ? cause.message : 'Could not start Meta sign-in.');
    } finally {
      if (mounted.current && current === generation.current) setStarting(false);
    }
  }, []);

  useEffect(() => {
    if (snapshot?.status !== 'running') return;
    const id = snapshot.id;
    const current = generation.current;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`${route}?id=${encodeURIComponent(id)}`, { headers, cache: 'no-store' });
        const data = await response.json();
        if (cancelled || current !== generation.current) return;
        if (!response.ok) throw new Error(data.error || 'Could not check Meta sign-in.');
        setSnapshot(data);
        if (data.status === 'error') setError(data.error || 'Meta sign-in failed. Try again.');
        if (data.status === 'running') timer = setTimeout(poll, 1_000);
      } catch (cause) {
        if (cancelled || current !== generation.current) return;
        setError(cause instanceof Error ? cause.message : 'Could not check Meta sign-in.');
        setSnapshot((previous) => previous ? { ...previous, status: 'error' } : null);
        void stopLogin(id);
      }
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [snapshot?.id, snapshot?.status]);

  const reopen = useCallback(async () => {
    const url = activeRef.current?.loginUrl;
    if (!url) return;
    callbacksRef.current.onDismissSetup();
    setError('');
    try { await callbacksRef.current.onOpenBrowser(url); }
    catch { setError('Could not open Meta sign-in. Use Open sign-in page to try again.'); }
  }, []);

  useEffect(() => {
    if (snapshot?.status !== 'running' || !snapshot.loginUrl || opened.current === snapshot.loginUrl) return;
    opened.current = snapshot.loginUrl;
    void reopen();
  }, [snapshot?.status, snapshot?.loginUrl, reopen]);

  useEffect(() => {
    if (snapshot?.status !== 'done' || completed.current === snapshot.id) return;
    completed.current = snapshot.id;
    const current = generation.current;
    void (async () => {
      await callbacksRef.current.onCloseBrowser().catch(() => undefined);
      if (!mounted.current || current !== generation.current) return;
      try { await callbacksRef.current.onConnected(); }
      catch { if (mounted.current) setError('Signed in to Meta. Reopen Meta settings to refresh the connection.'); }
    })();
  }, [snapshot?.id, snapshot?.status]);

  const cancel = useCallback(async () => {
    generation.current++;
    const active = activeRef.current;
    setSnapshot(null);
    setStarting(false);
    setError('');
    if (active?.status === 'running') await stopLogin(active.id);
    if (opened.current) await callbacksRef.current.onCloseBrowser().catch(() => undefined);
    opened.current = null;
  }, []);

  return { snapshot, starting, error, busy: starting || snapshot?.status === 'running', start, cancel, reopen };
}

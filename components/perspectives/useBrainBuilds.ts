'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import type { PerspectiveManifest } from '@/lib/perspectives/types';
import { publishBrainBuilds, getBrainBuildNotifications, setBrainBuildScopeObserved } from './brainBuildNotifications';

const headers = { 'Content-Type': 'application/json', 'x-cortex-perspective': '1' };

/** Poll the shared session registry; closing Manage never owns or cancels a build. */
export function useBrainBuilds(url: string | null, onCreated: (perspective: PerspectiveManifest) => Promise<void>, paused = false) {
  const [operations, setOperations] = useState<BrainBuildSnapshot[]>([]);
  const [operationScope, setOperationScope] = useState(url);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const urlRef = useRef(url);
  urlRef.current = url;
  const created = useRef(onCreated);
  created.current = onCreated;
  const startedHere = useRef(new Set<string>());
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const mutation = useRef(false);
  const generation = useRef(0);
  const uncertainStart = useRef<{ body: string; requestId: string } | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!url) return;
    const current = ++generation.current;
    const response = await fetch(url, { cache: 'no-store', signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Could not read Brain builds.');
    if (signal?.aborted || urlRef.current !== url || current !== generation.current) return;
    const rows: BrainBuildSnapshot[] = Array.isArray(body.operations) ? body.operations : [];
    setOperations(rows);
    setOperationScope(url);
    setStatusError(null);
    publishBrainBuilds(url, rows);
    for (const operation of rows) {
      if (!startedHere.current.has(operation.jobId) || !['completed', 'failed', 'cancelled'].includes(operation.status)) continue;
      startedHere.current.delete(operation.jobId);
      if (operation.status === 'completed' && operation.perspective) await created.current(operation.perspective);
    }
  }, [url]);

  useEffect(() => {
    const controller = new AbortController();
    if (url) setBrainBuildScopeObserved(url, true);
    let refreshing = false;
    startedHere.current.clear();
    uncertainStart.current = null;
    setOperations([]);
    setOperationScope(url);
    setPending(false);
    setError(null);
    setStatusError(null);
    const poll = () => {
      if (refreshing || pausedRef.current || mutation.current || document.visibilityState === 'hidden') return;
      refreshing = true;
      void refresh(controller.signal).catch(cause => {
        if (!controller.signal.aborted) {
          const message = cause instanceof Error ? cause.message : 'Could not read Brain builds.';
          setStatusError(message);
          if (url) publishBrainBuilds(url, getBrainBuildNotifications().find(scope => scope.url === url)?.operations || [], message);
        }
      }).finally(() => { refreshing = false; });
    };
    poll();
    const timer = window.setInterval(poll, 1000);
    document.addEventListener('visibilitychange', poll);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', poll); ++generation.current; if (url) setBrainBuildScopeObserved(url, false); };
  }, [refresh]);

  const start = useCallback(async (input: Record<string, unknown>, selectOnComplete = true): Promise<BrainBuildSnapshot> => {
    if (!url) throw new Error('Choose a saved session before building a Brain.');
    if (mutation.current) throw new Error('A Brain operation is still saving.');
    mutation.current = true;
    ++generation.current;
    setPending(true);
    setError(null);
    try {
      const bodyKey = JSON.stringify(input);
      if (uncertainStart.current?.body !== bodyKey) uncertainStart.current = { body: bodyKey, requestId: crypto.randomUUID() };
      const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...input, requestId: uncertainStart.current.requestId }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.operation?.jobId) throw new Error(body.error || 'Could not start this Brain build.');
      publishBrainBuilds(url, [body.operation, ...(getBrainBuildNotifications().find(scope => scope.url === url)?.operations || []).filter(row => row.jobId !== body.operation.jobId)]);
      if (urlRef.current !== url) return body.operation;
      uncertainStart.current = null;
      if (selectOnComplete) startedHere.current.add(body.operation.jobId);
      setOperations(current => [body.operation, ...current.filter(row => row.jobId !== body.operation.jobId)]);
      setOperationScope(url);
      return body.operation;
    } catch (cause) {
      if (urlRef.current === url) setError(cause instanceof Error ? cause.message : 'Could not start this Brain build.');
      throw cause;
    } finally {
      mutation.current = false;
      if (urlRef.current === url) setPending(false);
    }
  }, [url]);

  const cancel = useCallback(async (jobId: string) => {
    if (!url || mutation.current) return;
    mutation.current = true;
    ++generation.current;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ jobId }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.operation) throw new Error(body.error || 'Could not cancel this Brain build.');
      publishBrainBuilds(url, (getBrainBuildNotifications().find(scope => scope.url === url)?.operations || []).map(row => row.jobId === jobId ? body.operation : row));
      if (urlRef.current !== url) return;
      startedHere.current.delete(jobId);
      setOperations(current => current.map(row => row.jobId === jobId ? body.operation : row));
    } catch (cause) {
      if (urlRef.current === url) setError(cause instanceof Error ? cause.message : 'Could not cancel this Brain build.');
      throw cause;
    } finally {
      mutation.current = false;
      if (urlRef.current === url) setPending(false);
    }
  }, [url]);

  const currentScope = operationScope === url;
  return { operations: currentScope ? operations : [], pending: currentScope && pending, error: currentScope ? error : null, statusError: currentScope ? statusError : null, start, cancel };
}

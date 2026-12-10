import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useSessionAuxiliaryReady } from '@/components/session-workspace/hooks/useSessionAuxiliaryReady';

function Probe({ nav, canonical }: { nav: string; canonical: boolean }) {
  const ready = useSessionAuxiliaryReady(nav, canonical);
  return <span>{ready ? 'ready' : 'waiting'}</span>;
}

export async function verifySessionReadyGate(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalIdle = window.requestIdleCallback;
  const originalCancelIdle = window.cancelIdleCallback;
  const callbacks = new Map<number, IdleRequestCallback>();
  const cancelled = new Set<number>();
  let sequence = 0;
  // Keep the real animation-frame boundary, but release idle work explicitly.
  // A loaded/background renderer need not have an idle slot within 100 ms.
  window.requestIdleCallback = (callback) => { const id = ++sequence; callbacks.set(id, callback); return id; };
  window.cancelIdleCallback = (id) => { callbacks.delete(id); cancelled.add(id); };
  const render = (nav: string, canonical: boolean) => flushSync(() => root.render(<Probe nav={nav} canonical={canonical} />));
  const nextIdle = async (): Promise<[number, IdleRequestCallback]> => {
    const deadline = performance.now() + 3000;
    while (!callbacks.size) {
      if (performance.now() >= deadline) throw new Error('Optional metadata gate: idle work was not scheduled after canonical readiness');
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    const entry = callbacks.entries().next().value!;
    callbacks.delete(entry[0]);
    return entry;
  };
  const release = (callback: IdleRequestCallback) => flushSync(() => callback({ didTimeout: false, timeRemaining: () => 50 }));
  const check = (expected: string) => { if (host.textContent !== expected) throw new Error(`Optional metadata gate: expected ${expected}, got ${host.textContent}`); };
  try {
    render('a', false); check('waiting');
    render('a', true); check('waiting');
    release((await nextIdle())[1]); check('ready');
    render('a', false); check('ready'); // Revalidation cannot churn subscriptions.
    render('b', false); check('waiting');
    render('b', true);
    const [id, stale] = await nextIdle();
    render('c', false); check('waiting');
    if (!cancelled.has(id)) throw new Error('Optional metadata gate: navigation did not cancel pending idle work');
    release(stale); check('waiting'); // A callback already dispatched by the browser is still guarded.
    render('b', false); check('waiting'); // Cancelled work cannot pre-release a later visit either.
  } finally {
    root.unmount(); host.remove();
    window.requestIdleCallback = originalIdle;
    window.cancelIdleCallback = originalCancelIdle;
  }
}

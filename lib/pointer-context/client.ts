'use client';

import { useSyncExternalStore } from 'react';

/**
 * Renderer side of pointer context. SessionsApp publishes whether the open
 * session uses it; the composer reads that and records the pointer position
 * (coordinates only, kept in Electron main memory) right before sending.
 */

let active = false;
const listeners = new Set<() => void>();

export function setPointerContextActive(next: boolean): void {
  if (active === next) return;
  active = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePointerContextActive(): boolean {
  return useSyncExternalStore(subscribe, () => active, () => false);
}

type MarkBridge = { mark: (input: { source: 'enter' | 'voice'; cursorOverComposer: boolean }) => Promise<{ ok: boolean; reason?: string }> };

function markBridge(): MarkBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { claudeSessions?: { pointerContext?: MarkBridge } }).claudeSessions?.pointerContext;
  return bridge && typeof bridge.mark === 'function' ? bridge : null;
}

/** Never throws and never delays sending; resolves true when a position was recorded. */
export async function recordPointerMark(source: 'enter' | 'voice', composer: Element | null): Promise<boolean> {
  const bridge = markBridge();
  if (!bridge) return false;
  try {
    const result = await bridge.mark({ source, cursorOverComposer: composer?.matches(':hover') === true });
    return result?.ok === true;
  } catch {
    return false;
  }
}

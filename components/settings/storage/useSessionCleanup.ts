'use client';

import { useCallback, useState } from 'react';
import {
  isCleanupPreview,
  isCleanupResult,
  type CleanupPreview,
  type CleanupProvider,
  type CleanupResult,
  type CleanupWindowDays,
  type TempCleanupWindowDays,
} from '@/lib/storage/types';

/** A provider's sessions, or the system temp folders' leftovers, which have their own windows. */
export type CleanupTarget = CleanupProvider | 'temp';

export type CleanupState =
  | { phase: 'idle' }
  | { phase: 'previewing' }
  | { phase: 'preview'; preview: CleanupPreview }
  | { phase: 'running'; preview: CleanupPreview }
  | { phase: 'done'; result: CleanupResult }
  | { phase: 'error'; expired: boolean };

async function post(body: unknown): Promise<{ ok: boolean; data: unknown }> {
  const response = await fetch('/api/storage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { ok: response.ok, data: await response.json().catch(() => null) };
}

/** Names the cleanup the route should run; the renderer never names a path. */
const addressed = (target: CleanupTarget) => (target === 'temp' ? { target } : { provider: target });

/** Preview -> confirm -> run for one cleanup target; the server owns what is deleted. */
export function useSessionCleanup(provider: CleanupTarget, onFinished: () => void) {
  const [state, setState] = useState<CleanupState>({ phase: 'idle' });

  const preview = useCallback(async (olderThanDays: CleanupWindowDays | TempCleanupWindowDays) => {
    setState({ phase: 'previewing' });
    try {
      const { ok, data } = await post({ action: 'preview', ...addressed(provider), olderThanDays });
      if (!ok || !isCleanupPreview(data)) throw new Error('preview_failed');
      setState({ phase: 'preview', preview: data });
    } catch {
      setState({ phase: 'error', expired: false });
    }
  }, [provider]);

  const run = useCallback(async (current: CleanupPreview) => {
    setState({ phase: 'running', preview: current });
    try {
      const { ok, data } = await post({ action: 'run', ...addressed(provider), token: current.token });
      if (!ok || !isCleanupResult(data)) {
        const expired = (data as { code?: unknown } | null)?.code === 'preview_expired';
        setState({ phase: 'error', expired });
        return;
      }
      setState({ phase: 'done', result: data });
      onFinished();
    } catch {
      setState({ phase: 'error', expired: false });
    }
  }, [provider, onFinished]);

  const close = useCallback(() => setState({ phase: 'idle' }), []);
  return { state, preview, run, close };
}

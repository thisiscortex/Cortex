'use client';

import { useCallback, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DEFAULT_COMPUTER_BACKEND, normalizeComputerBackend, type ComputerBackend } from '@/lib/computer-backend';

/**
 * A session's Computer backend, persisted through the ordinary session settings
 * PATCH (optimistic, rolled back with `onError` when the server says no). Without
 * a settings row (a new draft) the choice stays local and travels with the first
 * turn. `adopt` seeds it from a loaded session without a round trip.
 * Skyreverse is checked against the ChatGPT plan first, drafts included.
 */
export function useComputerBackend(
  target: { provider: string } | null,
  sessionUrl: string | null,
  onError: (message: string) => void,
) {
  const [backend, setBackend] = useState<ComputerBackend>(DEFAULT_COMPUTER_BACKEND);
  const t = useTranslations('sessionWorkspace');
  // A newer choice or a session switch makes an in-flight answer stale.
  const requestRef = useRef(0);

  const adopt = useCallback((next: ComputerBackend) => {
    requestRef.current += 1;
    setBackend(next);
  }, []);

  const change = useCallback(async (
    next: ComputerBackend,
    destination: { provider: string; url: string } | null = target && sessionUrl ? { provider: target.provider, url: sessionUrl } : null,
  ) => {
    const previous = backend;
    const request = ++requestRef.current;
    if (next === 'skydive-reverse') {
      const access = await fetch('/api/computer-backend/skyreverse', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
      if (request !== requestRef.current) return;
      if (access?.eligible !== true) {
        onError(access?.plan ? t('skyreversePlanBlocked', { plan: access.plan }) : t('skyreversePlanUnknown'));
        return;
      }
    }
    setBackend(next);
    if (!destination) return;
    fetch(destination.url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { computerBackend: next }, provider: destination.provider }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not update the Computer backend');
        // Show what the server actually stored, not what we asked for.
        const data = await res.json().catch(() => null);
        if (request === requestRef.current) setBackend(normalizeComputerBackend(data?.settings?.computerBackend));
      })
      .catch(() => {
        if (request !== requestRef.current) return;
        setBackend(previous);
        onError('Could not change the Computer backend for this session.');
      });
  }, [backend, target, sessionUrl, onError, t]);

  return { backend, adopt, change };
}

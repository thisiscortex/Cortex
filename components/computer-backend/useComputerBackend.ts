'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DEFAULT_COMPUTER_BACKEND, normalizeComputerBackend, type ComputerBackend } from '@/lib/computer-backend';

/**
 * A session's Computer backend, persisted through the ordinary session settings
 * PATCH (optimistic, rolled back with `onError` when the server says no). Without
 * a settings row (a new draft) the choice stays local and travels with the first
 * turn. `adopt` seeds it from a loaded session without a round trip.
 * Skyreverse is checked against the ChatGPT plan first, drafts included.
 * `adopt(null)` (a new chat) follows the app-wide choice.
 */
export function useComputerBackend(
  target: { provider: string } | null,
  sessionUrl: string | null,
  onError: (message: string) => void,
) {
  const [chosen, setBackend] = useState<ComputerBackend | null>(null);
  const [shared, setShared] = useState<ComputerBackend>(DEFAULT_COMPUTER_BACKEND);
  const backend = chosen ?? shared;
  const t = useTranslations('sessionWorkspace');
  // A newer choice or a session switch makes an in-flight answer stale.
  const requestRef = useRef(0);

  // Read again on focus: another window can change it.
  useEffect(() => {
    let active = true;
    const read = () => {
      fetch('/api/computer-backend/preference', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => { if (active && data) setShared(normalizeComputerBackend(data.backend)); })
        .catch(() => { /* Keep the last known choice. */ });
    };
    read();
    window.addEventListener('focus', read);
    return () => {
      active = false;
      window.removeEventListener('focus', read);
    };
  }, []);

  const adopt = useCallback((next: ComputerBackend | null) => {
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
    setShared(next);
    if (!destination) {
      fetch('/api/computer-backend/preference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backend: next }),
      }).catch(() => onError('Could not remember the Computer backend.'));
      return;
    }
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
        setShared(previous);
        onError('Could not change the Computer backend for this session.');
      });
  }, [backend, target, sessionUrl, onError, t]);

  return { backend, adopt, change };
}

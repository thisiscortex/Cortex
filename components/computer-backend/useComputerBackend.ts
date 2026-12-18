'use client';

import { useCallback, useState } from 'react';
import { DEFAULT_COMPUTER_BACKEND, normalizeComputerBackend, type ComputerBackend } from '@/lib/computer-backend';

/**
 * A durable session's Computer backend, persisted through the ordinary session
 * settings PATCH (optimistic, rolled back with `onError` when the server says no).
 * `adopt` seeds it from a loaded session without a round trip.
 */
export function useComputerBackend(
  target: { provider: string } | null,
  sessionUrl: string | null,
  onError: (message: string) => void,
) {
  const [backend, setBackend] = useState<ComputerBackend>(DEFAULT_COMPUTER_BACKEND);

  const change = useCallback((next: ComputerBackend) => {
    if (!target || !sessionUrl) return;
    const previous = backend;
    setBackend(next);
    fetch(sessionUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { computerBackend: next }, provider: target.provider }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not update the Computer backend');
        // Show what the server actually stored, not what we asked for.
        const data = await res.json().catch(() => null);
        setBackend(normalizeComputerBackend(data?.settings?.computerBackend));
      })
      .catch(() => {
        setBackend(previous);
        onError('Could not change the Computer backend for this session.');
      });
  }, [backend, target, sessionUrl, onError]);

  return { backend, adopt: setBackend, change };
}

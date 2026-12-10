'use client';

import { useEffect, useState } from 'react';
import type { OllamaServiceStatus } from '@/lib/models/ollama-service';

/** Read-only status of the shared Ollama; refreshed with the inventory. Never starts it. */
export function useOllamaStatus(refreshKey: unknown) {
  const [status, setStatus] = useState<OllamaServiceStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/models/ollama', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (!cancelled) setStatus(body); })
      .catch(() => { if (!cancelled) setStatus(null); });
    return () => { cancelled = true; };
  }, [refreshKey]);
  return status;
}

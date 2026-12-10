'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ReleaseNote } from '@/lib/release-notes';

const RECHECK_MS = 5_000;

interface WhatsNewResponse { releases: ReleaseNote[]; tag: string; deferred?: boolean }

/** Loads unseen release notes once per launch; re-asks while an update is still installing. */
export function useWhatsNew() {
  const [data, setData] = useState<WhatsNewResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const response = await fetch('/api/release-notes', { cache: 'no-store' });
        if (!response.ok) return;
        const next = await response.json() as WhatsNewResponse;
        if (cancelled) return;
        if (next.deferred) { timer = setTimeout(load, RECHECK_MS); return; }
        setData(next);
      } catch { /* server restarting mid-update: the next launch asks again */ }
    };
    void load();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);

  const dismiss = useCallback(() => {
    const tag = data?.tag;
    setData(null);
    if (!tag) return;
    void fetch('/api/release-notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag }),
    }).catch(() => undefined);
  }, [data?.tag]);

  return { releases: data?.releases ?? [], tag: data?.tag ?? '', dismiss };
}

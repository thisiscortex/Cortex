'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceModelState } from '@/lib/voice/model-gate';

const INTENT_HEADERS = { 'Content-Type': 'application/json', 'x-cortex-models': '1' };
const POLL_MS = 1_000;

/**
 * Feature-panel hook (level 3): owns the `/api/voice/model` fetching for the
 * prompt. The server is the only source of truth for "is the voice there" and
 * for download progress, so a reload or a second window shows the same thing.
 */
export function useVoiceModelGate({ active, onReady }: { active: boolean; onReady: () => void }) {
  const [state, setState] = useState<VoiceModelState | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const readyFiredRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/voice/model', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const next = await response.json() as VoiceModelState;
      setState(next);
      setRequestError(null);
      return next;
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : 'Could not read the voice state');
      return null;
    }
  }, []);

  useEffect(() => {
    if (!active) { readyFiredRef.current = false; return; }
    let cancelled = false;
    const tick = async () => {
      const next = await refresh();
      if (cancelled || !next) return;
      if (next.phase === 'ready' && !readyFiredRef.current) {
        readyFiredRef.current = true;
        onReadyRef.current();
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [active, refresh]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const response = await fetch('/api/voice/model', { method: 'POST', headers: INTENT_HEADERS, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok && !data?.phase && !data?.state) throw new Error(data?.error || `HTTP ${response.status}`);
      await refresh();
      setRequestError(null);
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : 'The request failed');
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  // Consent is the click itself: this is the only caller that sends `consent: true`.
  const download = useCallback(() => post({ action: 'download', consent: true }), [post]);
  const cancel = useCallback(() => post({ action: 'cancel' }), [post]);

  return { state, requestError, busy, download, cancel };
}

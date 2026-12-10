'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface KeepAwakeStatus {
  enabled: boolean;
  active: boolean;
}

const STATUS_POLL_MS = 5_000;

/**
 * Owns the keep-awake IPC state for the Settings section. Returns a null
 * status outside Electron so the section can hide itself in web-only Next.
 */
export function useKeepAwakeSetting() {
  const [status, setStatus] = useState<KeepAwakeStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveSeq = useRef(0);

  useEffect(() => {
    const bridge = window.claudeSessions?.keepAwake;
    if (!bridge?.status) return;
    let disposed = false;
    const load = () => {
      void bridge.status?.().then((value) => {
        if (!disposed && value) setStatus(value);
      }).catch(() => { /* Keep the last known status; the next poll retries. */ });
    };
    load();
    const timer = window.setInterval(load, STATUS_POLL_MS);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);

  const setEnabled = useCallback(async (enabled: boolean) => {
    const bridge = window.claudeSessions?.keepAwake;
    if (!bridge?.set) return;
    const seq = ++saveSeq.current;
    setSaving(true);
    setFailed(false);
    try {
      const saved = await bridge.set({ enabled });
      if (seq === saveSeq.current) setStatus(saved);
    } catch {
      if (seq === saveSeq.current) setFailed(true);
    } finally {
      if (seq === saveSeq.current) setSaving(false);
    }
  }, []);

  return { status, saving, failed, setEnabled };
}

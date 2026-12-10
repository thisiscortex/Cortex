'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CodexRemoteControlPairing, CodexRemoteControlStatus } from '@/lib/codex-remote-control/types';

const ENDPOINT = '/api/codex-remote-control';
/** Faster while connecting or while a pairing code waits to be claimed. */
const POLL_BUSY_MS = 2_000;
const POLL_IDLE_MS = 6_000;

interface Snapshot {
  status: CodexRemoteControlStatus;
  pairing: CodexRemoteControlPairing | null;
}

async function readSnapshot(res: Response): Promise<Snapshot> {
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && typeof data.error === 'string' && data.error) || `Request failed (${res.status})`);
  return data as Snapshot;
}

/** Owns the Codex Remote Control status poll and the actions that change it. */
export function useCodexRemoteControlState() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set when the open pairing code was just claimed, to confirm it to the user. */
  const [justPaired, setJustPaired] = useState(false);
  const mounted = useRef(true);
  /**
   * Bumped when an action starts and ends. A poll that began before or during
   * an action read the server before the action applied, so its late answer
   * would overwrite the action's result (e.g. hide a new pairing code).
   */
  const actionSeq = useRef(0);

  const apply = useCallback((next: Snapshot) => {
    if (!mounted.current) return;
    setSnapshot((previous) => {
      if (previous?.pairing && next.pairing?.claimed) setJustPaired(true);
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    const seq = actionSeq.current;
    try {
      const next = await readSnapshot(await fetch(ENDPOINT, { cache: 'no-store' }));
      if (seq === actionSeq.current) apply(next);
    } catch (err) {
      if (mounted.current && seq === actionSeq.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, [apply]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    actionSeq.current += 1;
    setBusy(true);
    setError(null);
    try {
      apply(await readSnapshot(await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })));
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      actionSeq.current += 1;
      if (mounted.current) setBusy(false);
    }
  }, [apply]);

  const setEnabled = useCallback((enabled: boolean) => post({ action: 'enable', enabled }), [post]);
  const startPairing = useCallback(() => { setJustPaired(false); return post({ action: 'pair' }); }, [post]);
  const cancelPairing = useCallback(() => post({ action: 'cancel_pairing' }), [post]);
  const revoke = useCallback((clientId: string) => post({ action: 'revoke', clientId }), [post]);

  const phase = snapshot?.status.phase;
  const pairingOpen = !!snapshot?.pairing?.manualPairingCode;
  useEffect(() => {
    const fast = phase === 'connecting' || pairingOpen;
    const timer = setInterval(() => { void refresh(); }, fast ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => clearInterval(timer);
  }, [phase, pairingOpen, refresh]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, [refresh]);

  return {
    status: snapshot?.status ?? null,
    pairing: snapshot?.pairing ?? null,
    justPaired,
    busy,
    error,
    setEnabled,
    startPairing,
    cancelPairing,
    revoke,
  };
}

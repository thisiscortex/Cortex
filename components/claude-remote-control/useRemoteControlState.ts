'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RemoteControlConfig, RemoteControlStatus } from '@/lib/claude-remote-control/types';

const ENDPOINT = '/api/claude-remote-control';
/** Faster while the server is changing state, slower once it has settled. */
const POLL_BUSY_MS = 1_000;
const POLL_IDLE_MS = 4_000;

type PickDirectory = () => Promise<string | null>;

function pickDirectoryBridge(): PickDirectory | undefined {
  return (window as unknown as { claudeSessions?: { pickDirectory?: PickDirectory } }).claudeSessions?.pickDirectory;
}

async function readJson(res: Response): Promise<RemoteControlStatus> {
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && typeof data.error === 'string' && data.error) || `Request failed (${res.status})`);
  return data as RemoteControlStatus;
}

/** Owns the Remote Control status poll and the actions that change it. */
export function useRemoteControlState() {
  const [status, setStatus] = useState<RemoteControlStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await readJson(await fetch(ENDPOINT, { cache: 'no-store' }));
      if (mounted.current) setStatus(next);
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const post = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await readJson(await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }));
      if (mounted.current) setStatus(next);
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  const update = useCallback((patch: Partial<RemoteControlConfig>) => post({ action: 'update', ...patch }), [post]);
  const answer = useCallback((yes: boolean) => post({ action: 'answer', yes }), [post]);

  /** Opens the native folder picker; returns null outside Electron or on cancel. */
  const chooseDirectory = useCallback(async (): Promise<string | null> => {
    const pick = pickDirectoryBridge();
    if (!pick) return null;
    try {
      return await pick();
    } catch {
      return null;
    }
  }, []);

  const phase = status?.phase;
  useEffect(() => {
    mounted.current = true;
    const settled = phase === 'ready' || phase === 'stopped' || phase === 'error';
    const timer = setInterval(() => { void refresh(); }, settled ? POLL_IDLE_MS : POLL_BUSY_MS);
    return () => clearInterval(timer);
  }, [phase, refresh]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, [refresh]);

  return { status, busy, error, update, answer, chooseDirectory, canPickDirectory: typeof window !== 'undefined' && !!pickDirectoryBridge() };
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getDeskDiveBridge, type DeskDiveIdentity } from './deskDiveBridge';
import { deskDiveStatus, type DeskDiveSessionState, type DeskDiveSetup, type DeskDiveStatus } from './deskDiveModel';

const POLL_MS = 1500;

export interface UseDeskDive {
  available: boolean;
  setup: DeskDiveSetup | null;
  session: DeskDiveSessionState | null;
  status: DeskDiveStatus;
  refreshSetup: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
}

/**
 * `watch` turns on session polling (only while the DeskDive backend is selected
 * and Computer is on). Polling asks the main process, which answers without
 * starting a DeskDive child, so an idle session costs one tiny IPC per tick.
 */
export function useDeskDive(identity: DeskDiveIdentity | null, watch: boolean): UseDeskDive {
  const bridge = getDeskDiveBridge();
  const [setup, setSetup] = useState<DeskDiveSetup | null>(null);
  const [session, setSession] = useState<DeskDiveSessionState | null>(null);
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const provider = identity?.provider;
  const sessionId = identity?.sessionId;

  const refreshSetup = useCallback(async () => {
    if (!bridge) return;
    try { setSetup(await bridge.setup()); } catch { setSetup(null); }
  }, [bridge]);

  const refreshSession = useCallback(async () => {
    const current = identityRef.current;
    if (!bridge || !current) return;
    try { setSession(await bridge.status(current)); } catch { setSession(null); }
  }, [bridge]);

  useEffect(() => {
    if (!bridge || !watch || !provider || !sessionId) { setSession(null); return undefined; }
    let alive = true;
    const tick = () => { if (alive) void refreshSession(); };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [bridge, watch, provider, sessionId, refreshSession]);

  const act = useCallback(async (name: 'resume' | 'stop') => {
    const current = identityRef.current;
    if (!bridge || !current) return;
    try { await bridge[name](current); } finally { await refreshSession(); }
  }, [bridge, refreshSession]);

  return {
    available: !!bridge,
    setup,
    session,
    status: deskDiveStatus(setup, session),
    refreshSetup,
    resume: useCallback(() => act('resume'), [act]),
    stop: useCallback(() => act('stop'), [act]),
  };
}

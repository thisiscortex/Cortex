'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Drives the Chat HUD's computer-use icon (Stage E R2.3) against
 * `GET`/`POST /api/computer-use/driver` (Stage A). The on-disk operation
 * store is the single authority for install progress -- this hook only
 * reflects it, polling at 1s while an operation is live and backing off to
 * 4s otherwise, and it must survive the HUD retargeting or remounting
 * without restarting or duplicating an install.
 */
export type CuaDriverInstallState =
  | 'loading'
  | 'unsupported'
  | 'not_installed'
  | 'installing'
  | 'error'
  | 'ready';

export interface CuaDriverDoctorProblem {
  code: string;
  message: string;
  remedy: string;
}

export type CuaDriverPermissionState = 'unknown' | 'granted' | 'denied';

/** Mirrors lib/cua-driver/doctor.ts's CuaDriverPermissionModel. Only
 * `macos-tcc` has grants a user can act on; see that file for why. */
export type CuaDriverPermissionModel = 'macos-tcc' | 'none';

interface CuaDriverDoctorPayload {
  ok: boolean;
  installed: boolean;
  problems: CuaDriverDoctorProblem[];
  permissions: {
    accessibility: CuaDriverPermissionState;
    screenRecording: CuaDriverPermissionState;
    identity: 'Cortex';
    model: CuaDriverPermissionModel;
  };
}

interface CuaDriverOperationPayload {
  phase: string;
  percent: number;
  terminal: boolean;
  safeMessage: string;
  safeErrorCode: string | null;
}

interface CuaDriverStatusResponse {
  doctor: CuaDriverDoctorPayload;
  operation: CuaDriverOperationPayload;
}

const POLL_LIVE_MS = 1000;
const POLL_IDLE_MS = 4000;

export interface UseCuaDriverInstallResult {
  state: CuaDriverInstallState;
  doctor: CuaDriverDoctorPayload | null;
  operation: CuaDriverOperationPayload | null;
  error: string | null;
  install: () => Promise<boolean>;
  repair: () => Promise<boolean>;
  cancel: () => Promise<boolean>;
}

export function useCuaDriverInstall(): UseCuaDriverInstallResult {
  const [doctor, setDoctor] = useState<CuaDriverDoctorPayload | null>(null);
  const [operation, setOperation] = useState<CuaDriverOperationPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    mountedRef.current = true;
    pollRef.current = async () => {
      let live = false;
      try {
        const res = await fetch('/api/computer-use/driver', { cache: 'no-store' });
        const data = (await res.json().catch(() => null)) as CuaDriverStatusResponse | null;
        if (!mountedRef.current) return;
        if (!res.ok || !data) {
          setError('Could not reach the computer-use driver status.');
        } else {
          setError(null);
          setDoctor(data.doctor);
          setOperation(data.operation);
          live = !data.operation.terminal;
        }
      } catch {
        if (mountedRef.current) setError('Could not reach the computer-use driver status.');
      }
      if (!mountedRef.current) return;
      timerRef.current = setTimeout(() => { void pollRef.current(); }, live ? POLL_LIVE_MS : POLL_IDLE_MS);
    };
    void pollRef.current();
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const refreshSoon = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void pollRef.current(); }, 0);
  }, []);

  const runAction = useCallback(async (action: 'install' | 'repair' | 'uninstall' | 'cancel'): Promise<boolean> => {
    try {
      const res = await fetch('/api/computer-use/driver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({} as { operation?: CuaDriverOperationPayload; error?: string }));
      if (!res.ok) {
        setError((data as { error?: string })?.error || 'The computer-use driver operation failed.');
        return false;
      }
      const withOperation = data as { operation?: CuaDriverOperationPayload };
      if (withOperation.operation) setOperation(withOperation.operation);
      refreshSoon();
      return true;
    } catch {
      setError('Could not reach the computer-use driver.');
      return false;
    }
  }, [refreshSoon]);

  const install = useCallback(() => runAction('install'), [runAction]);
  const repair = useCallback(() => runAction('repair'), [runAction]);
  const cancel = useCallback(() => runAction('cancel'), [runAction]);

  let state: CuaDriverInstallState;
  if (!doctor) {
    state = 'loading';
  } else if (doctor.problems.some((p) => p.code === 'platform_unsupported' || p.code === 'platform_coming_soon')) {
    state = 'unsupported';
  } else if (operation && !operation.terminal) {
    state = 'installing';
  } else if (doctor.installed) {
    state = 'ready';
  } else if (operation?.phase === 'failed' || doctor.problems.some((p) => p.code !== 'not_installed' && p.code !== 'platform_unsupported' && p.code !== 'platform_coming_soon')) {
    state = 'error';
  } else {
    state = 'not_installed';
  }

  return { state, doctor, operation, error, install, repair, cancel };
}

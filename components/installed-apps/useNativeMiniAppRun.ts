'use client';

// A native (Electron or Tauri) mini app as a ProjectRunController: its local
// development process, started, reloaded and stopped through the installed
// apps bridge. Polls fast while it runs, slowly otherwise, and not at all
// without an app id. `stale` means it runs an older build than the source.

import { useCallback, useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import type { LocalElectronDevRunStatus } from '@/lib/installed-apps/local-runtime/types';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import type { ProjectRunAction, ProjectRunController, ProjectRunState } from '../session-workspace/project-bar/projectRun';
import { installedAppsBridge } from './bridge';

const STOPPED: LocalElectronDevRunStatus = { state: 'stopped', running: false };

function runState(status: LocalElectronDevRunStatus): ProjectRunState {
  switch (status.state) {
    case 'starting': return 'starting';
    case 'running': return 'running';
    case 'failed': return 'failed';
    default: return 'idle';
  }
}

export interface NativeMiniAppRun extends ProjectRunController {
  status: LocalElectronDevRunStatus;
}

export function useNativeMiniAppRun(appId: string | null, sourceHash: string | null, onDebug: () => void): NativeMiniAppRun {
  const locale = useLocale();
  const [status, setStatus] = useState<LocalElectronDevRunStatus>(STOPPED);
  const [pending, setPending] = useState<ProjectRunAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const bridge = installedAppsBridge();
    if (!bridge || !appId) return;
    try {
      setStatus(await bridge.devStatus(appId));
      // A status read that works again clears a read failure; a refused click
      // stays until the next click.
      setReadError(null);
    }
    catch (reason) { setReadError(ipcErrorMessage(reason, 'The app status could not be read.')); }
  }, [appId]);

  useEffect(() => { setStatus(STOPPED); setError(null); setReadError(null); setPending(null); }, [appId]);

  const fast = status.running || status.state === 'starting' || pending !== null;
  useEffect(() => {
    if (!appId) return;
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, fast ? 1_500 : 5_000);
    return () => window.clearInterval(timer);
  }, [appId, fast, refresh]);

  const act = useCallback((action: ProjectRunAction) => {
    const bridge = installedAppsBridge();
    if (!bridge || !appId) return;
    setPending(action); setError(null);
    const options = { locale };
    const call = action === 'start' ? bridge.startDev(appId, options)
      : action === 'restart' ? bridge.restartDev(appId, options)
        : bridge.stopDev(appId);
    void call
      .then((result) => setStatus(result.status))
      .catch(async (reason: unknown) => {
        setError(ipcErrorMessage(reason, 'The app did not respond.'));
        await refresh();
      })
      .finally(() => setPending(null));
  }, [appId, locale, refresh]);

  const state = runState(status);
  const available = !!appId && !!installedAppsBridge();
  return {
    status,
    state,
    pending,
    error: error || readError || (status.state === 'failed' ? status.message || null : null),
    stale: status.running && !!sourceHash && status.sourceHash !== sourceHash,
    available,
    act,
    debug: available ? onDebug : null,
  };
}

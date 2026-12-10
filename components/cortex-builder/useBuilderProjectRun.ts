'use client';

// The Cortex development app as a ProjectRunController, so the shared project
// bar (session-workspace/project-bar/ProjectRunBar) drives it like any other
// project. The run itself lives in useDevelopRun's shared store.

import { useCallback, useState } from 'react';
import type { ProjectRunController, ProjectRunState } from '../session-workspace/project-bar/projectRun';
import type { BuilderDevelopRunProgress } from './types';
import { useDevelopRun } from './useDevelopRun';

function runState(run: BuilderDevelopRunProgress | null): ProjectRunState {
  switch (run?.state) {
    case 'starting': return 'starting';
    case 'stopping': return 'stopping';
    case 'running': return 'running';
    // A failed run can still hold its process (Electron's error dialog), so it
    // keeps Reload and Stop.
    case 'error': return 'failed';
    default: return 'idle';
  }
}

export function useBuilderProjectRun(seed: BuilderDevelopRunProgress | null | undefined): ProjectRunController {
  const { run, pending, error, act } = useDevelopRun(seed);
  const [debugError, setDebugError] = useState<string | null>(null);
  const state = runState(run);
  const restarting = (run?.state === 'starting' && run.trigger === 'restart')
    || (run?.state === 'stopping' && run.stopReason === 'restart');
  const debugBridge = typeof window === 'undefined' ? undefined : window.claudeSessions?.debugBuilderDevApp;
  const url = run?.url;
  // Debug opens the running dev app's UI with DevTools (electron/builder-dev-debug-main.js).
  const debug = useCallback(() => {
    if (!url || !debugBridge) return;
    setDebugError(null);
    void Promise.resolve(debugBridge(url)).catch((cause: unknown) => {
      setDebugError(cause instanceof Error ? cause.message : String(cause));
    });
  }, [debugBridge, url]);
  const act_ = useCallback((action: 'start' | 'restart' | 'stop') => { setDebugError(null); void act(action); }, [act]);

  return {
    state,
    pending,
    error: error || debugError,
    target: state === 'running' ? url : null,
    restarting,
    available: true,
    act: act_,
    debug: state === 'running' && url && debugBridge ? debug : null,
  };
}

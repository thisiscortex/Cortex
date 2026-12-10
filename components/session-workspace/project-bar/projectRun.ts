// One run model for every project a session builds, so the project bar and the
// header status line behave the same for each kind:
//   - Cortex: the Builder-owned development app (cortex-builder/useBuilderProjectRun);
//   - a hosted mini app: its preview window, open = running (installed-apps/useHostedPreviewRun);
//   - a native mini app: its local Electron process (installed-apps/useNativeMiniAppRun).

import type { ProjectBarTone } from './ProjectSessionBar';

export type ProjectRunState = 'idle' | 'starting' | 'running' | 'stopping' | 'failed';
export type ProjectRunAction = 'start' | 'restart' | 'stop';

export interface ProjectRunController {
  state: ProjectRunState;
  /** The click still waiting for its answer, if any. */
  pending: ProjectRunAction | null;
  /** A refused click or the run's own failure, short enough for the bar. */
  error: string | null;
  /** Hover text for the name: the URL or file it runs. */
  target?: string | null;
  /** Running an older build than the current source (native mini apps). */
  stale?: boolean;
  /** The current start or stop is part of a reload, not a fresh start or a stop. */
  restarting?: boolean;
  /** Whether Run / Reload / Stop / Debug can act at all (desktop bridge present). */
  available: boolean;
  act: (action: ProjectRunAction) => void;
  /** Open the running app with DevTools; absent when it cannot. */
  debug?: (() => void) | null;
}

export function projectRunTone(run: ProjectRunController): ProjectBarTone {
  if (run.pending || run.state === 'starting' || run.state === 'stopping') return 'busy';
  if (run.state === 'failed') return 'error';
  if (run.state === 'running') return run.stale ? 'accent' : 'live';
  return 'idle';
}

/** The state's name key under `projectBar.state`. */
export function projectRunStateKey(run: ProjectRunController): string {
  if (run.pending === 'restart' || (run.restarting && (run.state === 'starting' || run.state === 'stopping'))) return 'reloading';
  if (run.pending === 'start') return 'starting';
  if (run.pending === 'stop') return 'stopping';
  if (run.state === 'running' && run.stale) return 'stale';
  return run.state;
}

/** Run until something runs, then Reload in the same place. */
export function projectRunShowsStart(run: ProjectRunController): boolean {
  if (run.pending === 'restart' || run.restarting) return false;
  return run.state === 'idle' || run.state === 'starting' || run.state === 'stopping';
}

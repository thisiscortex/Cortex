// Cortex itself as one of the apps in the session toolbar: its source checkout
// and the Builder-owned development app, whichever target Builder has active.
// Builder counts as installed only while that checkout exists, so the row never
// has to handle a missing one.

import { CORTEX_BUILDER_TARGET, targetWorkspacePath } from '../cortex-develop-source';
import {
  dismissFailedDevelopRun,
  electronDevelopRunProgress,
  restartElectronDevelopRun,
  startElectronDevelopRun,
  stopElectronDevelopRun,
  type ElectronDevelopRunProgress,
} from './develop-run';
import { setActiveTargetId } from './store';
import { activeBuilderTarget } from './workspace';

export type CortexAppAction = 'select' | 'start' | 'restart' | 'stop';

export interface CortexAppState {
  name: string;
  /** The source checkout. */
  path: string;
  run: ElectronDevelopRunProgress | null;
  /** Builder's active target when it is not Cortex; its run is listed apart. */
  otherTargetName: string | null;
}

export function cortexAppState(): CortexAppState {
  const target = CORTEX_BUILDER_TARGET;
  const active = activeBuilderTarget();
  return {
    name: target.displayName,
    path: targetWorkspacePath(target),
    run: electronDevelopRunProgress(target),
    otherTargetName: active.id === target.id ? null : active.displayName,
  };
}

/** `select` makes Cortex Builder's active target, as opening its chat or Builder
 *  from the toolbar does; running it never changes the active target. */
export async function actOnCortexApp(action: unknown): Promise<CortexAppState> {
  const target = CORTEX_BUILDER_TARGET;
  if (action === 'select') setActiveTargetId(target.id);
  else if (action === 'start') await startElectronDevelopRun('start', Date.now(), null, target);
  else if (action === 'restart') await restartElectronDevelopRun(target);
  else if (action === 'stop') {
    if (!stopElectronDevelopRun(target).stopped) dismissFailedDevelopRun(target);
  }
  else throw new Error('Unknown Cortex app action');
  return cortexAppState();
}

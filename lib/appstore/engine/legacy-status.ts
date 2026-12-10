import { getOperation } from './operations';
import { readAppInstallState } from '../state';

/**
 * The engine's status, in the shape the App Store card already reads.
 *
 * The Store's install button and its polling loop are shared by eleven
 * products; rewiring 21,985 lines of component to learn a second status shape
 * — to install one app from a local checkout — would be the tail wagging the
 * dog. So the engine answers in the vocabulary that already exists.
 *
 * The two shapes differ in exactly two places: the legacy `error` is a string
 * where the engine carries a code as well, and the legacy status carries a log
 * the engine does not collect line by line. Phase transitions stand in for it,
 * which is what the panel is actually used to read.
 */
export interface LegacyOpStatus {
  op: 'install' | 'uninstall' | null;
  state: 'idle' | 'running' | 'success' | 'error';
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

export function legacyOpStatus(appId: string): LegacyOpStatus {
  const operation = getOperation(appId);
  const install = readAppInstallState(appId);

  // An app that finished installing in an earlier process has no live
  // operation, but the card still has to show it as installed.
  const state = operation.state === 'idle' && install.status === 'installed'
    ? 'success'
    : operation.state;

  // Never an empty phase. The card's normaliser rejects one outright — a status
  // it cannot render is not a status — and an operation that has started but
  // reported nothing yet is exactly when that happens.
  const phase = operation.phase
    || (operation.state === 'running' ? `${operation.op === 'uninstall' ? 'Uninstalling' : 'Installing'}…` : '')
    || (install.status === 'installed' ? 'Installed' : 'Ready');

  return {
    op: operation.op,
    state,
    progress: state === 'success' ? 100 : operation.progress,
    phase,
    startedAt: operation.startedAt,
    finishedAt: operation.finishedAt,
    error: operation.error?.message ?? install.lastError?.message ?? null,
    log: operation.log,
  };
}

import type { EngineProgress } from './types';
import { withInstallLog } from '../../install-log';
import { beginAppInstallRecord, appInstallProgress, appInstallErrorCode } from '@/lib/self-debug/app-install';
import { finishFeatureRecord } from '@/lib/self-debug/feature-store';

/**
 * In-memory record of the operation currently running for an app.
 *
 * An install takes minutes — mostly an image build — so the route starts it and
 * the client polls. Deliberately not on disk: this describes a PROCESS, and a
 * process does not survive a restart. What must survive is in `install-state.json`,
 * and a crash mid-install leaves that reading `installing`, which the Store can
 * present as needing repair.
 */

export type OperationName = 'install' | 'uninstall';
export type OperationState = 'idle' | 'running' | 'success' | 'error';

export interface OperationStatus {
  diagnosticIncidentId?: string;
  op: OperationName | null;
  state: OperationState;
  progress: number;
  phase: string;
  error: { code: string; message: string } | null;
  startedAt: number | null;
  finishedAt: number | null;
  /**
   * Phase transitions, newest last, each followed by the output lines that
   * arrived while it ran. The phases alone were what this held at first, on the
   * theory that a phase list is what the panel is read for — but a phase that
   * lasts minutes then reads as a hang, so the line the command actually
   * printed is carried too, indented beneath its phase.
   */
  log: string[];
}

const MAX_LOG_LINES = 200;

const IDLE: OperationStatus = {
  op: null,
  state: 'idle',
  progress: 0,
  phase: '',
  error: null,
  startedAt: null,
  finishedAt: null,
  log: [],
};

/**
 * One record per app for the whole server process. Next can evaluate this
 * module more than once (per route bundle, and again after a dev reload), and a
 * module-level Map then splits: the route that started an operation holds one
 * copy while the status route polled by the Store card reads another, so the
 * card never sees the operation finish — an uninstall stayed on "0%" forever.
 * `Symbol.for` resolves to the same key in every evaluation.
 */
const OPERATIONS_KEY = Symbol.for('cortex.appstore.engine.operations');
type OperationsHost = typeof globalThis & { [OPERATIONS_KEY]?: Map<string, OperationStatus> };
const operationsHost = globalThis as OperationsHost;
const operations = operationsHost[OPERATIONS_KEY] ??= new Map<string, OperationStatus>();

export function getOperation(appId: string): OperationStatus {
  const found = operations.get(appId);
  return found ?? { ...IDLE, log: [] };
}

export function isOperationRunning(appId: string): boolean {
  return getOperation(appId).state === 'running';
}

/**
 * Run one operation for an app, refusing a second while it lasts.
 *
 * The promise is deliberately NOT returned: the caller is a route that must
 * answer immediately. Failures land in the status record, which is what the
 * client is polling anyway — so an unobserved rejection here would be a
 * dropped error, not a caught one.
 */
export function startOperation(
  appId: string,
  op: OperationName,
  work: (report: (event: EngineProgress) => void) => Promise<unknown>,
): { started: boolean; status: OperationStatus } {
  if (isOperationRunning(appId)) return { started: false, status: getOperation(appId) };

  const diagnostic = beginAppInstallRecord(appId, op);

  const status: OperationStatus = {
    diagnosticIncidentId: diagnostic.incidentId,
    op,
    state: 'running',
    progress: 0,
    phase: '',
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
    log: [],
  };
  operations.set(appId, status);

  const report = (event: EngineProgress): void => {
    appInstallProgress(diagnostic, event.progress, event.phase || '');
    status.progress = event.progress;
    if (event.phase && event.phase !== status.phase && status.log.length < MAX_LOG_LINES) {
      status.log.push(`${event.progress}% ${event.phase}`);
    }
    // Real output is indented under its phase, and only when it differs from
    // the line before it — a command that repeats itself must not fill the
    // whole bounded log with one message.
    if (event.detail && status.log[status.log.length - 1] !== `  ${event.detail}`
      && status.log.length < MAX_LOG_LINES) {
      status.log.push(`  ${event.detail}`);
    }
    status.phase = event.phase;
  };

  void withInstallLog(appId, op, () => work(report)).then(
    () => {
      finishFeatureRecord(diagnostic, 'succeeded');
      status.state = 'success';
      status.progress = 100;
      status.finishedAt = Date.now();
    },
    (error: unknown) => {
      status.state = 'error';
      status.finishedAt = Date.now();
      status.error = {
        code: (error as { code?: string })?.code ?? 'operation_failed',
        message: error instanceof Error ? error.message : 'That step failed.',
      };
      finishFeatureRecord(diagnostic, 'failed', { code: status.error.code === 'operation_failed' ? appInstallErrorCode(status.error.message) : status.error.code });
      if (status.log.length < MAX_LOG_LINES) status.log.push(status.error.message);
    },
  );

  return { started: true, status };
}

/** Test seam: operations are process-lifetime, so tests must be able to reset. */
export function __resetOperationsForTest(): void {
  operations.clear();
}

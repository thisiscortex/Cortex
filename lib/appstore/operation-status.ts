export type AppStoreScriptAction = 'install' | 'repair' | 'uninstall';
export type AppStoreScriptOperationState = 'idle' | 'running' | 'success' | 'error';

export interface NormalizedAppStoreScriptStatus {
  state: AppStoreScriptOperationState;
  action: AppStoreScriptAction | null;
  phase: string;
  progress: number;
  message: string | null;
  errorCode: string | null;
  repairable: boolean;
  log: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function boundedText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  const sanitized = value.replace(/\u0000/g, '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
  if (!sanitized) return null;
  return sanitized.length <= maximum ? sanitized : sanitized.slice(0, maximum);
}

function normalizeLog(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-200)
    .map((entry) => boundedText(entry, 2_000))
    .filter((entry): entry is string => entry !== null);
}

/** Normalize the generic flat operation contract returned by manifest and
 * remaining script installers. Product-specific nested parsers do not belong
 * in the shared Store renderer. */
export function normalizeAppStoreScriptStatus(
  _productId: string,
  payload: unknown,
): NormalizedAppStoreScriptStatus {
  if (!isRecord(payload)) throw new Error('The App Store returned an invalid operation status.');
  const state = payload.state;
  if (state !== 'idle' && state !== 'running' && state !== 'success' && state !== 'error') {
    throw new Error('The App Store returned an invalid operation status.');
  }
  const progress = payload.progress;
  const phase = boundedText(payload.phase, 256);
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 100 || phase === null) {
    throw new Error('The App Store returned an invalid operation status.');
  }
  const action = payload.op === 'install' || payload.op === 'uninstall' ? payload.op : null;
  return {
    state,
    action,
    phase,
    progress,
    message: boundedText(payload.error, 2_000),
    errorCode: null,
    repairable: false,
    log: normalizeLog(payload.log),
  };
}

export function hasAppStoreOperationPollingTimedOut(
  _productId: string,
  deadline: number,
  now = Date.now(),
): boolean {
  return now > deadline;
}

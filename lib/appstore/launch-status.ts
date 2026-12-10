/**
 * The launch window surface's progress report (API 1.7).
 *
 * A launch-form app answers POST/GET `launchPath` with this shape. It comes
 * from the app's own service, so it is untrusted: every field is checked,
 * bounded, and reduced to plain text before the store card shows it. No Node
 * built-ins here — the card imports the type.
 */

export type AppLaunchState = 'starting' | 'ready' | 'failed';

export interface AppLaunchStatus {
  state: AppLaunchState;
  /** One line for the card's phase label. */
  message: string;
  /** Recent lines, oldest first, for the card's log. */
  log: string[];
  /** The app's own estimate of a cold start, for the progress bar. */
  expectedSeconds: number | null;
}

const STATES: readonly AppLaunchState[] = ['starting', 'ready', 'failed'];
const MAX_MESSAGE = 300;
const MAX_LOG_LINES = 40;
const MAX_LOG_LINE = 300;

// Control characters (ANSI escapes included) would render as garbage in the log.
const plain = (value: string, max: number): string => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, max);

export function normalizeAppLaunchStatus(value: unknown): AppLaunchStatus | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!STATES.includes(record.state as AppLaunchState)) return null;
  const message = typeof record.message === 'string' ? plain(record.message, MAX_MESSAGE) : '';
  const log = Array.isArray(record.log)
    ? record.log.filter((line): line is string => typeof line === 'string').slice(-MAX_LOG_LINES).map((line) => plain(line, MAX_LOG_LINE))
    : [];
  const expected = record.expectedSeconds;
  const expectedSeconds = typeof expected === 'number' && Number.isInteger(expected) && expected > 0 && expected <= 600
    ? expected
    : null;
  return { state: record.state as AppLaunchState, message, log, expectedSeconds };
}

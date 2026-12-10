import { EXTERNAL_SESSION_ACTIVE_CODE } from './external-session-observation';

export const CODEX_EXTERNAL_TURN_ACTIVE_CODE = 'codex_external_turn_active';

export const CODEX_EXTERNAL_TURN_ACTIVE_MESSAGE =
  'This Codex task is still active in another client. Wait for it to finish, then send again.';

export const CODEX_THREAD_WRITER_CONFLICT_CODE = 'codex_thread_writer_conflict';
export const CODEX_THREAD_WRITER_CONFLICT_MESSAGE =
  'This chat is still open in another Codex app (CLI or ChatGPT). Your message is kept — send it again once it is free there.';

export function codexHarnessExternalTurnActiveMessage(provider: 'codex' | 'meta'): string {
  return provider === 'meta'
    ? 'This Meta task is still active in another Cortex window. Wait for it to finish, then send again.'
    : CODEX_EXTERNAL_TURN_ACTIVE_MESSAGE;
}

const SESSION_BUSY_CODES: ReadonlySet<string> = new Set([
  CODEX_EXTERNAL_TURN_ACTIVE_CODE,
  CODEX_THREAD_WRITER_CONFLICT_CODE,
  EXTERNAL_SESSION_ACTIVE_CODE,
  'session_turn_in_progress',
]);

/** A send turned away because another writer owns the session; the draft can simply be sent again. */
export function isSessionBusyRejection(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && SESSION_BUSY_CODES.has(code);
}

/**
 * How another app holds the session, for a send it turned away: `open` keeps
 * the thread's writer (Codex app, CLI, ChatGPT) and must be closed there;
 * `running` is a turn still in progress there. Null for anything else,
 * including Cortex's own in-progress turn.
 */
export type SessionHeldKind = 'open' | 'running';

export function sessionHeldElsewhere(error: unknown): SessionHeldKind | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === CODEX_THREAD_WRITER_CONFLICT_CODE) return 'open';
  if (code === CODEX_EXTERNAL_TURN_ACTIVE_CODE || code === EXTERNAL_SESSION_ACTIVE_CODE) return 'running';
  return null;
}

export const SEND_STOPPED_BEFORE_DELIVERY_CODE = 'send_stopped_before_delivery';

/** The user pressed Stop while the send was still being prepared; nothing reached the provider. */
export function isSendStoppedBeforeDelivery(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === SEND_STOPPED_BEFORE_DELIVERY_CODE;
}

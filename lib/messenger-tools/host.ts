import { requestMandatoryApproval } from '@/lib/approval-registry';
import { MessengerToolError } from './contract';

/**
 * Executes a validated messenger tool for an authorized turn. Changes go through
 * the same routes the panels call, so validation and side effects stay in one
 * place. Anything that can message people, register the account email, resume a
 * session or move data first needs the user's one-shot approval card.
 */
export interface MessengerAuthority {
  origin: string;
  turnId: string;
  /** Capability session that owns receipts of long operations (session create). */
  sessionId: string;
  isActive: () => boolean;
}

const APPROVAL_WAIT_MS = 48_000;

export async function internal(authority: MessengerAuthority, path: string, init: { method?: string; body?: unknown } = {}, timeoutMs = 20_000) {
  const response = await fetch(`${authority.origin}${path}`, {
    method: init.method ?? 'GET',
    headers: { Origin: authority.origin, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const value = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok || value?.ok === false) {
    const message = typeof value?.error === 'string' && value.error ? value.error : `The request failed (${response.status}).`;
    throw new MessengerToolError('request_failed', message, response.status >= 500 ? 502 : 409);
  }
  return value;
}

export async function approve(authority: MessengerAuthority, title: string, command: string, reason: string, body: string): Promise<void> {
  const decision = await requestMandatoryApproval(authority.turnId, {
    kind: 'tool', title, command, reason, body, signature: `messenger:${command}:${body}`, source: 'provider-mcp',
  }, { signal: AbortSignal.timeout(APPROVAL_WAIT_MS) });
  if (decision === 'deny') {
    throw new MessengerToolError('approval_denied', 'The user did not approve this on the Cortex permission card (denied or no answer within 48 seconds). Nothing changed. Ask the user, then try again.', 403);
  }
  if (!authority.isActive()) throw new MessengerToolError('turn_ended', 'The authorizing turn ended.', 403);
}

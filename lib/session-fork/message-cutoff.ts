import type { ChatMessage } from '@/lib/types';

/** Selection only: the server resolves the actual prefix from its own history. */
export interface SessionForkMessageCutoff {
  readonly version: 1;
  readonly messageDigest: string;
}

export function isSessionForkMessageCutoff(value: unknown): value is SessionForkMessageCutoff {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 2 && record.version === 1
    && typeof record.messageDigest === 'string' && /^[a-f0-9]{64}$/.test(record.messageDigest);
}

export function sessionForkMessageIdentity(message: ChatMessage): string {
  const time = message.timestamp === undefined ? NaN : new Date(message.timestamp).getTime();
  return JSON.stringify(['fork-message-v1', message.role, Number.isFinite(time) ? time : null, message.text]);
}

export async function createSessionForkMessageCutoff(message: ChatMessage): Promise<SessionForkMessageCutoff> {
  const bytes = new TextEncoder().encode(sessionForkMessageIdentity(message));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return { version: 1, messageDigest: [...digest].map(value => value.toString(16).padStart(2, '0')).join('') };
}

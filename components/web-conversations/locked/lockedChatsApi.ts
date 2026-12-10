// Renderer client for ChatGPT's server-side "Lock chat". The PIN is sent only in
// a POST/DELETE body, never a URL, and is not stored by this module.

export type LockedChatsFailureCode =
  | 'invalid_request'
  | 'no_pin'
  | 'invalid_pin'
  | 'pin_locked'
  | 'not_signed_in'
  | 'failed'
  | 'network';

export interface LockedChatsFailure {
  code: LockedChatsFailureCode;
  message: string;
  retryAfterSeconds?: number;
}

export interface LockedChatItem {
  id: string;
  name: string;
  updatedAt?: string;
}

export type LockedChatsResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: LockedChatsFailure };

async function request<T>(
  url: string,
  init: RequestInit,
  pick: (data: unknown) => T,
): Promise<LockedChatsResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (data as { error?: Partial<LockedChatsFailure> } | null)?.error;
      return {
        ok: false,
        error: {
          code: error?.code ?? 'failed',
          message: typeof error?.message === 'string' && error.message ? error.message : `Request failed (${response.status}).`,
          ...(typeof error?.retryAfterSeconds === 'number' ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
        },
      };
    }
    return { ok: true, data: pick(data) };
  } catch {
    return { ok: false, error: { code: 'network', message: 'Could not reach Cortex.' } };
  }
}

const conversationLockUrl = (id: string) => `/api/codex/conversation/${encodeURIComponent(id)}/lock`;

export const lockedChatsApi = {
  /** Whether the account has a locked-chats PIN (no PIN involved). */
  hasPin: () =>
    request('/api/codex/locked-chats/status', { method: 'GET' }, (data) => (data as { hasPin?: unknown } | null)?.hasPin === true),
  lock: (id: string, pin: string) =>
    request(conversationLockUrl(id), { method: 'POST', body: JSON.stringify({ pin }) }, () => undefined),
  unlock: (id: string, pin: string) =>
    request(conversationLockUrl(id), { method: 'DELETE', body: JSON.stringify({ pin }) }, () => undefined),
  list: (pin: string) =>
    request('/api/codex/locked-chats/list', { method: 'POST', body: JSON.stringify({ pin }) }, (data): LockedChatItem[] => {
      const items = (data as { items?: unknown } | null)?.items;
      return Array.isArray(items)
        ? items.filter((item): item is LockedChatItem => (
          !!item && typeof (item as LockedChatItem).id === 'string' && typeof (item as LockedChatItem).name === 'string'
        ))
        : [];
    }),
};

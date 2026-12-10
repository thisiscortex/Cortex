import { codexGet, codexPost, CodexApiError, getCodexAuth } from './codex-web';
import { isCodexCliLoginRequiredError } from './codex-cli-auth';
import { LOCKED_CHATS_PIN_HEADER } from './locked-chats-protocol';

/**
 * ChatGPT "Lock chat" (account-level, enforced by chatgpt.com). Cortex only
 * replays what the ChatGPT desktop app does; it keeps no PIN and no lock state.
 *
 * The PIN session is client-side: the server is stateless and expects
 * `chatgpt-project-id` + `x-openai-locked-chats-pin` on every call that touches
 * the locked project (proven in plans/web-chat-lock/03-api-proof.md). The PIN
 * therefore travels route body -> codex_api.py stdin -> one header, and is never
 * logged, cached or put in a URL/argv. This is unrelated to Cortex's own local
 * encrypted chat lock (lib/chat-lock/).
 */

export type LockedChatsErrorCode =
  | 'invalid_request'
  | 'no_pin'
  | 'invalid_pin'
  | 'pin_locked'
  | 'not_signed_in'
  | 'failed';

export class LockedChatsError extends Error {
  constructor(
    readonly code: LockedChatsErrorCode,
    message: string,
    readonly status: number,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'LockedChatsError';
  }
}

export interface LockedChatsStatus {
  hasPin: boolean;
  projectId: string | null;
  retryAfterSeconds: number | null;
}

export interface LockedChatSummary {
  id: string;
  name: string;
  updatedAt?: string;
  createdAt?: string;
}

const PIN_PATTERN = /^\d{4}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
const LOCKED_LIST_MAX_PAGES = 5;
const PROJECT_CACHE_MS = 10 * 60_000;

let projectCache: { accountId: string; projectId: string; expires: number } | null = null;

export function parseLockedChatsPin(value: unknown): string {
  if (typeof value !== 'string' || !PIN_PATTERN.test(value)) {
    throw new LockedChatsError('invalid_request', 'The ChatGPT account PIN is 4 digits.', 400);
  }
  return value;
}

export function parseLockedChatConversationId(value: unknown): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new LockedChatsError('invalid_request', 'Invalid conversation id.', 400);
  }
  return value;
}

function seconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

function isoTime(value: unknown): string | undefined {
  if (typeof value === 'number') return new Date(value * 1000).toISOString();
  return typeof value === 'string' && value ? value : undefined;
}

export async function codexLockedChatsStatus(): Promise<LockedChatsStatus> {
  try {
    const data = await codexGet('/backend-api/locked_chats/status');
    return {
      hasPin: data?.has_pin === true,
      projectId: typeof data?.project_id === 'string' ? data.project_id : null,
      retryAfterSeconds: seconds(data?.pin_lockout_retry_after_seconds),
    };
  } catch (error) {
    throw await toLockedChatsError(error);
  }
}

/** Map any upstream failure to a typed error. The PIN is scrubbed from the
 *  message defensively even though the server never echoes it. */
async function toLockedChatsError(error: unknown, pin?: string): Promise<LockedChatsError> {
  if (error instanceof LockedChatsError) return error;
  // PIN outcomes first: an `invalid_pin` is HTTP 401, which the login check
  // below would otherwise read as an expired Codex login.
  if (error instanceof CodexApiError) {
    if (error.status === 401 && error.code === 'invalid_pin') {
      return new LockedChatsError('invalid_pin', 'Incorrect PIN.', 401);
    }
    if (error.status === 429 || error.code === 'pin_locked') {
      const retry = await codexLockedChatsStatus().then((s) => s.retryAfterSeconds).catch(() => null);
      return new LockedChatsError('pin_locked', 'Too many incorrect PIN attempts. Try again later.', 429, retry);
    }
  }
  if (isCodexCliLoginRequiredError(error)) {
    return new LockedChatsError('not_signed_in', 'Codex is not signed in. Run codex login, then try again.', 401);
  }
  const raw = error instanceof Error ? error.message : String(error);
  const message = (pin ? raw.split(pin).join('••••') : raw).slice(0, 300);
  return new LockedChatsError('failed', message || 'ChatGPT rejected the request.', 502);
}

async function lockedProjectId(): Promise<string> {
  const accountId = getCodexAuth().accountId;
  if (projectCache && projectCache.accountId === accountId && projectCache.expires > Date.now()) {
    return projectCache.projectId;
  }
  const status = await codexLockedChatsStatus();
  if (!status.hasPin) {
    throw new LockedChatsError('no_pin', 'Set an account PIN in ChatGPT (Settings > Security) to use locked chats.', 409);
  }
  if (!status.projectId || !ID_PATTERN.test(status.projectId)) {
    throw new LockedChatsError('failed', 'ChatGPT did not return a locked-chats project.', 502);
  }
  projectCache = { accountId, projectId: status.projectId, expires: Date.now() + PROJECT_CACHE_MS };
  return status.projectId;
}

/** Checks the PIN (the app's own `/locked_chats/unlock` call; it creates no
 *  server session) so a wrong PIN is always reported as `invalid_pin`. */
export async function codexVerifyLockedChatsPin(pin: string): Promise<void> {
  try {
    await codexPost('/backend-api/locked_chats/unlock', { pin }, { headers: {} });
  } catch (error) {
    throw await toLockedChatsError(error, pin);
  }
}

/** Headers for reading or sending in a locked chat the user opened from Locked
 *  chats. The PIN is not re-verified per call (the server rejects a wrong PIN
 *  itself and these calls repeat while a chat is open), so a wrong PIN surfaces
 *  as the usual locked-chat error. */
export async function codexLockedAccess(pin: string): Promise<{ projectId: string; pin: string; headers: Record<string, string> }> {
  try {
    const projectId = await lockedProjectId();
    return { projectId, pin, headers: { 'chatgpt-project-id': projectId, 'x-openai-locked-chats-pin': pin } };
  } catch (error) {
    throw await toLockedChatsError(error, pin);
  }
}

/** Optional PIN of a conversation request; absent for ordinary chats. */
export function lockedChatsPinFromRequest(req: Request): string | null {
  const value = req.headers.get(LOCKED_CHATS_PIN_HEADER);
  return value ? parseLockedChatsPin(value) : null;
}

async function authorizedHeaders(pin: string): Promise<Record<string, string>> {
  const projectId = await lockedProjectId();
  await codexVerifyLockedChatsPin(pin);
  return { 'chatgpt-project-id': projectId, 'x-openai-locked-chats-pin': pin };
}

export async function codexLockConversation(conversationId: string, pin: string): Promise<void> {
  const id = parseLockedChatConversationId(conversationId);
  try {
    const headers = await authorizedHeaders(pin);
    await codexPost(`/backend-api/conversation/${id}/lock`, {}, { headers });
  } catch (error) {
    throw await toLockedChatsError(error, pin);
  }
}

/** The app calls this "unlock permanently": the chat leaves Locked chats and
 *  returns to the normal list until it is locked again. */
export async function codexUnlockConversation(conversationId: string, pin: string): Promise<void> {
  const id = parseLockedChatConversationId(conversationId);
  try {
    const headers = await authorizedHeaders(pin);
    await codexPost(`/backend-api/conversation/${id}/unlock_permanently`, {}, { headers });
  } catch (error) {
    throw await toLockedChatsError(error, pin);
  }
}

/** Titles of the locked chats. The server never returns locked chats from its
 *  search or recent list, so Cortex lists the locked project (PIN required) and
 *  matches titles locally. */
export async function codexListLockedConversations(pin: string): Promise<LockedChatSummary[]> {
  try {
    const headers = await authorizedHeaders(pin);
    const projectId = headers['chatgpt-project-id'];
    const out: LockedChatSummary[] = [];
    let cursor: string | number | null = 0;
    for (let page = 0; page < LOCKED_LIST_MAX_PAGES && cursor !== null; page += 1) {
      const data: any = await codexGet(
        `/backend-api/gizmos/${projectId}/conversations?cursor=${encodeURIComponent(String(cursor))}`,
        { headers },
      );
      const items: any[] = Array.isArray(data?.items) ? data.items : [];
      for (const item of items) {
        if (typeof item?.id !== 'string') continue;
        out.push({
          id: item.id,
          name: typeof item.title === 'string' && item.title ? item.title : 'Untitled',
          updatedAt: isoTime(item.update_time),
          createdAt: isoTime(item.create_time),
        });
      }
      const next: unknown = data?.cursor;
      cursor = items.length && (typeof next === 'string' || typeof next === 'number') ? next : null;
    }
    return out;
  } catch (error) {
    throw await toLockedChatsError(error, pin);
  }
}

/** HTTP shape shared by every locked-chats route. */
export function lockedChatsErrorResponse(error: unknown): {
  status: number;
  body: { error: { code: LockedChatsErrorCode; message: string; retryAfterSeconds?: number } };
} {
  const typed = error instanceof LockedChatsError
    ? error
    : new LockedChatsError('failed', 'Locked chats request failed.', 500);
  return {
    status: typed.status,
    body: {
      error: {
        code: typed.code,
        message: typed.message,
        ...(typed.retryAfterSeconds ? { retryAfterSeconds: typed.retryAfterSeconds } : {}),
      },
    },
  };
}

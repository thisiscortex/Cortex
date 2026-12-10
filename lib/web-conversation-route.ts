import { WebConversationBridgeError } from './web-conversation-bridge';
import { WEB_HISTORY_PROTOCOL_CHANGED_CODE } from './web-conversation-types';

const MAX_WEB_MESSAGE_BYTES = 64 * 1024;
const MAX_WEB_SEND_BODY_BYTES = MAX_WEB_MESSAGE_BYTES + 16 * 1024;

export function webConversationRouteError(error: unknown): {
  status: number;
  payload: { error: string; code: string; actionUrl?: string };
} {
  if (error instanceof WebConversationBridgeError) {
    return {
      status: error.status,
      payload: {
        error: error.message,
        code: error.code,
        ...(error.actionUrl ? { actionUrl: error.actionUrl } : {}),
      },
    };
  }
  const value = error as { message?: unknown; code?: unknown };
  const code = typeof value?.code === 'string' ? value.code : WEB_HISTORY_PROTOCOL_CHANGED_CODE;
  return {
    status: code === WEB_HISTORY_PROTOCOL_CHANGED_CODE ? 502 : 500,
    payload: {
      error: typeof value?.message === 'string' ? value.message : 'Web conversation request failed.',
      code,
    },
  };
}

export function boundedHistoryLimit(value: string | null): number {
  if (!value || !/^\d+$/.test(value)) return 50;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return 50;
  return Math.max(1, Math.min(100, parsed));
}

export function decodeHistoryCursor(value: string | null): number {
  if (!value) return 0;
  if (value.length > 128) return 0;
  try {
    const decoded = Buffer.from(value, 'base64url').toString('utf8');
    const match = /^offset:(\d+)$/.exec(decoded);
    if (!match) return 0;
    const offset = Number(match[1]);
    return Number.isSafeInteger(offset) && offset >= 0 && offset <= 100 ? offset : 0;
  } catch {
    return 0;
  }
}

export function encodeHistoryCursor(offset: number): string {
  return Buffer.from(`offset:${offset}`, 'utf8').toString('base64url');
}

export async function readWebConversationMessage(req: Request): Promise<
  | { ok: true; message: string }
  | { ok: false; status: number; payload: { error: string; code: string } }
> {
  const declaredLength = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WEB_SEND_BODY_BYTES) {
    return messageTooLarge();
  }

  const raw = await req.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_WEB_SEND_BODY_BYTES) return messageTooLarge();

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      status: 400,
      payload: { error: 'Invalid JSON request body.', code: 'WEB_HISTORY_INVALID_REQUEST' },
    };
  }

  const message = typeof (body as { message?: unknown })?.message === 'string'
    ? (body as { message: string }).message.trim()
    : '';
  if (!message) {
    return {
      ok: false,
      status: 400,
      payload: { error: 'Empty message.', code: 'WEB_CONVERSATION_EMPTY_MESSAGE' },
    };
  }
  if (Buffer.byteLength(message, 'utf8') > MAX_WEB_MESSAGE_BYTES) return messageTooLarge();
  return { ok: true, message };
}

function messageTooLarge(): {
  ok: false;
  status: number;
  payload: { error: string; code: string };
} {
  return {
    ok: false,
    status: 413,
    payload: {
      error: 'Message is too large. Gemini and Grok web messages are limited to 64 KiB.',
      code: 'WEB_CONVERSATION_MESSAGE_TOO_LARGE',
    },
  };
}

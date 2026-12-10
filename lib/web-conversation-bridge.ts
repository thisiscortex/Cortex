import type {
  WebConversationBridgeOperation,
  WebConversationBridgeReadOperation,
  WebConversationSource,
} from './web-conversation-types';
import { WEB_HISTORY_DESKTOP_REQUIRED_CODE } from './web-conversation-types';

const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:3221/api/internal-browser';
const READ_REQUEST_TIMEOUT_MS = 35_000;
const SEND_REQUEST_TIMEOUT_MS = 150_000;

export class WebConversationBridgeError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public actionUrl?: string,
  ) {
    super(message);
  }
}

export async function requestWebConversationBridge<T = any>(
  source: WebConversationSource,
  operation: WebConversationBridgeOperation,
  params: Record<string, unknown>,
): Promise<T> {
  const token = process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  if (!token) {
    throw new WebConversationBridgeError(
      'Gemini and Grok web history is available in the Cortex desktop app.',
      503,
      WEB_HISTORY_DESKTOP_REQUIRED_CODE,
    );
  }

  const bridgeUrl = normalizeBridgeUrl(process.env.ELECTRON_INTERNAL_BROWSER_URL) || DEFAULT_BRIDGE_URL;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    operation === 'send' ? SEND_REQUEST_TIMEOUT_MS : READ_REQUEST_TIMEOUT_MS,
  );
  try {
    const response = await fetch(bridgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cortex-Web-Conversation-Token': token,
      },
      body: JSON.stringify({ action: 'web-conversation', source, operation, params }),
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.error) {
      throw new WebConversationBridgeError(
        typeof data?.error === 'string' ? data.error : `Web history bridge failed (${response.status}).`,
        response.status || 502,
        typeof data?.code === 'string' ? data.code : 'WEB_HISTORY_BRIDGE_ERROR',
        typeof data?.actionUrl === 'string' ? data.actionUrl : undefined,
      );
    }
    return data as T;
  } catch (error) {
    if (error instanceof WebConversationBridgeError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new WebConversationBridgeError(
        operation === 'send'
          ? 'Web conversation send timed out. Refresh the conversation before retrying; the provider may still have accepted it.'
          : 'Web conversation history request timed out.',
        504,
        operation === 'send' ? 'WEB_CONVERSATION_SEND_TIMEOUT' : 'WEB_HISTORY_TIMEOUT',
      );
    }
    throw new WebConversationBridgeError(
      'Cortex could not reach its desktop web-history bridge.',
      503,
      WEB_HISTORY_DESKTOP_REQUIRED_CODE,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function readWebConversationBridge(
  source: WebConversationSource,
  operation: WebConversationBridgeReadOperation,
  params: Record<string, unknown>,
): Promise<any> {
  return requestWebConversationBridge(source, operation, params);
}

function normalizeBridgeUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) return null;
    url.pathname = '/api/internal-browser';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

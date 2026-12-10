import { ConversationMcpError } from './contract';

const SOURCE_ERROR_CODES = new Set([
  'CLAUDE_LOGIN_REQUIRED', 'CLAUDE_DESKTOP_REQUIRED', 'CODEX_CLI_LOGIN_REQUIRED',
  'WEB_HISTORY_DESKTOP_REQUIRED', 'WEB_HISTORY_PROTOCOL_CHANGED', 'WEB_HISTORY_RATE_LIMITED', 'WEB_HISTORY_UPSTREAM_ERROR',
  'GEMINI_WEB_LOGIN_REQUIRED', 'GEMINI_WEB_HISTORY_UNAVAILABLE', 'GROK_WEB_LOGIN_REQUIRED', 'GROK_WEB_NOT_READY',
  'catalog_unavailable', 'cursor_expired', 'invalid_request',
  ...['request_invalid', 'invalid_request', 'idempotency_conflict', 'conflict', 'source_changed', 'source_active', 'source_unavailable', 'target_unavailable', 'not_found', 'target_corrupt', 'reconciliation_required', 'history_invalid', 'history_unavailable', 'unavailable', 'prepare_failed'].map((code) => `fork_${code}`),
  ...['not_adopted', 'folder_fork', 'child_active', 'child_unavailable', 'nothing_to_merge', 'failed'].map((code) => `merge_${code}`),
]);

/** Fixed Cortex loopback routes only. Neither tool arguments nor remote data supply a URL. */
export async function conversationRoute(origin: string, route: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<any> {
  let response: Response;
  try {
    response = await fetch(`${origin}${route}`, {
      method, redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(body === undefined ? 45_000 : 15 * 60_000),
    });
  } catch {
    throw new ConversationMcpError(method === 'GET' ? 'source_unavailable' : 'outcome_unknown', method === 'GET' ? 'The history source is unavailable.' : 'The connection ended after dispatch; the outcome is unknown. Inspect the existing project/fork/merge before retrying.', 503);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (method !== 'GET' && response.status >= 500) throw new ConversationMcpError('outcome_unknown', 'The owning service failed after dispatch. Inspect the existing state before retrying.', response.status);
    const code = SOURCE_ERROR_CODES.has(data?.code) ? data.code : `source_http_${response.status}`;
    // Provider errors can include request headers/credentials. Preserve status/code, not raw text.
    throw new ConversationMcpError(code, 'The owning Cortex service refused this request. Check source login, availability, activity and directory requirements.', response.status);
  }
  if (data === null || typeof data !== 'object') throw new ConversationMcpError(method === 'GET' ? 'source_protocol_changed' : 'outcome_unknown', 'The owning service returned an invalid receipt.', 502);
  return data;
}

export function queryRoute(route: string, values: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined) query.set(key, String(value));
  return `${route}?${query}`;
}

export const WEB_HISTORY_ROUTES = {
  chatgpt: '/api/codex', claude: '/api/claude', gemini: '/api/gemini', 'grok-web': '/api/grok',
} as const;

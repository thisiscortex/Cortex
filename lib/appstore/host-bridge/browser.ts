import { HostCallError, type HostHandlers } from './capabilities';

const ACTION = 'app-background-page';
const BRIDGE_TOKEN_HEADER = 'x-cortex-app-browser-token';
const MAX_RESPONSE_BYTES = 512 * 1024;
const SESSION_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;

function bridgeUrl(): URL {
  const value = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  if (!value) throw new HostCallError('The Cortex desktop browser is unavailable.', 'host_browser_unavailable', 503);
  let url: URL;
  try { url = new URL(value); }
  catch { throw new HostCallError('The Cortex desktop browser is unavailable.', 'host_browser_unavailable', 503); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new HostCallError('The Cortex desktop browser endpoint is invalid.', 'host_browser_unavailable', 503);
  }
  url.pathname = '/api/internal-browser';
  url.search = '';
  url.hash = '';
  return url;
}

function stringParam(params: Record<string, unknown>, key: string, maximum: number): string {
  const value = params[key];
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new HostCallError(`${key} is invalid.`, 'invalid_browser_request', 400);
  }
  return value.trim();
}

function integerParam(params: Record<string, unknown>, key: string, fallback: number, minimum: number, maximum: number): number {
  if (params[key] === undefined) return fallback;
  const value = Number(params[key]);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new HostCallError(`${key} is invalid.`, 'invalid_browser_request', 400);
  }
  return value;
}

function requestBody(params: Record<string, unknown>, appId: string): Record<string, unknown> {
  const operation = stringParam(params, 'operation', 20);
  if (!['navigate', 'read', 'release'].includes(operation)) {
    throw new HostCallError('operation must be navigate, read, or release.', 'invalid_browser_request', 400);
  }
  const sessionKey = stringParam(params, 'sessionKey', 64);
  if (!SESSION_KEY.test(sessionKey)) {
    throw new HostCallError('sessionKey is invalid.', 'invalid_browser_request', 400);
  }
  const body: Record<string, unknown> = {
    action: ACTION,
    operation,
    appId,
    sessionKey,
    maxChars: integerParam(params, 'maxChars', 60_000, 1_000, 100_000),
    linkLimit: integerParam(params, 'linkLimit', 100, 0, 100),
  };
  if (params.linkHrefContains !== undefined) {
    body.linkHrefContains = stringParam(params, 'linkHrefContains', 256);
  }
  if (operation === 'navigate') body.url = stringParam(params, 'url', 8_192);
  return body;
}

/** POST one token-gated action to the Electron browser bridge. Shared by the
 * background-page and site-bridge handlers. */
export async function callBrowser(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  const token = process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  if (!token) throw new HostCallError('The Cortex desktop browser is unavailable.', 'host_browser_unavailable', 503);
  let response: Response;
  try {
    response = await fetch(bridgeUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', [BRIDGE_TOKEN_HEADER]: token },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new HostCallError('The Cortex desktop browser did not respond.', 'host_browser_unavailable', 503);
  }
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) {
    throw new HostCallError('The browser response is too large.', 'host_browser_response_too_large', 502);
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new HostCallError('The browser response is too large.', 'host_browser_response_too_large', 502);
  }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new HostCallError('The Cortex desktop browser returned unreadable data.', 'host_browser_bad_response', 502); }
  if (!response.ok) {
    const message = value && typeof value === 'object' && typeof (value as { error?: unknown }).error === 'string'
      ? (value as { error: string }).error
      : 'The Cortex desktop browser refused the request.';
    throw new HostCallError(message, 'host_browser_request_failed', response.status);
  }
  return value;
}

export function appBrowserHandlers(): HostHandlers {
  return {
    'browser.background': (params, context) => callBrowser(requestBody(params, context.appId), context.signal),
    'browser.backgroundClick': (params, context) => callBrowser({
      ...requestBody({ ...params, operation: 'read' }, context.appId),
      operation: 'click-button',
      buttonText: stringParam(params, 'buttonText', 120),
      expectedUrl: stringParam(params, 'expectedUrl', 8_192),
    }, context.signal),
  };
}

export async function releaseAppBackgroundPages(appId: string): Promise<void> {
  try {
    await callBrowser({ action: ACTION, operation: 'release-all', appId });
  } catch {
    // Browser cleanup is best effort here; Electron also drops pages on shutdown.
  }
}

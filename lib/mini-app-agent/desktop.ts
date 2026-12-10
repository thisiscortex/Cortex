// The Next server's way into Electron main for mini app actions: the same
// loopback desktop bridge and token the App Store lifecycle uses. Electron runs
// the action through the handler a click uses, native confirmation included.

import http from 'node:http';
import { MiniAppAgentError } from './contract';

export async function desktopMiniApp<T = Record<string, unknown>>(operation: string, input: unknown = null, timeoutMs = 20_000): Promise<T> {
  const endpoint = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  const token = process.env.ELECTRON_APP_APPROVAL_TOKEN;
  const unavailable = () => new MiniAppAgentError('desktop_required', 'This action needs the Cortex desktop app.', 409);
  if (!endpoint || !token) throw unavailable();
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw unavailable();
  // node:http, not fetch: a native build answers only when it is done, which can
  // be far beyond fetch's fixed five minute header timeout.
  const { status, data } = await post(url, token, JSON.stringify({ action: 'mini-app-agent', operation, input }), timeoutMs).catch(() => {
    throw new MiniAppAgentError('desktop_unverified', 'The desktop app did not answer. Read the app state before trying again.', 502);
  });
  if (status < 200 || status >= 300) {
    throw new MiniAppAgentError(String(data?.code || 'desktop_failed').toLowerCase(), String(data?.error || 'The desktop action failed.').slice(0, 500), status);
  }
  return data as T;
}

function post(url: URL, token: string, body: string, timeoutMs: number): Promise<{ status: number; data: Record<string, unknown> | null }> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'X-Cortex-Appstore-Token': token },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        let data: Record<string, unknown> | null = null;
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* an empty or broken answer */ }
        resolve({ status: response.statusCode ?? 0, data });
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}

export type MiniAppAgentEvent =
  | { type: 'changed' }
  | { type: 'removed'; entry: string | null }
  | { type: 'open-builder'; path: string | null }
  | { type: 'approval'; pending: boolean; sessionId: string | null; path: string | null };

/** Tells the open Cortex window that mini apps changed, or to show one in Builder. Never fails an action. */
export async function notifyWorkspace(event: MiniAppAgentEvent): Promise<boolean> {
  try {
    await desktopMiniApp('notify', event, 5_000);
    return true;
  } catch {
    return false;
  }
}

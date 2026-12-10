import type { DesktopAction, DesktopNativeSnapshot } from './types';

export class DesktopControlError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}
export async function callClaudeDesktopHost(sessionId: string, action?: DesktopAction, expectedSignature?: string): Promise<DesktopNativeSnapshot> {
  const url = process.env.ELECTRON_CLAUDE_DESKTOP_HOST_URL;
  const token = process.env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN;
  if (!url || !token || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || !/^[a-f0-9]{64}$/.test(token)) {
    throw new DesktopControlError('desktop_required', 503);
  }
  const response = await fetch(`${url}/${action ? 'action' : 'snapshot'}`, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sessionId, ...(action ? { action, expectedSignature } : {}) }),
  }).catch(() => { throw new DesktopControlError('host_unavailable', 503); });
  const text = await response.text();
  if (text.length > 32768) throw new DesktopControlError('invalid_host_response', 503);
  let value: DesktopNativeSnapshot & { error?: string };
  try { value = JSON.parse(text); } catch { throw new DesktopControlError('invalid_host_response', 503); }
  if (!response.ok) throw new DesktopControlError(value.error || value.status || 'host_unavailable', response.status);
  if (!value || typeof value !== 'object' || typeof value.status !== 'string') throw new DesktopControlError('invalid_host_response', 503);
  return value;
}

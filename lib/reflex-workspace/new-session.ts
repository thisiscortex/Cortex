/**
 * Runs one real turn through the loopback session route and reads back the new
 * session's identity. Loopback on purpose: the route owns validation, approval,
 * title jobs and notifications, and its module state is per bundle.
 */

export interface NewSessionResult {
  sessionId: string;
  slug: string;
}

export interface ParsedSessionStream {
  sessionId?: string;
  slug?: string;
  error?: string;
  completed: boolean;
}

export function parseSessionStream(text: string): ParsedSessionStream {
  const result: ParsedSessionStream = { completed: false };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let message: any;
    try { message = JSON.parse(line); } catch { continue; }
    if (message.type === 'error') { result.error = String(message.error || 'The turn failed.').slice(0, 300); continue; }
    if (message.type === 'session_identified' && typeof message.sessionId === 'string') result.sessionId = message.sessionId;
    if (message.type === 'done') {
      result.completed = true;
      if (typeof message.sessionId === 'string') result.sessionId = message.sessionId;
      if (typeof message.slug === 'string') result.slug = message.slug;
    }
  }
  return result;
}

export async function runNewSession(input: {
  origin: string;
  provider: string;
  cwd: string;
  message: string;
  timeoutMs: number;
}): Promise<NewSessionResult> {
  const response = await fetch(`${input.origin}/api/session/new?provider=${encodeURIComponent(input.provider)}`, {
    method: 'POST',
    headers: { Origin: input.origin, 'Content-Type': 'application/json', 'x-cortex-notification-owner': 'product' },
    body: JSON.stringify({
      message: input.message,
      cwd: input.cwd,
      provider: input.provider,
      ...(input.provider === 'codex' ? { permissionMode: 'default' } : {}),
    }),
    signal: AbortSignal.timeout(input.timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = '';
    try { detail = String(JSON.parse(text)?.error || ''); } catch { /* not JSON */ }
    throw new Error(detail || `Cortex returned HTTP ${response.status}.`);
  }
  const result = parseSessionStream(text);
  if (result.error) throw new Error(result.error);
  if (!result.completed || !result.sessionId || !result.slug) throw new Error('The turn ended before the session was saved.');
  return { sessionId: result.sessionId, slug: result.slug };
}

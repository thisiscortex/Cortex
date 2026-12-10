export type SessionOpenSurface = 'workspace' | 'popup';

export interface SessionOpenTarget {
  provider: 'claude' | 'codex' | 'meta' | 'local' | 'antigravity' | 'grok' | 'kimi';
  slug: string;
  sessionId: string;
  surface: SessionOpenSurface;
}

export interface SessionDraftOpenTarget {
  provider: SessionOpenTarget['provider'];
  draft: true;
  cwd?: string;
  sidebarFolderId?: string;
  surface: 'workspace';
}

export class SessionOpenBridgeError extends Error {
  constructor(readonly code: string, message: string, readonly status = 503) { super(message); }
}

function bridgeConfig(): { url: string; token: string } | null {
  const raw = process.env.ELECTRON_SESSION_OPEN_URL;
  const token = process.env.ELECTRON_SESSION_OPEN_TOKEN;
  if (!raw || !token || !/^[a-f0-9]{64}$/.test(token)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/'
      || url.username || url.password || url.search || url.hash) return null;
    return { url: url.origin, token };
  } catch { return null; }
}

async function requestOpen(target: SessionOpenTarget | SessionDraftOpenTarget): Promise<{ accepted: true; surface: SessionOpenSurface }> {
  const bridge = bridgeConfig();
  if (!bridge) throw new SessionOpenBridgeError('desktop_required', 'Opening a Cortex session window requires the desktop app.', 409);
  let response: Response;
  try {
    response = await fetch(`${bridge.url}/open`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify(target) });
  } catch {
    throw new SessionOpenBridgeError('session_open_outcome_unknown', 'The desktop open request ended before Cortex confirmed whether it was accepted. Do not retry automatically.');
  }
  const value = await response.json().catch(() => null);
  if (!response.ok || value?.accepted !== true || value?.surface !== target.surface) {
    throw new SessionOpenBridgeError(response.status === 503 ? 'session_open_failed' : 'session_open_protocol_error',
      'The Cortex desktop host did not accept this session open request.', response.status >= 400 ? response.status : 502);
  }
  return { accepted: true, surface: target.surface };
}

export function requestSessionOpen(target: SessionOpenTarget): Promise<{ accepted: true; surface: SessionOpenSurface }> {
  return requestOpen(target);
}

export function requestSessionDraftOpen(target: SessionDraftOpenTarget): Promise<{ accepted: true; surface: SessionOpenSurface }> {
  return requestOpen(target);
}

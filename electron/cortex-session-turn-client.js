// Headless client for the session turn route (`POST /api/session/...`), used
// by main-process callers that resume a session with no user at the renderer:
// scheduled native automations and the browser → session bridge.
//
// The route streams NDJSON (docs/INTERFACES.md). Approvals are denied: with no
// user present, only what Full mode or a remembered decision already covers
// may run. The last `done` event is the result; `error`, `auth_required` and
// `stopped` fail the turn.

class SessionTurnError extends Error {
  constructor(message, code) {
    super(message);
    if (code) this.code = code;
  }
}

async function consumeSessionNdjson(response, approvalUrl, { label = 'Session turn', onEvent, fetchImpl = fetch } = {}) {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new SessionTurnError(data?.error || `${label} failed (${response.status})`, data?.code || `http_${response.status}`);
  }
  if (!response.body) throw new SessionTurnError(`${label} returned no response stream`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamError = null;
  let result = null;
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      onEvent?.(event);
      if (event?.type === 'approval' && typeof event.id === 'string') {
        await fetchImpl(approvalUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: event.id, decision: 'deny' }),
        }).catch(() => {});
      }
      if (event?.type === 'done') result = event;
      if (event?.type === 'error' || event?.type === 'auth_required') {
        streamError = new SessionTurnError(event.error || event.message || `${label} failed`, event.code || event.type);
      }
      if (event?.type === 'stopped') streamError = new SessionTurnError(`${label} was stopped`, 'stopped');
    }
    if (done) break;
  }
  if (streamError) throw streamError;
  return result;
}

function sessionTurnUrls(appUrl, { slug, sessionId, provider }) {
  const base = `/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}`;
  const url = new URL(base, appUrl);
  url.searchParams.set('provider', provider);
  return { url, approvalUrl: new URL(`${base}/approval`, appUrl) };
}

module.exports = { SessionTurnError, consumeSessionNdjson, sessionTurnUrls };

import {
  DIAGNOSTIC_HEADER, DIAGNOSTIC_TTL_MS, diagnosticId, diagnosticTarget,
  retainDiagnostics, belongsToIncident, pruneDiagnostics, type DiagnosticEvent, type DiagnosticIncident,
} from './schema';

const events: DiagnosticEvent[] = [];
const responseIds = new WeakMap<Response, string>();

/** Observe only same-origin session GETs. Never read or clone a response body. */
export async function diagnosticFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const origin = typeof window !== 'undefined' ? window.location.origin : null;
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  const raw = input instanceof Request ? input.url : String(input);
  const target = origin && method.toUpperCase() === 'GET' ? diagnosticTarget(raw, origin) : null;
  if (!target) return fetch(input, init);
  // randomUUID is unavailable on insecure web-only origins. Observation must
  // still preserve the request; wrapped hosts can supply their own response ID.
  const requestId = typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : null;
  const startedAt = Date.now();
  try {
    // The host mints/echoes the correlation ID. Keep the request untouched,
    // including redirects: never forward a diagnostic header to another origin.
    const response = await fetch(input, init);
    const id = diagnosticId(response.headers.get(DIAGNOSTIC_HEADER)) ?? requestId;
    if (!id) return response;
    responseIds.set(response, id);
    retainDiagnostics(events, { requestId: id,
      method: 'GET', target, startedAt, durationMs: Date.now() - startedAt, outcome: 'http', status: response.status });
    return response;
  } catch (error) {
    if (requestId) retainDiagnostics(events, { requestId, method: 'GET', target, startedAt, durationMs: Date.now() - startedAt,
      outcome: error instanceof Error && error.name === 'TimeoutError' ? 'timeout'
        : error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'transport_error' });
    throw error;
  }
}

export function recordDiagnosticReadFailure(response: Response, phase: DiagnosticEvent['readFailure'], code?: unknown): void {
  const id = responseIds.get(response) ?? diagnosticId(response.headers.get(DIAGNOSTIC_HEADER));
  const event = id ? events.find(event => event.requestId === id) : undefined;
  if (!event) return;
  event.readFailure = phase;
  if (code === 'request_cancelled') event.outcome = 'cancelled';
  if (code === 'request_timeout') event.outcome = 'timeout';
  if (typeof code === 'string' && /^[a-z_]{1,80}$/.test(code)) event.errorCode = code;
  pruneDiagnostics(events);
}

/** Observe the caller's existing JSON read; never make an additional body read. */
export async function readDiagnosticJson(response: Response): Promise<any> {
  let value: any;
  try { value = await response.json(); }
  catch (error) {
    const code = error instanceof Error && error.name === 'AbortError' ? 'request_cancelled'
      : error instanceof Error && error.name === 'TimeoutError' ? 'request_timeout' : undefined;
    recordDiagnosticReadFailure(response, code ? 'body_read' : 'json_decode', code);
    throw error;
  }
  if (value && typeof value === 'object' && typeof value.error === 'string') {
    recordDiagnosticReadFailure(response, 'application_error', value.code);
  }
  return value;
}

/** Called at error presentation, so later polling cannot overwrite the incident. */
export function captureDiagnosticIncident(context: { url?: string; provider?: string; operation?: string }): DiagnosticIncident | null {
  if (typeof window === 'undefined') return null;
  const raw = context.url ?? (context.operation === 'Load session list' && context.provider
    ? `/api/session-catalog?provider=${encodeURIComponent(context.provider)}` : '');
  const target = diagnosticTarget(raw, window.location.origin);
  if (!target) return null;
  const capturedAt = Date.now();
  const requests = events.filter(event => event.startedAt >= capturedAt - DIAGNOSTIC_TTL_MS
    && belongsToIncident(event.target, target)).sort((a, b) => a.startedAt - b.startedAt).slice(-20);
  // Detached primitive-only snapshot; the collector owns no UI/transcript state.
  return JSON.parse(JSON.stringify({ version: 1, capturedAt, target, requests })) as DiagnosticIncident;
}

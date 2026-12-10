import { AsyncLocalStorage } from 'node:async_hooks';
import { DIAGNOSTIC_HEADER, DIAGNOSTIC_TTL_MS, diagnosticId, diagnosticTarget, retainDiagnostics,
  belongsToIncident, type DiagnosticIncident, type DiagnosticStage, type ServerDiagnostic } from './schema';

type DiagnosticStore = { active: AsyncLocalStorage<ServerDiagnostic>; events: ServerDiagnostic[] };
declare global { var __cortexSelfDebug: DiagnosticStore | undefined; }
const store = globalThis.__cortexSelfDebug ??= { active: new AsyncLocalStorage<ServerDiagnostic>(), events: [] };
const FACTS = new Set(['sourceAvailable', 'sessionIdMatches', 'requestedSlug', 'resolvedSlug', 'generation',
  'coverageComplete', 'rows', 'cache', 'parserArtifactSha256', 'hasCursor', 'compressed', 'status', 'code']);

export function recordSessionDiagnostic(stage: string, facts: Record<string, unknown> = {}): void {
  const active = store.active.getStore();
  if (!active || active.stages.length >= 16 || !/^[a-z_]{1,40}$/.test(stage)) return;
  const clean: DiagnosticStage['facts'] = {};
  for (const [key, value] of Object.entries(facts)) {
    if (!FACTS.has(key)) continue;
    if (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) clean[key] = value;
    else if (typeof value === 'string' && /^[\p{L}\p{N}_.:~-]{1,512}$/u.test(value)) clean[key] = value;
  }
  active.stages.push({ stage, at: Date.now(), facts: clean });
}

export function diagnosticErrorCode(code: string): void {
  const active = store.active.getStore();
  if (active && /^[a-z_]{1,80}$/.test(code)) active.errorCode = code;
}

/** ALS and ring are process-global because Next produces separate route bundles. */
export async function withSessionDiagnostics(request: Request, read: () => Promise<Response>): Promise<Response> {
  const target = diagnosticTarget(request.url, new URL(request.url).origin);
  if (!target) return read();
  const event: ServerDiagnostic = { requestId: diagnosticId(request.headers.get(DIAGNOSTIC_HEADER)) ?? crypto.randomUUID(),
    method: 'GET', target, startedAt: Date.now(), durationMs: 0, outcome: 'http', stages: [] };
  return store.active.run(event, async () => {
    recordSessionDiagnostic('route_start');
    try {
      const response = await read();
      event.status = response.status;
      recordSessionDiagnostic('route_complete', { status: response.status, code: event.errorCode });
      response.headers.set(DIAGNOSTIC_HEADER, event.requestId);
      return response;
    } catch (error) {
      event.outcome = error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'transport_error';
      recordSessionDiagnostic('route_failed');
      throw error;
    } finally {
      event.durationMs = Date.now() - event.startedAt;
      retainDiagnostics(store.events, event);
    }
  });
}

export function serverDiagnosticsForIncident(incident: DiagnosticIncident): ServerDiagnostic[] {
  const ids = new Set(incident.requests.map(event => event.requestId));
  return store.events.filter(event => event.startedAt >= Date.now() - DIAGNOSTIC_TTL_MS
    && ids.has(event.requestId) && belongsToIncident(event.target, incident.target))
    .sort((a, b) => a.startedAt - b.startedAt).slice(-20);
}

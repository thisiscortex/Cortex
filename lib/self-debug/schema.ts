import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';

export const DIAGNOSTIC_HEADER = 'x-cortex-diagnostic-id';
export const DIAGNOSTIC_TTL_MS = 10 * 60_000;
export const DIAGNOSTIC_MAX_EVENTS = 200;
export const DIAGNOSTIC_MAX_BYTES = 256 * 1024;
export type DiagnosticTarget = { provider: EngineKind; route: 'catalog' | 'page' | 'session'; slug?: string; sessionId?: string };
export type DiagnosticEvent = {
  requestId: string;
  method: 'GET';
  target: DiagnosticTarget;
  startedAt: number;
  durationMs: number;
  outcome: 'http' | 'transport_error' | 'cancelled' | 'timeout';
  status?: number;
  readFailure?: 'body_read' | 'json_decode' | 'application_error';
  errorCode?: string;
};
export type DiagnosticStage = { stage: string; at: number; facts: Record<string, string | number | boolean> };
export type ServerDiagnostic = DiagnosticEvent & { stages: DiagnosticStage[]; errorCode?: string };
export type DiagnosticIncident = { version: 1; capturedAt: number; target: DiagnosticTarget; requests: DiagnosticEvent[] };

export function diagnosticId(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;
}

function identity(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
    && !/[\s\x00-\x1f\x7f/\\?#]/.test(value) ? value : undefined;
}

export function diagnosticTarget(raw: string, origin: string): DiagnosticTarget | null {
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin) return null;
    const provider = url.searchParams.get('provider');
    if (!ENGINE_KINDS.includes(provider as EngineKind)) return null;
    if (url.pathname === '/api/session-catalog') return { provider: provider as EngineKind, route: 'catalog' };
    const match = /^\/api\/session\/([^/]+)\/([^/]+)(\/page)?$/.exec(url.pathname);
    if (!match) return null;
    // Runtime/settings/file-path reads are not transcript diagnostics.
    if (['runtime', 'metadata', 'filePath'].some(key => url.searchParams.has(key))) return null;
    const slug = identity(decodeURIComponent(match[1]));
    const sessionId = identity(decodeURIComponent(match[2]));
    return slug && sessionId ? { provider: provider as EngineKind, route: match[3] ? 'page' : 'session', slug, sessionId } : null;
  } catch { return null; }
}

export function sameDiagnosticScope(a: DiagnosticTarget, b: DiagnosticTarget): boolean {
  return a.provider === b.provider && a.sessionId === b.sessionId && a.slug === b.slug;
}

export function belongsToIncident(event: DiagnosticTarget, target: DiagnosticTarget): boolean {
  return sameDiagnosticScope(event, target)
    || target.route !== 'catalog' && event.route === 'catalog' && event.provider === target.provider;
}

export function normalizeIncident(value: unknown): DiagnosticIncident | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as DiagnosticIncident;
  const target = input.target;
  if (input.version !== 1 || !target || !ENGINE_KINDS.includes(target.provider)
    || !['catalog', 'page', 'session'].includes(target.route)) return null;
  if (target.route !== 'catalog' && (!identity(target.slug) || !identity(target.sessionId))) return null;
  const clean: DiagnosticTarget = target.route === 'catalog'
    ? { route: 'catalog', provider: target.provider }
    : { route: target.route, provider: target.provider, slug: target.slug, sessionId: target.sessionId };
  const requests: DiagnosticEvent[] = [];
  for (const event of Array.isArray(input.requests) ? input.requests.slice(-20) : []) {
    if (!event || event.method !== 'GET' || !diagnosticId(event.requestId) || !event.target || !belongsToIncident(event.target, clean)
      || !['http', 'transport_error', 'cancelled', 'timeout'].includes(event.outcome)
      || !Number.isFinite(event.startedAt) || !Number.isFinite(event.durationMs)) continue;
    const eventTarget: DiagnosticTarget = event.target.route === 'catalog'
      ? { route: 'catalog', provider: clean.provider } : clean;
    requests.push({ requestId: event.requestId, method: 'GET', target: eventTarget, startedAt: event.startedAt,
      durationMs: Math.min(600_000, Math.max(0, event.durationMs)), outcome: event.outcome,
      ...(Number.isInteger(event.status) && event.status! >= 100 && event.status! <= 599 ? { status: event.status } : {}),
      ...(['body_read', 'json_decode', 'application_error'].includes(event.readFailure!) ? { readFailure: event.readFailure } : {}),
      ...(typeof event.errorCode === 'string' && /^[a-z_]{1,80}$/.test(event.errorCode) ? { errorCode: event.errorCode } : {}) });
  }
  return { version: 1, capturedAt: Date.now(), target: clean, requests };
}

/** Bound memory without retaining request/response bodies or arbitrary objects. */
export function retainDiagnostics<T extends DiagnosticEvent>(events: T[], event: T, now = Date.now()): void {
  events.push(event);
  pruneDiagnostics(events, now);
}

export function pruneDiagnostics<T extends DiagnosticEvent>(events: T[], now = Date.now()): void {
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index].startedAt < now - DIAGNOSTIC_TTL_MS) events.splice(index, 1);
  }
  while (events.length && (events.length > DIAGNOSTIC_MAX_EVENTS
    || new TextEncoder().encode(JSON.stringify(events)).byteLength > DIAGNOSTIC_MAX_BYTES)) events.shift();
}

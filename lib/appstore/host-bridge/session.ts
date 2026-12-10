import path from 'node:path';
import { HostCallError, type HostHandlers } from './capabilities';
import { atomicWriteJson, readJsonFile } from '../fs';
import { APPS_ROOT } from '../paths';
import {
  AppSessionBindingError,
  cortexOrigin,
  resolveAppSessionIdentity,
  verifyAppSessionBinding,
  type AppSessionIdentity,
} from '../session-binding';

/**
 * API 1.12: `session.startTurn` and `program.status`.
 *
 * `session.startTurn` resumes a session the app holds a binding for (see
 * session-binding.ts) through the ordinary resume route, so the turn is a real
 * Cortex turn: the session lock applies, the sidebar shows it working, an open
 * chat reattaches, and the user sees the message in the transcript. Nobody is
 * guaranteed to be present, so approvals the turn raises are denied — the same
 * rule native scheduled tasks and Crucix follow. The session's own saved
 * permission mode applies; an app cannot raise it.
 *
 * The call answers as soon as the route accepts or refuses the turn; the stream
 * is drained in the background. A session that is already running a turn
 * answers `busy` so the app can retry — the resume route is a rejection gate,
 * not a queue.
 *
 * `program.status` is a heartbeat for an app's long-running program, shown to
 * the user as an indicator. It expires on its own, so a program that died
 * without saying so reads as stopped rather than running forever.
 */

const MAX_MESSAGE = 16 * 1024;
const MAX_MEMORY = 32 * 1024;
const STATUS_TTL_MS = 45_000;
const PROGRAM_STATES = ['running', 'stopped', 'error'] as const;

type ProgramState = (typeof PROGRAM_STATES)[number];

export interface AppProgramStatus {
  appId: string;
  state: ProgramState;
  label: string;
  detail: string;
  subscriptions: number;
  lastEventAt: string | null;
  sessions: AppSessionIdentity[];
  updatedAt: string;
  stale: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexAppProgramStatus: Map<string, Omit<AppProgramStatus, 'stale'>> | undefined;
}

// The last status is persisted so that after a Cortex restart a program that
// did not come back still shows as stopped, rather than its indicator vanishing.
function statusFile(): string {
  return path.join(APPS_ROOT, '.program-status.json');
}

function statuses(): Map<string, Omit<AppProgramStatus, 'stale'>> {
  if (!global.__cortexAppProgramStatus) {
    const saved = readJsonFile<Record<string, Omit<AppProgramStatus, 'stale'>>>(statusFile(), 256 * 1024) ?? {};
    global.__cortexAppProgramStatus = new Map(Object.entries(saved).filter(([, entry]) => entry && typeof entry.updatedAt === 'string'));
  }
  return global.__cortexAppProgramStatus;
}

function persistStatuses(): void {
  try {
    atomicWriteJson(statusFile(), Object.fromEntries(statuses()));
  } catch {
    // Display state only: a failed write costs the indicator after a restart.
  }
}

/** Every app's last reported program status; stale heartbeats read as stopped. */
export function appProgramStatuses(now = Date.now()): AppProgramStatus[] {
  return [...statuses().values()].map((entry) => {
    const stale = now - Date.parse(entry.updatedAt) > STATUS_TTL_MS;
    if (stale && entry.state === 'running') return { ...entry, stale, state: 'stopped', detail: 'no heartbeat' };
    return { ...entry, stale };
  });
}

function text(value: unknown, field: string, max: number, required: boolean): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max) {
    throw new HostCallError(`${field} must be a string of at most ${max} characters.`, 'invalid_params', 400);
  }
  return value;
}

function identityFor(binding: unknown, appId: string): AppSessionIdentity {
  try {
    return verifyAppSessionBinding(binding, appId);
  } catch (error) {
    if (error instanceof AppSessionBindingError) throw new HostCallError(error.message, error.code, 403);
    throw error;
  }
}

async function denyApprovals(stream: ReadableStreamDefaultReader<Uint8Array>, approvalUrl: string, pending: string): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = pending;
  const handle = async (line: string) => {
    let event: { type?: unknown; id?: unknown };
    try { event = JSON.parse(line); } catch { return; }
    if (event?.type === 'approval' && typeof event.id === 'string') {
      await fetch(approvalUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: event.id, decision: 'deny' }),
      }).catch(() => {});
    }
  };
  for (;;) {
    const { done, value } = await stream.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) if (line.trim()) await handle(line);
    if (done) break;
  }
}

async function startTurn(params: Record<string, unknown>, appId: string): Promise<unknown> {
  const bound = identityFor(params.binding, appId);
  const message = text(params.message, 'message', MAX_MESSAGE, true);
  const memory = text(params.memory, 'memory', MAX_MEMORY, false);

  const identity = resolveAppSessionIdentity(bound);
  if (!identity) {
    throw new HostCallError('That session has not been saved yet. Try again after its first turn finishes.', 'session_binding_unresolved', 409);
  }
  const origin = cortexOrigin();
  if (!origin) {
    throw new HostCallError('Cortex has not served a turn yet, so it cannot resume one.', 'cortex_origin_unknown', 503);
  }

  const routePath = `/api/session/${encodeURIComponent(identity.slug)}/${encodeURIComponent(identity.sessionId)}`;
  const url = new URL(routePath, origin);
  url.searchParams.set('provider', identity.provider);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, provider: identity.provider, ...(memory ? { browserMemory: memory } : {}) }),
  }).catch(() => null);
  if (!response) throw new HostCallError('Cortex could not be reached.', 'cortex_unreachable', 503);
  if (response.status === 409) return { status: 'busy' };
  if (!response.ok || !response.body) {
    return { status: 'rejected', httpStatus: response.status };
  }

  // Read up to the first event: the route reports a lost race for the session
  // lock in-stream, before any provider work starts.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let turnId: string | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const newline = buffer.indexOf('\n');
    if (newline < 0 && !done) continue;
    const first = (newline < 0 ? buffer : buffer.slice(0, newline)).trim();
    let event: { type?: unknown; code?: unknown; error?: unknown; turnId?: unknown } = {};
    try { event = JSON.parse(first); } catch { /* not JSON: treat as started */ }
    // Another turn, a context compaction or a CLI update holds the session:
    // all transient, so the app should retry rather than give up.
    const transient = (typeof event.code === 'string' && event.code.endsWith('_in_progress'))
      || (event.type === 'error' && /in progress/i.test(String(event.error || '')));
    if (transient) {
      void reader.cancel().catch(() => {});
      return { status: 'busy' };
    }
    if (event.type === 'error') {
      void reader.cancel().catch(() => {});
      return { status: 'rejected', error: String(event.error || 'turn failed') };
    }
    if (typeof event.turnId === 'string') turnId = event.turnId;
    buffer = newline < 0 ? '' : buffer.slice(newline + 1);
    if (done) return { status: 'started', turnId };
    break;
  }
  void denyApprovals(reader, new URL(`${routePath}/approval`, origin).toString(), buffer).catch(() => {});
  return { status: 'started', turnId, session: { provider: identity.provider, slug: identity.slug, sessionId: identity.sessionId } };
}

function programStatus(params: Record<string, unknown>, appId: string): unknown {
  const state = params.state;
  if (typeof state !== 'string' || !(PROGRAM_STATES as readonly string[]).includes(state)) {
    throw new HostCallError('state must be running, stopped or error.', 'invalid_params', 400);
  }
  const bindings = Array.isArray(params.bindings) ? params.bindings.slice(0, 32) : [];
  const sessions: AppSessionIdentity[] = [];
  const seen = new Set<string>();
  for (const binding of bindings) {
    let identity: AppSessionIdentity | null;
    try { identity = resolveAppSessionIdentity(verifyAppSessionBinding(binding, appId)); } catch { continue; }
    if (!identity) continue;
    const key = `${identity.provider}|${identity.slug}|${identity.sessionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sessions.push(identity);
  }
  const subscriptions = Number(params.subscriptions);
  const lastEventAt = typeof params.lastEventAt === 'string' && !Number.isNaN(Date.parse(params.lastEventAt))
    ? params.lastEventAt
    : null;
  statuses().set(appId, {
    appId,
    state: state as ProgramState,
    label: text(params.label, 'label', 80, false) || appId,
    detail: text(params.detail, 'detail', 400, false),
    subscriptions: Number.isSafeInteger(subscriptions) && subscriptions >= 0 ? subscriptions : 0,
    lastEventAt,
    sessions,
    updatedAt: new Date().toISOString(),
  });
  persistStatuses();
  return { recorded: true, ttlMs: STATUS_TTL_MS };
}

export function appSessionHandlers(): HostHandlers {
  return {
    'session.startTurn': (params, context) => startTurn(params, context.appId),
    'program.status': (params, context) => programStatus(params, context.appId),
  };
}

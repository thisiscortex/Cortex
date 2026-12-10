import { createHash } from 'node:crypto';
import path from 'node:path';
import { HostCallError, type HostHandlers } from './capabilities';
import { atomicWriteJson, readJsonFile } from '../fs';
import { enginePackageFor } from '../package-source';
import { APPS_ROOT } from '../paths';
import {
  ALERT_DURATION_SEC,
  ALERT_PLACEMENTS,
  ALERT_SOUNDS,
  MAX_ALERT_BODY_LINES,
  publishSessionNotification,
  sanitizeAlertBody,
  type SessionAppAlertHints,
} from '../../session-completion-feed';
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
 *
 * API 1.13 `notify` shows the user an alert — the same native notification and
 * in-app toast Cortex uses when a task finishes — tied to a session the app
 * holds a binding for, so clicking it opens that chat. The text is the app's,
 * so it is bounded, always shown under the app's name, rate limited, and
 * repeated text is dropped.
 *
 * API 1.14 lets `notify` carry presentation hints — `placement`, `sound`,
 * `durationSec` — from fixed sets only (no pixels, no sound files), and a body
 * of up to four lines. They are hints: the user's "let apps style alerts"
 * switch, a muted sound, or a switched-off alert kind always win.
 */

const MAX_MESSAGE = 16 * 1024;
const MAX_MEMORY = 32 * 1024;
const STATUS_TTL_MS = 45_000;
const PROGRAM_STATES = ['running', 'stopped', 'error'] as const;
const ALERT_TITLE_MAX = 80;
const ALERT_BODY_MAX = 300;
const ALERT_WINDOW_MS = 60_000;
const ALERTS_PER_WINDOW = 6;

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
  // eslint-disable-next-line no-var
  var __cortexAppAlerts: Map<string, { shown: number[]; recent: Map<string, number> }> | undefined;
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
    body: JSON.stringify({ message, provider: identity.provider, surface: 'appstore', ...(memory ? { browserMemory: memory } : {}) }),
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

function appDisplayName(appId: string): string {
  const resolved = enginePackageFor(appId);
  const name = resolved.handled && 'app' in resolved ? resolved.app.manifest.name : '';
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : appId;
}

/** Alert text as it is shown: one line, no control characters. */
function plainText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function oneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (!(allowed as readonly unknown[]).includes(value)) {
    throw new HostCallError(`${field} must be one of ${allowed.join(', ')}.`, 'invalid_params', 400);
  }
  return value as T;
}

function alertHints(params: Record<string, unknown>): SessionAppAlertHints | undefined {
  const hints: SessionAppAlertHints = {};
  const placement = oneOf(params.placement, 'placement', ALERT_PLACEMENTS);
  if (placement) hints.placement = placement;
  const sound = oneOf(params.sound, 'sound', ALERT_SOUNDS);
  if (sound && sound !== 'default') hints.sound = sound;
  if (params.durationSec !== undefined) {
    const value = params.durationSec;
    if (!Number.isInteger(value) || (value as number) < ALERT_DURATION_SEC.min || (value as number) > ALERT_DURATION_SEC.max) {
      throw new HostCallError(`durationSec must be a whole number from ${ALERT_DURATION_SEC.min} to ${ALERT_DURATION_SEC.max}.`, 'invalid_params', 400);
    }
    hints.durationSec = value as number;
  }
  return Object.keys(hints).length ? hints : undefined;
}

function notify(params: Record<string, unknown>, appId: string, now = Date.now()): unknown {
  const bound = identityFor(params.binding, appId);
  const title = plainText(text(params.title, 'title', ALERT_TITLE_MAX, true));
  const rawBody = text(params.body, 'body', ALERT_BODY_MAX, false);
  if (rawBody.split(/\r\n|\r|\n/).length > MAX_ALERT_BODY_LINES) {
    throw new HostCallError(`body must have at most ${MAX_ALERT_BODY_LINES} lines.`, 'invalid_params', 400);
  }
  const body = sanitizeAlertBody(rawBody);
  const hints = alertHints(params);
  if (!title) throw new HostCallError('title must have visible text.', 'invalid_params', 400);
  const identity = resolveAppSessionIdentity(bound);
  if (!identity) {
    throw new HostCallError('That session has not been saved yet. Try again after its first turn finishes.', 'session_binding_unresolved', 409);
  }

  global.__cortexAppAlerts ??= new Map();
  const limits = global.__cortexAppAlerts.get(appId) ?? { shown: [], recent: new Map<string, number>() };
  global.__cortexAppAlerts.set(appId, limits);
  limits.shown = limits.shown.filter((at) => now - at < ALERT_WINDOW_MS);
  for (const [key, at] of limits.recent) if (now - at >= ALERT_WINDOW_MS) limits.recent.delete(key);
  const textKey = createHash('sha256').update(`${identity.sessionId}\n${title}\n${body}`).digest('hex').slice(0, 32);
  // The same words again within the window add nothing for the user.
  if (limits.recent.has(textKey)) return { shown: false, reason: 'duplicate' };
  if (limits.shown.length >= ALERTS_PER_WINDOW) {
    throw new HostCallError(`At most ${ALERTS_PER_WINDOW} alerts a minute; this one was not shown.`, 'notify_rate_limited', 429);
  }

  const event = publishSessionNotification({
    kind: 'app_alert',
    activation: { type: 'durable', provider: identity.provider, slug: identity.slug, sessionId: identity.sessionId },
    label: appDisplayName(appId),
    alert: { appId, title, body, ...(hints ? { hints } : {}) },
    dedupKey: `alert:${appId}:${textKey}:${now}`,
  });
  if (!event) throw new HostCallError('The alert could not be shown.', 'invalid_params', 400);
  limits.shown.push(now);
  limits.recent.set(textKey, now);
  speakOnVoiceCall(identity, { appName: appDisplayName(appId), title, body });
  return { shown: true };
}

/**
 * A live voice call on the alert's own session speaks it too. Best effort and
 * invisible to the app: whether the user is on a call is not the app's to know.
 * Imported lazily so bundles that load the host bridge do not pull in the
 * realtime runtime; its call registry lives on globalThis, so any module
 * instance sees the live calls.
 */
function speakOnVoiceCall(identity: AppSessionIdentity, alert: { appName: string; title: string; body: string }): void {
  void import('../../voice/codex-realtime-session')
    .then(({ announceRealtimeAppAlert }) => announceRealtimeAppAlert(identity, alert))
    .catch(() => {});
}

export function appSessionHandlers(): HostHandlers {
  return {
    'session.startTurn': (params, context) => startTurn(params, context.appId),
    'program.status': (params, context) => programStatus(params, context.appId),
    'notify': (params, context) => notify(params, context.appId),
  };
}

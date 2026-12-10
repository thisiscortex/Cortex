import { randomUUID } from 'node:crypto';
import { ENGINE_KINDS, type EngineKind } from './engines/types';

const MAX_EVENTS = 128;
const EVENT_TTL_MS = 10 * 60 * 1000;
const MAX_IDENTITY_LENGTH = 512;
const MAX_LABEL_LENGTH = 120;
const MAX_BODY_LENGTH = 180;
const MAX_LABEL_BYTES = 80;
const MAX_BODY_BYTES = 160;
const ACTION_TTL_MS = 10 * 60 * 1000;
const FEED_KEY = Symbol.for('cortex.sessionNotificationFeed');

export type SessionCompletionOutcome = 'done' | 'stopped' | 'error';
export type SessionNotificationKind = 'task_completed' | 'approval_required' | 'question_required' | 'dot_message';

export interface SessionCompletionIdentity {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

/** A first turn is restorable to its owner, but never fabricated as a session. */
export type SessionNotificationActivation =
  | { type: 'durable'; provider: EngineKind; slug: string; sessionId: string }
  | { type: 'draft'; provider: EngineKind; draftId: string };

/** `dot_message` only: opens the ChatGPT dot's panel, never a session. */
export interface DotNotificationActivation { type: 'dot'; dotId: string }

export type NotificationActivation = SessionNotificationActivation | DotNotificationActivation;

export interface SessionNotificationEvent {
  seq: number;
  kind: SessionNotificationKind;
  /** A dot activation exactly when `kind` is `dot_message`. */
  activation: NotificationActivation;
  /** Sanitized session name used as the notification title. */
  label: string;
  /** First bounded paragraph of the completed assistant reply. */
  body: string;
  /** One-use approval capability; never persisted and never carries tool input. */
  action?: { type: 'allow_once'; token: string };
  emittedAt: number;
}

/** Compatibility name for callers that only care about final completion. */
export type SessionCompletionEvent = SessionNotificationEvent;

export interface SessionNotificationFeedRead {
  /**
   * Identifies this in-memory feed. It changes whenever the server process
   * starts over, which is how a long-lived reader tells a recreated feed —
   * numbered from 1 again — apart from one it is merely ahead of.
   */
  epoch: string;
  latestSeq: number;
  reset: boolean;
  events: SessionNotificationEvent[];
}

export type SessionCompletionFeedRead = SessionNotificationFeedRead;

interface NotificationFeedStore {
  epoch: string;
  latestSeq: number;
  events: SessionNotificationEvent[];
  /** Private, expiring control keys; never sent to Electron or a renderer. */
  dedup: Map<string, number>;
  actions?: Map<string, { approvalId: string; at: number }>;
  draftTargets?: Map<string, { activation: SessionNotificationActivation; at: number }>;
}

function getStore(): NotificationFeedStore {
  const root = globalThis as typeof globalThis & { [FEED_KEY]?: NotificationFeedStore };
  root[FEED_KEY] ||= { epoch: randomUUID(), latestSeq: 0, events: [], dedup: new Map() };
  // A feed created by an earlier module version (hot reload) predates epochs.
  root[FEED_KEY]!.epoch ||= randomUUID();
  return root[FEED_KEY]!;
}

function isBoundedIdentityPart(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_IDENTITY_LENGTH
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function isEngineKind(value: unknown): value is EngineKind {
  return typeof value === 'string' && (ENGINE_KINDS as readonly string[]).includes(value);
}

function isActivation(value: unknown): value is SessionNotificationActivation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<SessionNotificationActivation>;
  if (!isEngineKind(candidate.provider)) return false;
  if (candidate.type === 'durable') return isBoundedIdentityPart(candidate.slug) && isBoundedIdentityPart(candidate.sessionId);
  return candidate.type === 'draft' && isBoundedIdentityPart(candidate.draftId);
}

function isDotActivation(value: unknown): value is DotNotificationActivation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<DotNotificationActivation>;
  return candidate.type === 'dot' && isBoundedIdentityPart(candidate.dotId) && Object.keys(candidate).length === 2;
}

function pruneExpired(store: NotificationFeedStore, now: number): void {
  const cutoff = now - EVENT_TTL_MS;
  store.events = store.events.filter((event) => event.emittedAt >= cutoff).slice(-MAX_EVENTS);
  for (const [key, emittedAt] of store.dedup) {
    if (emittedAt < cutoff) store.dedup.delete(key);
  }
  const actionCutoff = now - ACTION_TTL_MS;
  for (const [token, action] of store.actions ?? []) if (action.at < actionCutoff) store.actions?.delete(token);
  for (const [key, target] of store.draftTargets ?? []) if (target.at < cutoff) store.draftTargets?.delete(key);
}

export function adoptNotificationDraft(draftId: string, target: SessionCompletionIdentity): void {
  const activation: SessionNotificationActivation = { type: 'durable', ...target };
  if (!isBoundedIdentityPart(draftId) || !isActivation(activation)) return;
  const store = getStore();
  pruneExpired(store, Date.now());
  store.draftTargets ??= new Map();
  store.draftTargets.set(draftId, { activation, at: Date.now() });
  while (store.draftTargets.size > MAX_EVENTS) store.draftTargets.delete(store.draftTargets.keys().next().value!);
}

export function resolveNotificationDraft(draftId: string): SessionNotificationActivation | null {
  if (!isBoundedIdentityPart(draftId)) return null;
  const store = getStore();
  pruneExpired(store, Date.now());
  const entry = store.draftTargets?.get(draftId);
  return entry ? { ...entry.activation } : null;
}

/** Redacts control characters and bounds a provider-derived workspace label. */
export function sanitizeSessionCompletionLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return truncateUtf8(value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_LENGTH), MAX_LABEL_BYTES);
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let result = '';
  for (const character of value) {
    if (Buffer.byteLength(result + character, 'utf8') > maxBytes) break;
    result += character;
  }
  return result;
}

/** Keep the first meaningful paragraph and bound notification-preview exposure. */
export function sanitizeSessionCompletionBody(value: unknown): string {
  if (typeof value !== 'string') return '';
  const paragraph = value
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((part) => part.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim())
    .find(Boolean) || '';
  return truncateUtf8(paragraph.slice(0, MAX_BODY_LENGTH), MAX_BODY_BYTES);
}

/**
 * Records the bounded metadata Electron needs for a native task/attention
 * notification. Prompt, answer, approval, command, question, cwd, and tool
 * input never cross this boundary. `dedupKey` is private process control data.
 */
export function publishSessionNotification(input: {
  kind: SessionNotificationKind;
  activation: NotificationActivation;
  label?: unknown;
  body?: unknown;
  approvalId?: unknown;
  dedupKey: string;
}): SessionNotificationEvent | null {
  if ((input.kind !== 'task_completed' && input.kind !== 'approval_required' && input.kind !== 'question_required' && input.kind !== 'dot_message')
    // A dot message opens a dot; every other kind opens a session.
    || !(input.kind === 'dot_message' ? isDotActivation(input.activation) : isActivation(input.activation))
    || !isBoundedIdentityPart(input.dedupKey)) return null;

  const now = Date.now();
  const store = getStore();
  pruneExpired(store, now);
  if (store.dedup.has(input.dedupKey)) return null;

  let action: SessionNotificationEvent['action'];
  if (input.kind === 'approval_required' && isBoundedIdentityPart(input.approvalId)) {
    const token = randomUUID();
    store.actions ??= new Map();
    store.actions.set(token, { approvalId: input.approvalId, at: now });
    action = { type: 'allow_once', token };
  }
  const event: SessionNotificationEvent = {
    seq: store.latestSeq + 1,
    kind: input.kind,
    activation: { ...input.activation } as NotificationActivation,
    label: sanitizeSessionCompletionLabel(input.label),
    body: sanitizeSessionCompletionBody(input.body),
    ...(action ? { action } : {}),
    emittedAt: now,
  };
  store.latestSeq = event.seq;
  store.events.push(event);
  store.dedup.set(input.dedupKey, now);
  pruneExpired(store, now);
  return { ...event, activation: { ...event.activation } as NotificationActivation };
}

/** Completion remains one event per final outer request, never per goal turn. */
export function publishSessionCompletion(input: SessionCompletionIdentity & {
  label?: unknown;
  body?: unknown;
  outcome: SessionCompletionOutcome;
  requestId?: string;
}): SessionCompletionEvent | null {
  if (input.outcome !== 'done') return null;
  return publishSessionNotification({
    kind: 'task_completed',
    activation: { type: 'durable', provider: input.provider, slug: input.slug, sessionId: input.sessionId },
    label: input.label,
    body: input.body,
    dedupKey: `completed:${input.requestId || crypto.randomUUID()}`,
  });
}

/** Consume a one-use native approval capability without exposing the approval id. */
export function consumeSessionNotificationAction(token: unknown): string | null {
  if (typeof token !== 'string' || !/^[0-9a-f-]{36}$/i.test(token)) return null;
  const store = getStore();
  pruneExpired(store, Date.now());
  const action = store.actions?.get(token);
  if (!action) return null;
  store.actions?.delete(token);
  return action.approvalId;
}

/** Reads a bounded cursor window. An omitted cursor establishes a baseline. */
export function readSessionNotifications(after: number | null): SessionNotificationFeedRead {
  const store = getStore();
  pruneExpired(store, Date.now());
  if (after === null) return { epoch: store.epoch, latestSeq: store.latestSeq, reset: false, events: [] };

  const firstRetainedSeq = store.events[0]?.seq ?? store.latestSeq + 1;
  if (after < firstRetainedSeq - 1) return { epoch: store.epoch, latestSeq: store.latestSeq, reset: true, events: [] };
  return {
    epoch: store.epoch,
    latestSeq: store.latestSeq,
    reset: false,
    events: store.events
      .filter((event) => event.seq > after)
      .map((event) => ({ ...event, activation: { ...event.activation } as NotificationActivation })),
  };
}

/** Deprecated compatibility alias while the old route is retained. */
export const readSessionCompletions = readSessionNotifications;

export const SESSION_COMPLETION_FEED_LIMITS = {
  maxEvents: MAX_EVENTS,
  eventTtlMs: EVENT_TTL_MS,
  maxIdentityLength: MAX_IDENTITY_LENGTH,
  maxLabelLength: MAX_LABEL_LENGTH,
  maxBodyLength: MAX_BODY_LENGTH,
  maxLabelBytes: MAX_LABEL_BYTES,
  maxBodyBytes: MAX_BODY_BYTES,
  actionTtlMs: ACTION_TTL_MS,
} as const;

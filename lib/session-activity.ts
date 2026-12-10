import { ENGINE_KINDS, type EngineKind } from './engines/types';

export const SESSION_ACTIVITY_MAX_ITEMS = 128;
export const SESSION_ACTIVITY_MAX_IDENTITY_LENGTH = 512;

export interface ActiveSessionActivity {
  provider: EngineKind;
  sessionId: string;
  startedAt: number;
}

export interface SessionActivitySnapshot {
  active: ActiveSessionActivity[];
  observedAt: number;
}

function isBoundedSessionId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= SESSION_ACTIVITY_MAX_IDENTITY_LENGTH
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function isEngineKind(value: unknown): value is EngineKind {
  return typeof value === 'string' && (ENGINE_KINDS as readonly string[]).includes(value);
}

export function isActiveSessionActivity(value: unknown): value is ActiveSessionActivity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const activity = value as Partial<ActiveSessionActivity>;
  return isEngineKind(activity.provider)
    && isBoundedSessionId(activity.sessionId)
    && typeof activity.startedAt === 'number'
    && Number.isSafeInteger(activity.startedAt)
    && activity.startedAt >= 0;
}

export function isSessionActivitySnapshot(value: unknown): value is SessionActivitySnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const snapshot = value as Partial<SessionActivitySnapshot>;
  return typeof snapshot.observedAt === 'number'
    && Number.isSafeInteger(snapshot.observedAt)
    && snapshot.observedAt >= 0
    && Array.isArray(snapshot.active)
    && snapshot.active.length <= SESSION_ACTIVITY_MAX_ITEMS
    && snapshot.active.every(isActiveSessionActivity);
}

/** A durable-session key; the NUL separator is excluded from validated ids. */
export function sessionActivityKey(provider: EngineKind, sessionId: string): string {
  return `${provider}\0${sessionId}`;
}

/**
 * Sessions whose turn ended since the user last looked. A session that just
 * stopped working joins unless it is on screen; working again or being looked
 * at removes it. Returns `unseen` itself when nothing changed.
 */
export function nextUnseenFinishedKeys(input: {
  unseen: ReadonlySet<string>;
  previousWorking: ReadonlySet<string>;
  working: ReadonlySet<string>;
  seenKey: string | null;
}): ReadonlySet<string> {
  const { unseen, previousWorking, working, seenKey } = input;
  const next = new Set(unseen);
  for (const key of previousWorking) if (!working.has(key)) next.add(key);
  for (const key of working) next.delete(key);
  if (seenKey) next.delete(seenKey);
  return next.size === unseen.size && [...next].every((key) => unseen.has(key)) ? unseen : next;
}

import fs from 'node:fs';
import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';
import type { EngineKind } from '@/lib/engines/types';
import { SESSION_PINS_FILE } from '@/lib/paths';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';

/**
 * Pinned sidebar sessions, modelled on the Codex desktop app's legacy
 * `pinned-thread-ids` global-state list: one ordered array per provider, a
 * new pin is appended to the end, unpinning removes it, and order is only
 * changed by an explicit reorder. Pins are Cortex display state — nothing is
 * written into provider-owned transcripts or Codex's own global state.
 */

const SCHEMA_VERSION = 1;
const MAX_IDENTITY_LENGTH = 512;
const MAX_PINS_PER_PROVIDER = 200;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export interface SessionPin {
  slug: string;
  sessionId: string;
}

interface StoredPin extends SessionPin {
  provider: EngineKind;
  pinnedAt: number;
}

interface SessionPinStore {
  schemaVersion: 1;
  pins: StoredPin[];
}

export class SessionPinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionPinError';
  }
}

function validIdentity(value: unknown): value is string {
  return typeof value === 'string' && !!value && value.length <= MAX_IDENTITY_LENGTH && !CONTROL_CHARACTERS.test(value);
}

function identity(value: unknown, label: string): string {
  if (!validIdentity(value)) throw new SessionPinError(`A valid ${label} is required.`);
  return value;
}

function validStoredPin(value: unknown): value is StoredPin {
  if (!value || typeof value !== 'object') return false;
  const pin = value as Partial<StoredPin>;
  return typeof pin.provider === 'string' && validIdentity(pin.slug) && validIdentity(pin.sessionId)
    && Number.isFinite(pin.pinnedAt);
}

function samePin(a: StoredPin, provider: EngineKind, slug: string, sessionId: string): boolean {
  return a.provider === provider && a.slug === slug && a.sessionId === sessionId;
}

function readStore(filePath: string): SessionPinStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<SessionPinStore>;
    if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.pins)) return { schemaVersion: SCHEMA_VERSION, pins: [] };
    return { schemaVersion: SCHEMA_VERSION, pins: parsed.pins.filter(validStoredPin) };
  } catch {
    // Missing or corrupt state is an empty pin list.
    return { schemaVersion: SCHEMA_VERSION, pins: [] };
  }
}

function writeStore(store: SessionPinStore, filePath: string): void {
  writePrivateStateFileInSharedDirectory(filePath, `${JSON.stringify(store, null, 2)}\n`);
}

/** Pins for one provider, in display order. */
export function readSessionPins(provider: EngineKind, filePath = SESSION_PINS_FILE): SessionPin[] {
  return readStore(filePath).pins
    .filter((pin) => pin.provider === provider && !isChatLockSessionProtected(provider, pin.sessionId))
    .map(({ slug, sessionId }) => ({ slug, sessionId }));
}

/** Pin (append to the end) or unpin a session. Returns the provider's pins after the change. */
export function setSessionPinned(
  provider: EngineKind,
  slugValue: unknown,
  sessionIdValue: unknown,
  pinned: boolean,
  filePath = SESSION_PINS_FILE,
): SessionPin[] {
  const slug = identity(slugValue, 'project slug');
  const sessionId = identity(sessionIdValue, 'session id');
  const store = readStore(filePath);
  const existing = store.pins.some((pin) => samePin(pin, provider, slug, sessionId));
  if (pinned === existing) return readSessionPins(provider, filePath);
  if (pinned) {
    const providerCount = store.pins.filter((pin) => pin.provider === provider).length;
    if (providerCount >= MAX_PINS_PER_PROVIDER) {
      throw new SessionPinError(`You can pin up to ${MAX_PINS_PER_PROVIDER} sessions. Unpin one to add another.`);
    }
    store.pins.push({ provider, slug, sessionId, pinnedAt: Date.now() });
  } else {
    store.pins = store.pins.filter((pin) => !samePin(pin, provider, slug, sessionId));
  }
  writeStore(store, filePath);
  return readSessionPins(provider, filePath);
}

/**
 * Move a pinned session before another pinned session (or to the end when
 * `beforeSessionId` is null), mirroring Codex's `beforeThreadId` reorder.
 */
export function moveSessionPin(
  provider: EngineKind,
  slugValue: unknown,
  sessionIdValue: unknown,
  before: SessionPin | null,
  filePath = SESSION_PINS_FILE,
): SessionPin[] {
  const slug = identity(slugValue, 'project slug');
  const sessionId = identity(sessionIdValue, 'session id');
  const store = readStore(filePath);
  const moving = store.pins.find((pin) => samePin(pin, provider, slug, sessionId));
  if (!moving) throw new SessionPinError('That session is not pinned.');
  const rest = store.pins.filter((pin) => pin !== moving);
  const beforeIndex = before
    ? rest.findIndex((pin) => samePin(pin, provider, identity(before.slug, 'project slug'), identity(before.sessionId, 'session id')))
    : -1;
  if (before && beforeIndex < 0) throw new SessionPinError('The target session is not pinned.');
  rest.splice(beforeIndex < 0 ? rest.length : beforeIndex, 0, moving);
  store.pins = rest;
  writeStore(store, filePath);
  return readSessionPins(provider, filePath);
}

/** Drop pins for deleted sessions, or for every session in a removed project. */
export function pruneSessionPins(
  provider: EngineKind,
  slugValue: unknown,
  sessionIds: readonly string[] | 'all',
  filePath = SESSION_PINS_FILE,
): void {
  const slug = identity(slugValue, 'project slug');
  const store = readStore(filePath);
  const drop = sessionIds === 'all' ? null : new Set(sessionIds);
  const pins = store.pins.filter((pin) => !(
    pin.provider === provider && pin.slug === slug && (drop === null || drop.has(pin.sessionId))
  ));
  if (pins.length === store.pins.length) return;
  writeStore({ schemaVersion: SCHEMA_VERSION, pins }, filePath);
}

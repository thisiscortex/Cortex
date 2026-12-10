import fs from 'node:fs';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { PROJECT_PINS_FILE } from '@/lib/paths';
import { movePinnedSlug } from '@/lib/project-pin-order';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';

const SCHEMA_VERSION = 1;
const MAX_IDENTITY_LENGTH = 512;
const MAX_PINS_PER_PROVIDER = 200;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export interface ProjectPin {
  slug: string;
  pinnedAt: number;
}

interface StoredProjectPin extends ProjectPin {
  provider: EngineKind;
}

interface ProjectPinStore {
  schemaVersion: 1;
  pins: StoredProjectPin[];
}

export class ProjectPinError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'ProjectPinError';
  }
}

function validSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTITY_LENGTH
    && !CONTROL_CHARACTERS.test(value);
}

function slugIdentity(value: unknown): string {
  if (!validSlug(value)) throw new ProjectPinError('A valid project slug is required.');
  return value;
}

function validStoredPin(value: unknown): value is StoredProjectPin {
  if (!value || typeof value !== 'object') return false;
  const pin = value as Partial<StoredProjectPin>;
  return ENGINE_KINDS.includes(pin.provider as EngineKind) && validSlug(pin.slug)
    && typeof pin.pinnedAt === 'number' && Number.isSafeInteger(pin.pinnedAt) && pin.pinnedAt >= 0;
}

function pinKey(pin: Pick<StoredProjectPin, 'provider' | 'slug'>): string {
  return `${pin.provider}\0${pin.slug}`;
}

function canonicalPins(values: readonly unknown[]): StoredProjectPin[] {
  const pins = new Map<string, StoredProjectPin>();
  for (const value of values) {
    if (!validStoredPin(value)) continue;
    const previous = pins.get(pinKey(value));
    if (!previous || value.pinnedAt > previous.pinnedAt) pins.set(pinKey(value), value);
  }
  const ordered = [...pins.values()].sort((left, right) => (
    right.pinnedAt - left.pinnedAt
    || left.provider.localeCompare(right.provider)
    || left.slug.localeCompare(right.slug)
  ));
  const counts = new Map<EngineKind, number>();
  return ordered.filter((pin) => {
    const count = counts.get(pin.provider) ?? 0;
    if (count >= MAX_PINS_PER_PROVIDER) return false;
    counts.set(pin.provider, count + 1);
    return true;
  });
}

function readStore(filePath: string): ProjectPinStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ProjectPinStore>;
    if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.pins)) {
      return { schemaVersion: SCHEMA_VERSION, pins: [] };
    }
    return { schemaVersion: SCHEMA_VERSION, pins: canonicalPins(parsed.pins) };
  } catch {
    return { schemaVersion: SCHEMA_VERSION, pins: [] };
  }
}

function writeStore(store: ProjectPinStore, filePath: string): void {
  writePrivateStateFileInSharedDirectory(filePath, `${JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    pins: canonicalPins(store.pins),
  }, null, 2)}\n`);
}

/** Visible ordering metadata for one provider, newest pin first. */
export function readProjectPins(provider: EngineKind, filePath = PROJECT_PINS_FILE): ProjectPin[] {
  return readStore(filePath).pins
    .filter((pin) => pin.provider === provider)
    .map(({ slug, pinnedAt }) => ({ slug, pinnedAt }));
}

/** Pin or unpin one project. Re-pinning an existing project preserves its rank. */
export function setProjectPinned(
  provider: EngineKind,
  slugValue: unknown,
  pinned: boolean,
  filePath = PROJECT_PINS_FILE,
): ProjectPin[] {
  const slug = slugIdentity(slugValue);
  const store = readStore(filePath);
  const existing = store.pins.some((pin) => pin.provider === provider && pin.slug === slug);
  if (pinned === existing) return readProjectPins(provider, filePath);

  if (pinned) {
    const providerPins = store.pins.filter((pin) => pin.provider === provider);
    if (providerPins.length >= MAX_PINS_PER_PROVIDER) {
      throw new ProjectPinError(`You can pin up to ${MAX_PINS_PER_PROVIDER} projects. Unpin one to add another.`);
    }
    const latest = providerPins.reduce((value, pin) => Math.max(value, pin.pinnedAt), -1);
    const pinnedAt = Math.max(Date.now(), latest + 1);
    if (!Number.isSafeInteger(pinnedAt)) throw new ProjectPinError('The project pin order is unavailable.');
    store.pins.push({ provider, slug, pinnedAt });
  } else {
    store.pins = store.pins.filter((pin) => pin.provider !== provider || pin.slug !== slug);
  }
  writeStore(store, filePath);
  return readProjectPins(provider, filePath);
}

/** Moves one pinned project in front of `before`, or to the end when it is null. */
export function moveProjectPin(
  provider: EngineKind,
  slugValue: unknown,
  beforeValue: unknown,
  filePath = PROJECT_PINS_FILE,
): ProjectPin[] {
  const slug = slugIdentity(slugValue);
  const before = beforeValue === null ? null : slugIdentity(beforeValue);
  const store = readStore(filePath);
  const own = store.pins.filter((pin) => pin.provider === provider);
  const order = own.map((pin) => pin.slug);
  if (!order.includes(slug) || (before !== null && !order.includes(before))) {
    throw new ProjectPinError('The pinned project is no longer available.', 404);
  }
  // Reassign the existing ranks, so a later pin still lands first.
  const next = movePinnedSlug(order, slug, before);
  const ranks = new Map<string, number>();
  let floor = -1;
  for (let index = next.length - 1; index >= 0; index -= 1) {
    floor = Math.max(own[index].pinnedAt, floor + 1);
    ranks.set(next[index], floor);
  }
  writeStore({
    schemaVersion: SCHEMA_VERSION,
    pins: store.pins.map((pin) => pin.provider === provider ? { ...pin, pinnedAt: ranks.get(pin.slug)! } : pin),
  }, filePath);
  return readProjectPins(provider, filePath);
}

/** Remove one provider/project preference after refreshed readback proves the project empty. */
export function pruneProjectPin(
  provider: EngineKind,
  slugValue: unknown,
  filePath = PROJECT_PINS_FILE,
): void {
  const slug = slugIdentity(slugValue);
  const store = readStore(filePath);
  const pins = store.pins.filter((pin) => pin.provider !== provider || pin.slug !== slug);
  if (pins.length === store.pins.length) return;
  writeStore({ schemaVersion: SCHEMA_VERSION, pins }, filePath);
}

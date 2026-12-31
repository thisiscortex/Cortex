import fs from 'node:fs';
import path from 'node:path';
import { REFLEX_WORKSPACES_FILE } from '@/lib/paths';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';

/** Which things that happen on a channel wake which Reflex. */

export const REFLEX_ACCESS_FILE = path.join(path.dirname(REFLEX_WORKSPACES_FILE), 'reflex-access.json');

/** Things that happen on a channel and can wake a Reflex by themselves. */
export const REFLEX_EVENTS = ['whatsapp-call', 'whatsapp-message', 'whatsapp-group', 'phone-call'] as const;
export type ReflexEvent = (typeof REFLEX_EVENTS)[number];

export interface ReflexSources {
  readonly events: readonly ReflexEvent[];
  /** Pass the sender's name and message text to the run, not only the number. */
  readonly details: boolean;
}

export interface ReflexAccess {
  /** Keyed by workspace id. A workspace that is not listed has no event source. */
  readonly sources?: Readonly<Record<string, ReflexSources>>;
}

export const isReflexEvent = (value: unknown): value is ReflexEvent => (REFLEX_EVENTS as readonly unknown[]).includes(value);

function readSources(value: unknown): Record<string, ReflexSources> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, Partial<ReflexSources>>).flatMap(([id, entry]) => {
    const events = Array.isArray(entry?.events) ? [...new Set(entry.events.filter(isReflexEvent))] : [];
    return events.length && id.length <= 128 ? [[id, { events, details: entry.details === true }]] : [];
  }));
}

/** International form only: a local "0..." number is ambiguous between countries. */
export function normalizeNumber(value: unknown): string {
  const match = String(value ?? '').replace(/[\s().-]/g, '').match(/^(?:\+|00)([1-9]\d{6,14})$/);
  return match ? `+${match[1]}` : '';
}

export function readReflexAccess(file = REFLEX_ACCESS_FILE): ReflexAccess {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ReflexAccess>;
    return { sources: readSources(value.sources) };
  } catch {
    // Missing or unreadable: nothing is connected.
    return { sources: {} };
  }
}

export function writeReflexAccess(input: { sources?: unknown }, file = REFLEX_ACCESS_FILE): ReflexAccess {
  const access: ReflexAccess = { sources: readSources(input.sources) };
  writePrivateStateFileInSharedDirectory(file, `${JSON.stringify(access, null, 2)}\n`);
  return access;
}

/** Sets one workspace's event sources and keeps everything else; no events removes them. */
export function setReflexSources(workspaceId: string, sources: ReflexSources, file = REFLEX_ACCESS_FILE): ReflexAccess {
  const current = readReflexAccess(file);
  return writeReflexAccess({ ...current, sources: { ...current.sources, [workspaceId]: sources } }, file);
}

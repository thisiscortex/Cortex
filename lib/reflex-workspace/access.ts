import fs from 'node:fs';
import path from 'node:path';
import { REFLEX_WORKSPACES_FILE } from '@/lib/paths';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';
import type { ReflexWorkspaceRecord } from './store';

/**
 * Who may fire which Reflex. There are two levels: `trusted`, the owner's own
 * phone numbers, and `public`, everyone else. The level is decided here, from
 * the channel and sender, never from anything the caller or a model says.
 */

export const REFLEX_ACCESS_FILE = path.join(path.dirname(REFLEX_WORKSPACES_FILE), 'reflex-access.json');
export const REFLEX_CHANNELS = ['callbot', 'whatsapp', 'call-assistant'] as const;
export const MAX_TRUSTED_NUMBERS = 20;

export type ReflexChannel = (typeof REFLEX_CHANNELS)[number];
export type ReflexLevel = 'trusted' | 'public';

/** Things that happen on a channel and can wake a Reflex by themselves. */
export const REFLEX_EVENTS = ['whatsapp-call', 'whatsapp-message', 'whatsapp-group', 'phone-call'] as const;
export type ReflexEvent = (typeof REFLEX_EVENTS)[number];

export interface ReflexSources {
  readonly events: readonly ReflexEvent[];
  /** Pass the sender's name and message text to the run, not only the number. */
  readonly details: boolean;
}

export interface ReflexAccess {
  readonly trustedNumbers: readonly string[];
  /** Ids of the workspaces offered to everyone. All others are trusted only. */
  readonly publicWorkspaces: readonly string[];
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
    return {
      trustedNumbers: (Array.isArray(value.trustedNumbers) ? value.trustedNumbers : []).map(normalizeNumber).filter(Boolean),
      publicWorkspaces: (Array.isArray(value.publicWorkspaces) ? value.publicWorkspaces : []).filter((id) => typeof id === 'string'),
      sources: readSources(value.sources),
    };
  } catch {
    // Missing or unreadable: nobody is trusted and nothing is public.
    return { trustedNumbers: [], publicWorkspaces: [], sources: {} };
  }
}

/** Refuses the whole change on a bad number, so none is dropped unnoticed. */
export function writeReflexAccess(input: { trustedNumbers?: unknown; publicWorkspaces?: unknown; sources?: unknown }, file = REFLEX_ACCESS_FILE): ReflexAccess {
  const numbers = Array.isArray(input.trustedNumbers) ? input.trustedNumbers.filter((item) => String(item).trim()) : [];
  const invalid = numbers.find((item) => !normalizeNumber(item));
  if (invalid !== undefined) throw new Error(`Use the international format, for example +1 415 555 0123: ${String(invalid).slice(0, 40)}`);
  if (numbers.length > MAX_TRUSTED_NUMBERS) throw new Error(`At most ${MAX_TRUSTED_NUMBERS} trusted numbers.`);
  const access: ReflexAccess = {
    trustedNumbers: [...new Set(numbers.map(normalizeNumber))],
    publicWorkspaces: Array.isArray(input.publicWorkspaces)
      ? [...new Set(input.publicWorkspaces.filter((id): id is string => typeof id === 'string' && id.length <= 128))]
      : [],
    sources: readSources(input.sources),
  };
  writePrivateStateFileInSharedDirectory(file, `${JSON.stringify(access, null, 2)}\n`);
  return access;
}

/** Sets one workspace's event sources and keeps everything else; no events removes them. */
export function setReflexSources(workspaceId: string, sources: ReflexSources, file = REFLEX_ACCESS_FILE): ReflexAccess {
  const current = readReflexAccess(file);
  return writeReflexAccess({ ...current, sources: { ...current.sources, [workspaceId]: sources } }, file);
}

/**
 * A phone call's caller ID can be forged, so Call Assistant never grants
 * trust. WhatsApp identifies the account itself.
 */
export function reflexLevel(channel: unknown, from: unknown, access: ReflexAccess): ReflexLevel {
  if (channel !== 'callbot' && channel !== 'whatsapp') return 'public';
  const number = normalizeNumber(from);
  return number && access.trustedNumbers.includes(number) ? 'trusted' : 'public';
}

export function workspacesFor(level: ReflexLevel, workspaces: readonly ReflexWorkspaceRecord[], access: ReflexAccess): ReflexWorkspaceRecord[] {
  return level === 'trusted' ? [...workspaces] : workspaces.filter((workspace) => access.publicWorkspaces.includes(workspace.id));
}

import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import { writePrivateStateFile } from '@/lib/private-state';
import { SESSION_FORKS_DIR } from '@/lib/paths';
import type { ChatMessage } from '@/lib/types';
import { projectSessionForkMessages } from './history';
import { readSessionForkLineage } from './inherited';
import { findSessionForkByTarget } from './target-store';
import type { SessionForkSourceRef } from './types';

/**
 * Timestamp and model of each inherited message, for rendering only. They live
 * beside the archive: the archive itself is strictly role+text, and older app
 * versions reject one carrying extra fields.
 */
const FILE_NAME = 'message-display.json';

type DisplayRow = { readonly timestamp?: string | number; readonly model?: string };
/** `null` marks a message whose source row could not be identified. */
type DisplayRows = readonly (DisplayRow | null)[];
type ReadSource = (source: SessionForkSourceRef) => readonly ChatMessage[];

const readSourceTranscript: ReadSource = (source) => (
  getEngine(source.provider).readSession(source.slug, source.sessionId, { full: true }).messages
);

function displayRow(message: ChatMessage): DisplayRow {
  return {
    ...(typeof message.timestamp === 'string' || typeof message.timestamp === 'number' ? { timestamp: message.timestamp } : {}),
    ...(typeof message.model === 'string' ? { model: message.model } : {}),
  };
}

function readStored(filePath: string, digest: string, count: number): DisplayRows | null {
  try {
    if (!fs.lstatSync(filePath).isFile()) return null;
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { version?: unknown; messagesDigest?: unknown; rows?: unknown };
    if (value.version !== 1 || value.messagesDigest !== digest || !Array.isArray(value.rows) || value.rows.length !== count
      || !value.rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) return null;
    return (value.rows as ChatMessage[]).map(displayRow);
  } catch {
    return null;
  }
}

function resolveRows(forkId: string, root: string, readSource: ReadSource, seen: ReadonlySet<string>): DisplayRows {
  const { manifest, messages } = readSessionForkLineage({ forkId, root });
  const filePath = path.join(path.resolve(root), forkId, FILE_NAME);
  const stored = readStored(filePath, manifest.messagesDigest, messages.length);
  if (stored) return stored;

  const source = manifest.boundary.source;
  const visited = new Set(seen).add(forkId);
  let inherited: DisplayRows = [];
  const ancestorId = findSessionForkByTarget({ provider: source.provider, sessionId: source.sessionId, root });
  if (ancestorId && !visited.has(ancestorId)) {
    try { inherited = resolveRows(ancestorId, root, readSourceTranscript, visited); } catch { /* Unreadable ancestor: it contributed no messages. */ }
  }
  if (inherited.length > messages.length) inherited = [];

  let sourceMessages: readonly ChatMessage[] = [];
  try { sourceMessages = readSource(source); } catch { /* Deleted or locked parent: its dates stay unknown. */ }
  const rows: DisplayRows = [...inherited, ...messages.slice(inherited.length).map((message, index) => {
    const original = sourceMessages[index];
    if (!original) return null;
    const [projected] = projectSessionForkMessages([original]);
    return projected.role === message.role && projected.text === message.text ? displayRow(original) : null;
  })];

  // Only a complete answer is kept, so a parent that is unreadable now is retried later.
  if (rows.length && !rows.includes(null)) {
    try {
      writePrivateStateFile(filePath, `${JSON.stringify({ version: 1, messagesDigest: manifest.messagesDigest, rows })}\n`);
    } catch { /* Display-only: recomputed on the next read. */ }
  }
  return rows;
}

/** Record dates while the parent is known to be readable, so they survive its deletion. */
export function captureSessionForkDisplayMetadata(input: {
  readonly forkId: string;
  readonly sourceMessages: readonly ChatMessage[];
  readonly root?: string;
}): void {
  try {
    resolveRows(input.forkId, input.root || SESSION_FORKS_DIR, () => input.sourceMessages, new Set());
  } catch { /* Display-only: it must never fail a fork. */ }
}

/** Attach known dates and models to one page of inherited messages starting at `start`. */
export function withSessionForkDisplayMetadata(input: {
  readonly forkId: string;
  readonly start: number;
  readonly messages: readonly ChatMessage[];
  readonly root?: string;
}): readonly ChatMessage[] {
  if (!input.messages.length) return input.messages;
  try {
    const rows = resolveRows(input.forkId, input.root || SESSION_FORKS_DIR, readSourceTranscript, new Set());
    return input.messages.map((message, index) => ({ ...message, ...rows[input.start + index] }));
  } catch {
    return input.messages;
  }
}

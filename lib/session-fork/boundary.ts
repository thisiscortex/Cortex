import { createHash } from 'node:crypto';
import type { ChatMessage } from '@/lib/types';
import { projectSessionForkMessages } from './history';
import type { SessionForkBoundary, SessionForkSourceRef } from './types';

export class SessionForkBoundaryError extends Error {
  constructor(
    readonly code: 'active_cutoff' | 'invalid_cutoff' | 'unserializable_prefix' | 'stale_boundary',
    message: string,
  ) {
    super(message);
    this.name = 'SessionForkBoundaryError';
  }
}

export interface CreateSessionForkBoundaryInput {
  readonly source: SessionForkSourceRef;
  readonly sourceRevision: string;
  readonly messages: readonly ChatMessage[];
  /** Adapter-derived completed prefix length, never a renderer-visible ordinal. */
  readonly completedMessageCount: number;
  readonly activeTurn: boolean;
  readonly providerTurnId?: string;
  readonly recordStartByte?: number;
  readonly recordEndByte?: number;
}

function canonicalPrefix(messages: readonly ChatMessage[], count: number): string {
  try {
    return JSON.stringify(projectSessionForkMessages(messages.slice(0, count)));
  } catch {
    throw new SessionForkBoundaryError('unserializable_prefix', 'The completed transcript prefix cannot be serialized.');
  }
}

/**
 * The canonical prefix bytes and their digest together. The archive a snapshot
 * publishes is exactly these bytes, so computing them once lets the caller
 * verify the boundary and write the archive without projecting, serializing
 * and hashing the same prefix twice.
 */
export function sessionForkCanonicalPrefix(messages: readonly ChatMessage[]): {
  readonly canonical: string;
  readonly digest: string;
} {
  const canonical = canonicalPrefix(messages, messages.length);
  return { canonical, digest: createHash('sha256').update(canonical, 'utf8').digest('hex') };
}

export function sessionForkPrefixDigest(messages: readonly ChatMessage[]): string {
  return sessionForkCanonicalPrefix(messages).digest;
}

/** Build an immutable exact cutoff from adapter-owned completed-prefix facts. */
export function createSessionForkBoundary(input: CreateSessionForkBoundaryInput): SessionForkBoundary {
  if (input.activeTurn) {
    throw new SessionForkBoundaryError('active_cutoff', 'A running parent has no stable completed fork boundary.');
  }
  if (!Number.isSafeInteger(input.completedMessageCount)
    || input.completedMessageCount < 1
    || input.completedMessageCount > input.messages.length
    || !input.sourceRevision) {
    throw new SessionForkBoundaryError('invalid_cutoff', 'The completed fork cutoff is invalid.');
  }
  const prefixDigest = createHash('sha256').update(canonicalPrefix(input.messages, input.completedMessageCount), 'utf8').digest('hex');
  return Object.freeze({
    version: 1,
    source: Object.freeze({ ...input.source }),
    sourceRevision: input.sourceRevision,
    prefixDigest,
    completed: true,
    ...(input.providerTurnId ? { providerTurnId: input.providerTurnId } : {}),
    ...(input.recordStartByte === undefined ? {} : { recordStartByte: input.recordStartByte }),
    ...(input.recordEndByte === undefined ? {} : { recordEndByte: input.recordEndByte }),
  });
}

/** Recompute and compare a host-minted boundary before snapshot/create. */
export function assertSessionForkBoundaryCurrent(
  boundary: SessionForkBoundary,
  input: CreateSessionForkBoundaryInput,
): void {
  const current = createSessionForkBoundary(input);
  const sameSource = current.source.provider === boundary.source.provider
    && current.source.providerHomeKey === boundary.source.providerHomeKey
    && current.source.sessionId === boundary.source.sessionId
    && current.source.slug === boundary.source.slug;
  if (!sameSource
    || current.sourceRevision !== boundary.sourceRevision
    || current.prefixDigest !== boundary.prefixDigest
    || current.providerTurnId !== boundary.providerTurnId
    || current.recordStartByte !== boundary.recordStartByte
    || current.recordEndByte !== boundary.recordEndByte) {
    throw new SessionForkBoundaryError('stale_boundary', 'The fork boundary no longer matches the source transcript.');
  }
}

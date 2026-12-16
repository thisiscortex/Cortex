import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import { resolveSessionDirectory } from '@/lib/engines/session-directory';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { isSessionTurnQuarantined, sessionTurnOwner } from '@/lib/session-turn-gate';
import { createSessionForkBoundary, SessionForkBoundaryError } from './boundary';
import { captureSessionForkDisplayMetadata } from './display-metadata';
import { prepareDurablePortableForkDraft } from './durable-prepare';
import { sessionForkRequestDigest } from './idempotency';
import { sessionForkInheritedMessages } from './inherited';
import { SESSION_FORK_CAPABILITIES } from './registry';
import { isSessionForkMessageCutoff } from './message-cutoff';
import { resolveSessionForkMessageCount } from './resolve-message-cutoff';
import { captureCortexSessionMetadata } from '@/lib/session-metadata/store';

export class SessionForkServiceError extends Error {
  constructor(readonly code: 'invalid_request' | 'source_unavailable' | 'source_active' | 'source_changed' | 'target_unavailable' | 'conflict', message: string) {
    super(message);
    this.name = 'SessionForkServiceError';
  }
}

function validText(value: string): boolean {
  return value.length > 0 && value.length <= 512 && !value.includes('\0');
}

function revision(stat: fs.Stats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

export function prepareSessionForkRequest(input: {
  readonly sourceProvider: EngineKind;
  readonly sourceSlug: string;
  readonly sourceSessionId: string;
  readonly targetProvider: EngineKind;
  readonly clientRequestId: string;
  readonly cutoff?: unknown;
  readonly root?: string;
  readonly engine?: Engine;
  readonly providerHomeKey?: string;
  readonly cwd?: string;
  readonly forkId?: string;
}) {
  if (![input.sourceSlug, input.sourceSessionId, input.clientRequestId].every(validText)) {
    throw new SessionForkServiceError('invalid_request', 'The fork request identity is invalid.');
  }
  if (input.cutoff !== undefined && !isSessionForkMessageCutoff(input.cutoff)) {
    throw new SessionForkServiceError('invalid_request', 'The selected fork point is invalid.');
  }
  if (SESSION_FORK_CAPABILITIES[input.sourceProvider].sourceSnapshot !== 'available') {
    throw new SessionForkServiceError('source_unavailable', 'This source provider cannot create a portable fork snapshot.');
  }
  if (SESSION_FORK_CAPABILITIES[input.targetProvider].portableTarget !== 'available') {
    throw new SessionForkServiceError('target_unavailable', 'This target provider cannot receive a portable fork.');
  }
  if (sessionTurnOwner(input.sourceProvider, input.sourceSessionId)
    || isSessionTurnQuarantined(input.sourceProvider, input.sourceSessionId)) {
    throw new SessionForkServiceError('source_active', 'Wait for the parent turn to finish before forking.');
  }
  const engine = input.engine || getEngine(input.sourceProvider);
  const filePath = engine.getSessionFilePath?.(input.sourceSlug, input.sourceSessionId);
  if (!filePath) throw new SessionForkServiceError('source_unavailable', 'The fork source transcript was not found.');
  let before: fs.Stats;
  try {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) throw new Error();
    before = fs.statSync(filePath);
  } catch {
    throw new SessionForkServiceError('source_unavailable', 'The fork source transcript is not a regular file.');
  }
  const exactDirectory = resolveSessionDirectory(input.sourceProvider, input.sourceSlug, input.sourceSessionId);
  const cwd = input.cwd || (exactDirectory.supported ? exactDirectory.cwd : engine.getProjectDirectory?.(input.sourceSlug));
  if (!cwd || !path.isAbsolute(cwd)) throw new SessionForkServiceError('source_unavailable', 'The fork source working directory is unavailable or ambiguous.');
  const conversation = engine.readSession(input.sourceSlug, input.sourceSessionId, { full: true });
  if (conversation.activeTurn
    || sessionTurnOwner(input.sourceProvider, input.sourceSessionId)
    || isSessionTurnQuarantined(input.sourceProvider, input.sourceSessionId)) {
    throw new SessionForkServiceError('source_active', 'Wait for the parent turn to finish before forking.');
  }
  let after: fs.Stats;
  try { after = fs.statSync(filePath); } catch { throw new SessionForkServiceError('source_changed', 'The fork source changed while it was read.'); }
  const sourceRevision = revision(before);
  if (revision(after) !== sourceRevision) throw new SessionForkServiceError('source_changed', 'The fork source changed while it was read.');
  const ownMessageCount = input.cutoff === undefined ? conversation.messages.length
    : resolveSessionForkMessageCount(conversation.messages, input.cutoff);
  if (ownMessageCount === null) {
    throw new SessionForkServiceError('conflict', 'The selected turn is missing, changed or ambiguous. Reopen the parent and select it again.');
  }
  // A source that is itself a fork keeps its inherited turns outside its transcript.
  const inherited = sessionForkInheritedMessages({ provider: input.sourceProvider, sessionId: input.sourceSessionId, root: input.root });
  const messages = inherited.length ? [...inherited, ...conversation.messages] : conversation.messages;
  const completedMessageCount = inherited.length + ownMessageCount;
  // A selected visible turn has an exact logical prefix, but no portable byte
  // offset across providers. Do not falsely label the whole-file end as its end.
  const byteBoundary = input.cutoff === undefined ? { recordStartByte: 0, recordEndByte: before.size } : {};
  const source = {
    provider: input.sourceProvider,
    providerHomeKey: input.providerHomeKey || sessionCatalogHomeIdentity(input.sourceProvider),
    sessionId: input.sourceSessionId,
    slug: input.sourceSlug,
  } as const;
  let boundary;
  try {
    boundary = createSessionForkBoundary({
      source,
      sourceRevision,
      messages,
      completedMessageCount,
      activeTurn: false,
      ...byteBoundary,
    });
  } catch (error) {
    if (error instanceof SessionForkBoundaryError && error.code === 'active_cutoff') {
      throw new SessionForkServiceError('source_active', error.message);
    }
    throw error;
  }
  const payloadDigest = sessionForkRequestDigest({
    version: 1,
    source,
    sourceRevision,
    prefixDigest: boundary.prefixDigest,
    targetProvider: input.targetProvider,
    cwd: path.resolve(cwd),
  });
  const forkId = input.forkId || `fork_${randomUUID().replaceAll('-', '')}`;
  const prepared = prepareDurablePortableForkDraft({
    clientRequestId: input.clientRequestId,
    payloadDigest,
    forkId,
    boundary,
    currentBoundaryInput: {
      source,
      sourceRevision,
      messages,
      completedMessageCount,
      activeTurn: false,
      ...byteBoundary,
    },
    messages: messages.slice(0, completedMessageCount),
    cwd,
    root: input.root,
  });
  captureSessionForkDisplayMetadata({ forkId: prepared.manifest.forkId, sourceMessages: conversation.messages, root: input.root });
  captureCortexSessionMetadata({
    provider: input.sourceProvider, sessionId: input.sourceSessionId, slug: input.sourceSlug, cwd,
    origin: { kind: 'fork', forkId: prepared.manifest.forkId },
    ...(input.root ? { root: path.join(input.root, 'session-metadata') } : {}),
  });
  return Object.freeze({
    forkId: prepared.manifest.forkId,
    state: prepared.state,
    source,
    targetProvider: input.targetProvider,
    cwd: path.resolve(cwd),
    boundary: prepared.manifest.boundary,
    messageCount: prepared.manifest.messageCount,
    archiveDigest: prepared.manifest.messagesDigest,
    omissions: prepared.manifest.omissions,
  });
}

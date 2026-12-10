import type { Conversation } from '@/lib/types';
import path from 'node:path';
import { createSessionForkBoundary, SessionForkBoundaryError, type CreateSessionForkBoundaryInput } from './boundary';
import { preparePortableForkDraft, type PreparedPortableForkDraft } from './prepare';
import type { SessionForkSourceRef } from './types';

export interface CodexForkSourceReader {
  readForkSource(slug: string, sessionId: string): {
    readonly conversation: Conversation;
    readonly revision: string;
    readonly cwd: string;
  };
}

/**
 * Adapter for any Codex-format reader (normal Codex, Meta harness, Local
 * harness). The caller supplies the server-derived home key and revision; this
 * module never accepts a user filesystem path or creates a target child.
 */
export function prepareCodexPortableForkDraft(input: {
  readonly reader: CodexForkSourceReader;
  readonly source: SessionForkSourceRef;
  readonly sourceRevision: string;
  readonly completedMessageCount?: number;
  readonly providerTurnId?: string;
  readonly forkId: string;
  readonly root?: string;
  readonly now?: Date;
}): PreparedPortableForkDraft {
  const source = input.reader.readForkSource(input.source.slug, input.source.sessionId);
  if (!source.revision || source.revision !== input.sourceRevision || !path.isAbsolute(source.cwd)) {
    throw new SessionForkBoundaryError('stale_boundary', 'The fork source no longer matches its verified revision or working directory.');
  }
  const conversation = source.conversation;
  const completedMessageCount = input.completedMessageCount ?? conversation.messages.length;
  const boundaryInput: CreateSessionForkBoundaryInput = {
    source: input.source,
    sourceRevision: input.sourceRevision,
    messages: conversation.messages,
    completedMessageCount,
    activeTurn: conversation.activeTurn === true,
    ...(input.providerTurnId ? { providerTurnId: input.providerTurnId } : {}),
  };
  const boundary = createSessionForkBoundary(boundaryInput);
  return preparePortableForkDraft({
    forkId: input.forkId,
    boundary,
    currentBoundaryInput: boundaryInput,
    messages: conversation.messages.slice(0, completedMessageCount),
    cwd: source.cwd,
    root: input.root,
    now: input.now,
  });
}

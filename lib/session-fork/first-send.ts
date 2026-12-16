import { createHash } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import { verifySessionForkFirstSendCapability } from './capability';
import { readSessionForkLineage } from './inherited';
import { readSessionForkSnapshot } from './snapshot';
import { compileSessionForkBootstrap, type SessionForkBootstrapContext } from './context';
import { sessionForkTargetCwd } from './folder-fork';

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export interface SessionForkFirstSendAuthority {
  readonly forkId: string;
  readonly forkRequestId: string;
  readonly provider: EngineKind;
  readonly cwd: string;
  readonly archiveDigest: string;
}

export class SessionForkFirstSendAuthorityError extends Error {
  constructor(readonly code: 'request_invalid' | 'capability_invalid' | 'draft_unavailable', message: string) {
    super(message);
    this.name = 'SessionForkFirstSendAuthorityError';
  }
}

/**
 * Bind a renderer's paired first-send fields to one immutable archive. The
 * route supplies only already-resolved provider/cwd values; this function
 * never accepts an archive path or lets a capability fall back to defaults.
 */
export function authorizeSessionForkFirstSend(input: {
  readonly capability: string;
  readonly forkRequestId: string;
  readonly provider: EngineKind;
  readonly cwd: string;
  readonly root?: string;
}): SessionForkFirstSendAuthority {
  if (!REQUEST_ID.test(input.forkRequestId)) {
    throw new SessionForkFirstSendAuthorityError('request_invalid', 'The fork first-send request ID is invalid.');
  }
  const capability = verifySessionForkFirstSendCapability(input.capability);
  if (!capability || capability.provider !== input.provider || capability.cwd !== input.cwd) {
    throw new SessionForkFirstSendAuthorityError('capability_invalid', 'The fork first-send capability does not match this target.');
  }
  const snapshot = readSessionForkSnapshot({ forkId: capability.forkId, root: input.root });
  if (sessionForkTargetCwd(capability.forkId, snapshot.manifest, input.root) !== capability.cwd) {
    throw new SessionForkFirstSendAuthorityError('draft_unavailable', 'The fork draft cannot establish this target directory.');
  }
  return Object.freeze({
    forkId: capability.forkId,
    forkRequestId: input.forkRequestId,
    provider: capability.provider,
    cwd: capability.cwd,
    archiveDigest: snapshot.manifest.messagesDigest,
  });
}

/** Deterministic request binding for the durable exclusive-dispatch claim. */
export function sessionForkFirstSendRequestDigest(input: {
  readonly authority: SessionForkFirstSendAuthority;
  readonly message: string;
  readonly attachments: readonly { readonly name: string; readonly bytes: number; readonly digest: string }[];
  readonly execution: Readonly<Record<string, unknown>>;
}): string {
  const canonical = {
    version: 1,
    forkId: input.authority.forkId,
    archiveDigest: input.authority.archiveDigest,
    forkRequestId: input.authority.forkRequestId,
    provider: input.authority.provider,
    cwd: input.authority.cwd,
    message: input.message,
    attachments: input.attachments.map((attachment) => ({
      name: attachment.name,
      bytes: attachment.bytes,
      digest: attachment.digest,
    })),
    execution: input.execution,
  };
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

/** Compile the immutable archive for the first provider request only. */
export function compileAuthorizedSessionForkBootstrap(input: {
  readonly authority: SessionForkFirstSendAuthority;
  readonly targetInputTokens?: number;
  readonly reservedTokens?: number;
  readonly root?: string;
}): SessionForkBootstrapContext {
  const snapshot = readSessionForkLineage({ forkId: input.authority.forkId, root: input.root });
  if (snapshot.manifest.messagesDigest !== input.authority.archiveDigest) {
    throw new SessionForkFirstSendAuthorityError('draft_unavailable', 'The fork archive changed before first send.');
  }
  return compileSessionForkBootstrap({
    forkId: input.authority.forkId,
    messages: snapshot.messages,
    omissions: snapshot.manifest.omissions,
    targetInputTokens: input.targetInputTokens,
    reservedTokens: input.reservedTokens,
  });
}

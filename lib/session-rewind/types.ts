import type { SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';

/**
 * Rewind removes the selected user message and every later turn from the
 * session itself, then puts that message back in the composer. `selection` is
 * the digest of the selected user message (same identity as a fork cutoff);
 * the server resolves it against its own full transcript. `identity` is the
 * same message's renderer identity, used to hide those turns while the rewind
 * is only previewed. `restart`: the message is the session's only one.
 */
export interface SessionRewindTarget {
  readonly kind: 'rewind' | 'restart';
  readonly selection: SessionForkMessageCutoff;
  readonly identity: string;
  readonly prompt: string;
}

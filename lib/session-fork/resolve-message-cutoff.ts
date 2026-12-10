import { createHash } from 'node:crypto';
import type { ChatMessage } from '@/lib/types';
import { sessionForkMessageIdentity, type SessionForkMessageCutoff } from './message-cutoff';

/** Resolve a unique selected assistant message, then include the rest of that
 * completed turn. Renderer ordinals are unsafe when older history is paged. */
export function resolveSessionForkMessageCount(messages: readonly ChatMessage[], cutoff: SessionForkMessageCutoff): number | null {
  const matches: number[] = [];
  messages.forEach((message, index) => {
    if (message.role !== 'assistant') return;
    const digest = createHash('sha256').update(sessionForkMessageIdentity(message), 'utf8').digest('hex');
    if (digest === cutoff.messageDigest) matches.push(index);
  });
  if (matches.length !== 1) return null;
  let end = matches[0] + 1;
  while (end < messages.length && messages[end].role !== 'user') end++;
  return end;
}

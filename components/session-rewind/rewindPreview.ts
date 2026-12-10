import type { ChatMessage } from '@/lib/types';
import { sessionForkMessageIdentity } from '@/lib/session-fork/message-cutoff';

/**
 * The transcript as it will look after a pending rewind: everything before the
 * selected user message. Unchanged when that message is not in the loaded rows.
 */
export function messagesBeforeRewind(messages: ChatMessage[], identity: string): ChatMessage[] {
  const index = messages.findIndex((message) => message.role === 'user' && sessionForkMessageIdentity(message) === identity);
  return index < 0 ? messages : messages.slice(0, index);
}

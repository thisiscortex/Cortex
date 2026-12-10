import type { ChatMessage } from '@/lib/types';
/** Provider identity wins; timestamps survive immutable replacements, paging and remounts. */
export function replyEntryKey(
  message: ChatMessage | undefined,
  fallback?: string,
): string | undefined {
  if (!message) return fallback;
  if (message.transcriptItemId) return `${message.role}:id:${message.transcriptItemId}`;
  if (message.timestamp !== undefined) return `${message.role}:time:${message.timestamp}`;
  return fallback;
}

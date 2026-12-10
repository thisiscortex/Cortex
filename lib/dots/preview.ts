import type { DotMessage } from './types';

/** One line for a message that may have no text: its activity, else its first link. */
export function dotMessagePreview(message: Pick<DotMessage, 'text' | 'activity' | 'links'>): string {
  if (message.text.trim()) return message.text;
  if (message.activity) {
    return message.activity.summary ? `${message.activity.title} — ${message.activity.summary}` : message.activity.title;
  }
  const link = message.links?.[0];
  return link ? link.title ?? link.url : '';
}

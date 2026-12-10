import type { ChatMessage } from '@/lib/types';
import type { BrainHistoryEvent } from '@/lib/perspectives/history';

export type BrainHistoryPlacement = Map<number, BrainHistoryEvent[]>;

export function messageTime(value: string | number | undefined): number | null {
  const time = typeof value === 'number' ? value : Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

/** Presentation metadata never changes provider message indices or splits an assistant turn. */
export function brainHistoryPlacement(messages: readonly ChatMessage[], events: readonly BrainHistoryEvent[], hasEarlier = false): BrainHistoryPlacement {
  const placement: BrainHistoryPlacement = new Map();
  const firstTime = messages.map(message => messageTime(message.timestamp)).find(time => time !== null);
  const seen = new Set<string>();
  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    if (seen.has(event.eventId)) continue;
    seen.add(event.eventId);
    if (event.selectedAt === null || event.source === 'baseline') {
      if (!hasEarlier) placement.set(0, [...(placement.get(0) || []), event]);
      continue;
    }
    if (hasEarlier && firstTime !== undefined && event.selectedAt < firstTime) continue;
    const nextUser = messages.findIndex(message => message.role === 'user'
      && (messageTime(message.timestamp) ?? -Infinity) >= event.selectedAt!);
    const index = nextUser < 0 ? messages.length : nextUser;
    placement.set(index, [...(placement.get(index) || []), event]);
  }
  return placement;
}

/** Only turn boundaries matter; streaming prose must not invalidate history consumers. */
export function brainTailBoundary(messages: readonly ChatMessage[]): string {
  return JSON.stringify([messages.length > 0, ...messages.map((message, index) =>
    message.role === 'user' ? [index, message.timestamp] : null).filter(Boolean)]);
}

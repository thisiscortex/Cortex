import type { ChatMessage } from './types';
import type { WebConversationSource } from './web-conversation-types';

const MAX_INDEXED_CONVERSATIONS = 40;
const MAX_INDEXED_BODY_CHARS = 20_000;
const PREVIEW_RADIUS = 90;

interface IndexedConversationBody {
  source: WebConversationSource;
  id: string;
  text: string;
  normalized: string;
  touchedAt: number;
}

const bodyIndex = new Map<string, IndexedConversationBody>();

function indexKey(source: WebConversationSource, id: string): string {
  return `${source}:${id}`;
}

export function normalizeConversationSearchText(value: string): string {
  return value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

function collapseMessageText(messages: readonly ChatMessage[]): string {
  return messages
    .map((message) => message.text)
    .filter((text): text is string => typeof text === 'string' && text.trim().length > 0)
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_INDEXED_BODY_CHARS);
}

function evictOldestEntries(): void {
  while (bodyIndex.size > MAX_INDEXED_CONVERSATIONS) {
    let oldestKey: string | null = null;
    let oldestTouchedAt = Number.POSITIVE_INFINITY;
    for (const [key, entry] of bodyIndex) {
      if (entry.touchedAt < oldestTouchedAt) {
        oldestTouchedAt = entry.touchedAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) return;
    bodyIndex.delete(oldestKey);
  }
}

export function indexConversationBody(
  source: WebConversationSource,
  id: string,
  messages: readonly ChatMessage[],
): void {
  const text = collapseMessageText(messages);
  if (!id || !text) {
    bodyIndex.delete(indexKey(source, id));
    return;
  }
  bodyIndex.set(indexKey(source, id), {
    source,
    id,
    text,
    normalized: normalizeConversationSearchText(text),
    touchedAt: Date.now(),
  });
  evictOldestEntries();
}

export function findConversationBodyMatch(
  source: WebConversationSource,
  id: string,
  normalizedQuery: string,
): { preview: string } | null {
  const entry = bodyIndex.get(indexKey(source, id));
  if (!entry || entry.source !== source || entry.id !== id || !normalizedQuery) return null;
  const index = entry.normalized.indexOf(normalizedQuery);
  if (index < 0) return null;
  entry.touchedAt = Date.now();
  const start = Math.max(0, index - PREVIEW_RADIUS);
  const end = Math.min(entry.text.length, index + normalizedQuery.length + PREVIEW_RADIUS);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < entry.text.length ? '...' : '';
  return { preview: `${prefix}${entry.text.slice(start, end)}${suffix}` };
}

export function clearSideChatBodyIndex(): void {
  bodyIndex.clear();
}

export function sideChatBodyIndexSize(): number {
  return bodyIndex.size;
}

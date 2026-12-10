import type { ChatMessage } from './types';
import { excerptAroundMatch, searchHighlightTerms } from './search-highlight';
import { countLaterNeedleMatches, makeRevealNeedle } from './message-reveal';

/** One message of an opened conversation that contains the search text. */
export interface SessionMatch {
  /** Position in the conversation transcript, oldest first. */
  index: number;
  role: ChatMessage['role'];
  excerpt: string;
  /** What `useMessageReveal` needs to bring this message into view later. */
  reveal: { needle: string; fromEnd: number };
  timestamp?: string | number;
}

export const SESSION_MATCH_LIMIT = 20;
const SESSION_MATCH_EXCERPT_CHARS = 240;

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Messages of a conversation that contain `query`, oldest first, each with an
 * excerpt centred on the match. The whole phrase is preferred; only when no
 * message contains it do individual words count, so a precise query is never
 * drowned by messages that share one common word.
 */
export function findSessionMatches(
  messages: readonly ChatMessage[],
  query: string,
  limit = SESSION_MATCH_LIMIT,
): { matches: SessionMatch[]; total: number } {
  const phrase = collapse(query).toLocaleLowerCase();
  if (!phrase) return { matches: [], total: 0 };
  const terms = searchHighlightTerms(query).map((term) => term.toLocaleLowerCase());

  const collect = (accepts: (text: string) => boolean): SessionMatch[] => {
    const found: SessionMatch[] = [];
    messages.forEach((message, index) => {
      if (typeof message.text !== 'string') return;
      const text = collapse(message.text);
      if (!text || !accepts(text.toLocaleLowerCase())) return;
      const excerpt = excerptAroundMatch(text, query, SESSION_MATCH_EXCERPT_CHARS);
      const needle = makeRevealNeedle(excerpt);
      found.push({
        index,
        role: message.role,
        excerpt,
        reveal: { needle, fromEnd: countLaterNeedleMatches(messages, needle, index) },
        ...(message.timestamp !== undefined ? { timestamp: message.timestamp } : {}),
      });
    });
    return found;
  };

  const exact = collect((text) => text.includes(phrase));
  const all = exact.length > 0 ? exact : collect((text) => terms.some((term) => text.includes(term)));
  return { matches: all.slice(0, limit), total: all.length };
}

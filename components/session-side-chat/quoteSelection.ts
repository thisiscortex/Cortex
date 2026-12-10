import { selectedReplyQuote } from '@/components/chat/selection-reply/replyFormat';

const QUOTE_MAX_CHARS = 2_000;

/**
 * Turns selected transcript text into a Markdown quote for the side chat
 * composer: hidden runtime context stripped (same rules as Reply), length
 * capped, every line prefixed with `> `, and a blank line to type under.
 */
export function quoteSelection(text: string): string {
  let quote = selectedReplyQuote(text);
  if (quote.length > QUOTE_MAX_CHARS) quote = `${quote.slice(0, QUOTE_MAX_CHARS - 1)}…`;
  if (!quote.trim()) return '';
  return `${quote.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')}\n\n`;
}

/** Provider-independent user-message convention. Readers must preserve the raw text. */
export interface ReplyPart {
  quote: string;
  comment: string;
}
export const MAX_REPLY_QUOTE = 1500;
export const MAX_STAGED_REPLIES = 99;
const markerLine = /^<!-- reply(?: [1-9]\d?)? -->$/gm;
export function escapeReplyMarkers(text: string): string {
  return text.replace(markerLine, (line) => line.replace('<', '&lt;'));
}
export function normalizeReplyQuote(text: string): string {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (normalized.length <= MAX_REPLY_QUOTE) return normalized;
  let end = MAX_REPLY_QUOTE - 1;
  if (/[\uD800-\uDBFF]/.test(normalized[end - 1])) end--;
  return normalized.slice(0, end) + '…';
}
function block(reply: ReplyPart, remaining: number): string {
  const quote = normalizeReplyQuote(reply.quote)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  // Three blank separators delimit the trailing composer text in a batch.
  const comment = escapeReplyMarkers(reply.comment.trim());
  return `<!-- reply${remaining > 1 ? ` ${remaining}` : ''} -->\n${quote}\n\n${comment}`;
}
export function formatReply(quote: string, comment: string): string {
  return block({ quote, comment }, 1);
}
export function formatStagedReplies(replies: readonly ReplyPart[], rest: string): string {
  if (!replies.length) return rest;
  if (replies.length > MAX_STAGED_REPLIES) throw new Error('Too many staged replies');
  return (
    replies.map((reply, i) => block(reply, replies.length - i)).join('\n\n') +
    (rest.trim() ? `\n\n\n${escapeReplyMarkers(rest.trim())}` : '')
  );
}
export function parseReplyPrefix(text: string): { replies: ReplyPart[]; rest: string } {
  const original = { replies: [] as ReplyPart[], rest: text };
  const head = /^<!-- reply(?: ([1-9]\d?))? -->\n/.exec(text);
  if (!head) return original;
  const count = head[1] ? Number(head[1]) : 1;
  const replies: ReplyPart[] = [];
  let rest = text;
  for (let remaining = count; remaining > 0; remaining--) {
    const prefix = `<!-- reply${remaining > 1 ? ` ${remaining}` : ''} -->\n`;
    if (!rest.startsWith(prefix)) return original;
    rest = rest.slice(prefix.length);
    const quote = /^(?:>(?: [^\n]*)?\n)+/.exec(rest);
    if (!quote || !rest.slice(quote[0].length).startsWith('\n')) return original;
    const value = quote[0]
      .trimEnd()
      .split('\n')
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n');
    rest = rest.slice(quote[0].length + 1);
    if (remaining > 1) {
      const next = `\n\n<!-- reply${remaining > 2 ? ` ${remaining - 1}` : ''} -->\n`;
      const at = rest.indexOf(next);
      if (at < 0) return original;
      replies.push({ quote: value, comment: rest.slice(0, at) });
      rest = rest.slice(at + 2);
    } else {
      const at = rest.indexOf('\n\n\n');
      replies.push({ quote: value, comment: at < 0 ? rest : rest.slice(0, at) });
      rest = at < 0 ? '' : rest.slice(at + 3);
    }
  }
  return { replies, rest };
}
/** Display/copy/export projection only; never use to rewrite provider transcripts. */
export function replyDisplayText(text: string): string {
  const parsed = parseReplyPrefix(text);
  if (!parsed.replies.length) return text;
  return [
    ...parsed.replies.map(
      ({ quote, comment }) =>
        `${quote
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n')}\n\n${comment}`,
    ),
    parsed.rest,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Preserve ordinary title inputs byte-for-byte; prefer the reply comment for valid wire text. */
export function replyTitleText(text: string): string {
  const parsed = parseReplyPrefix(text);
  return parsed.replies.length
    ? [...parsed.replies.map((reply) => reply.comment), parsed.rest].filter(Boolean).join(' ')
    : text;
}

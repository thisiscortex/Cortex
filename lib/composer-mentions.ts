export interface MentionRange {
  start: number;
  end: number;
  query: string;
}

export interface MentionEntry {
  path: string;
  kind: 'file' | 'dir';
}

export function findMentionQuery(text: string, caret: number): MentionRange | null {
  const boundedCaret = Math.max(0, Math.min(text.length, Math.trunc(caret)));
  const match = /(^|\s)@([^\s]*)$/.exec(text.slice(0, boundedCaret));
  if (!match) return null;
  const query = match[2];
  return {
    start: boundedCaret - query.length - 1,
    end: boundedCaret,
    query,
  };
}

export function applyMention(
  text: string,
  range: MentionRange,
  entry: MentionEntry,
): { text: string; caret: number } {
  const start = Math.max(0, Math.min(text.length, Math.trunc(range.start)));
  const end = Math.max(start, Math.min(text.length, Math.trunc(range.end)));
  const cleanPath = entry.path.replace(/^\/+/, '').replace(/\/+$/, '');
  const suffix = text.slice(end);
  const insertion = entry.kind === 'dir'
    ? `@${cleanPath}/`
    : `@${cleanPath}${/^\s/.test(suffix) ? '' : ' '}`;
  return {
    text: `${text.slice(0, start)}${insertion}${suffix}`,
    caret: start + insertion.length,
  };
}

/**
 * Query matching for showing search results: which parts of a result to mark,
 * and which part of a long excerpt to show. Shared by the server (excerpts) and
 * the renderer (marks), so it must stay free of runtime-specific imports.
 */

export interface HighlightSegment {
  text: string;
  match: boolean;
}

// How much text stays visible before a match, and how far into the text a match
// can sit while still fitting the two lines a result row shows at its narrowest.
const EXCERPT_LEAD = 40;
const EXCERPT_VISIBLE_START = 80;
const EXCERPT_ELLIPSIS = '…';

function termPattern(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
}

function termsRegex(terms: readonly string[]): RegExp | null {
  if (terms.length === 0) return null;
  return new RegExp(terms.map(termPattern).join('|'), 'giu');
}

/** The whole query plus its words, longest first so the phrase wins over its parts. */
export function searchHighlightTerms(query: string): string[] {
  const phrase = query.trim();
  if (!phrase) return [];
  const words = phrase.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
  const seen = new Set<string>();
  return [phrase, ...words]
    .filter((term) => {
      const key = term.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.length - a.length);
}

export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
  const regex = termsRegex(searchHighlightTerms(query));
  if (!regex || !text) return text ? [{ text, match: false }] : [];
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const found of text.matchAll(regex)) {
    if (found.index > cursor) segments.push({ text: text.slice(cursor, found.index), match: false });
    segments.push({ text: found[0], match: true });
    cursor = found.index + found[0].length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}

function firstMatchIndex(text: string, query: string): number {
  const phrase = termsRegex([query.trim()]);
  const phraseIndex = phrase ? text.search(phrase) : -1;
  if (phraseIndex >= 0) return phraseIndex;
  const any = termsRegex(searchHighlightTerms(query));
  return any ? text.search(any) : -1;
}

/**
 * Up to `max` characters of `text` with the first match in view. Text whose
 * match is already visible from the start (or has no match) is simply clipped.
 */
export function excerptAroundMatch(text: string, query: string, max: number): string {
  const index = firstMatchIndex(text, query);
  if (index < EXCERPT_VISIBLE_START) return text.slice(0, max);

  let start = index - EXCERPT_LEAD;
  const wordBreak = text.slice(start, index).search(/\s/);
  if (wordBreak >= 0) start += wordBreak + 1;
  // Never begin on the second half of a surrogate pair.
  else if (/[\uDC00-\uDFFF]/.test(text[start])) start += 1;
  return `${EXCERPT_ELLIPSIS}${text.slice(start, start + max - EXCERPT_ELLIPSIS.length)}`;
}

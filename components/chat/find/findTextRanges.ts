/**
 * DOM text matching for find-in-session. Matching is case- and
 * diacritic-insensitive ("cafe" finds "Café", "munchen" finds "München"), like the
 * browser's own find, and a match may span inline formatting (`**bold**`).
 */

/** Transcript text lives in message bubbles; chrome (avatars, meta, buttons) is skipped. */
const CONTENT_SELECTOR = '.bubble';
const SKIP_SELECTOR = 'button, svg, input, textarea, select, [aria-hidden="true"], .msg-meta';

/** Fold one character to its search form; may be empty (a lone combining mark). */
function foldChar(char: string): string {
  return char.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/đ/g, 'd');
}

export function foldQuery(query: string): string {
  return [...query.trim()].map(foldChar).join('');
}

interface Segment {
  node: Text;
  /** Folded-string index where this node's text starts. */
  start: number;
  /** Folded index -> offset in `node.data` for every folded character. */
  offsets: number[];
}

/** Collect the searchable text nodes of one content block as a folded string. */
function foldBlock(block: Element): { text: string; segments: Segment[] } {
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(SKIP_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let text = '';
  const segments: Segment[] = [];
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const offsets: number[] = [];
    let folded = '';
    let offset = 0;
    for (const char of node.data) {
      const piece = foldChar(char);
      for (let i = 0; i < piece.length; i++) offsets.push(offset);
      folded += piece;
      offset += char.length;
    }
    if (!folded) continue;
    segments.push({ node, start: text.length, offsets });
    text += folded;
  }
  return { text, segments };
}

function locate(segments: Segment[], index: number): Segment {
  let low = 0;
  let high = segments.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (segments[mid].start <= index) low = mid;
    else high = mid - 1;
  }
  return segments[low];
}

/** Ranges for every match of `query` inside `root`, in document order. */
export function findTextRanges(root: Element, query: string, limit = 2000): Range[] {
  const needle = foldQuery(query);
  if (!needle) return [];
  const ranges: Range[] = [];
  const blocks = [...root.querySelectorAll(CONTENT_SELECTOR)]
    // A nested bubble is covered by its outer one.
    .filter((block) => !block.parentElement?.closest(CONTENT_SELECTOR));
  for (const block of blocks) {
    const { text, segments } = foldBlock(block);
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      const end = at + needle.length - 1;
      const first = locate(segments, at);
      const last = locate(segments, end);
      const range = block.ownerDocument.createRange();
      range.setStart(first.node, first.offsets[at - first.start]);
      const lastOffset = last.offsets[end - last.start];
      // Include the whole last source character (surrogate pairs, precomposed letters).
      const lastChar = last.node.data.codePointAt(lastOffset) ?? 0;
      range.setEnd(last.node, lastOffset + (lastChar > 0xffff ? 2 : 1));
      ranges.push(range);
      if (ranges.length >= limit) return ranges;
    }
  }
  return ranges;
}

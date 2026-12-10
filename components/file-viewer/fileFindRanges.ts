/** ASCII case folding preserves UTF-16 offsets; Unicode text remains exact. */
export const fileSearchText = (text: string) => text.replace(/[A-Z]/g, (char) => char.toLowerCase());

export function fileColumnRange(row: Element, column: number): Range | null {
  const code = row.querySelector('code');
  if (!code) return null;
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let remaining = column - 1;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (remaining >= node.length) { remaining -= node.length; continue; }
    const range = document.createRange();
    range.setStart(node, Math.max(0, remaining));
    range.setEnd(node, Math.min(node.length, remaining + ((node.data.codePointAt(remaining) ?? 0) > 0xffff ? 2 : 1)));
    return range;
  }
  return null;
}

/** Search only file code rows; token spans may divide one matching string. */
export function fileFindRanges(root: Element, query: string): Range[] {
  const needle = fileSearchText(query);
  if (!needle) return [];
  const ranges: Range[] = [];
  for (const code of root.querySelectorAll('code')) {
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    const nodes: { node: Text; start: number }[] = [];
    let text = '';
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      nodes.push({ node, start: text.length }); text += node.data;
    }
    const folded = fileSearchText(text);
    for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + needle.length)) {
      const first = nodes.findLast((part) => part.start <= at);
      const last = nodes.findLast((part) => part.start < at + needle.length);
      if (!first || !last) continue;
      const range = document.createRange();
      range.setStart(first.node, at - first.start);
      range.setEnd(last.node, at + needle.length - last.start);
      ranges.push(range);
      if (ranges.length === 2000) return ranges;
    }
  }
  return ranges;
}

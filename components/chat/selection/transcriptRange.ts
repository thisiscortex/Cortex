export interface TranscriptSelection {
  range: Range;
  text: string;
  rowKey: string;
  offset: number;
}
const forbidden =
  'input, textarea, select, button, [contenteditable="true"], .cm-editor, .monaco-editor, [data-selection-ui], .msg-meta';
function element(node: Node): Element | null {
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}
export function readTranscriptSelection(
  root: HTMLElement,
  selection: Selection | null,
  readOnlyBefore: number,
): TranscriptSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const start = element(range.startContainer),
    end = element(range.endContainer);
  if (
    !start ||
    !end ||
    !root.contains(start) ||
    !root.contains(end) ||
    start.closest(forbidden) ||
    end.closest(forbidden)
  )
    return null;
  const row = start.closest<HTMLElement>('[data-history-key]');
  if (
    !row ||
    row !== end.closest('[data-history-key]') ||
    !start.closest('.bubble') ||
    !end.closest('.bubble')
  )
    return null;
  const index = Number(row.dataset.messageIndex);
  if (!Number.isFinite(index) || index < readOnlyBefore || row.closest('[data-read-only]'))
    return null;
  const text = range.toString();
  if (!text.trim()) return null;
  const before = range.cloneRange();
  before.selectNodeContents(row);
  before.setEnd(range.startContainer, range.startOffset);
  const rowKey = row.dataset.entryKey || row.dataset.historyKey!;
  return { range: range.cloneRange(), text, rowKey, offset: before.toString().length };
}
export function restoreTranscriptRange(
  root: HTMLElement,
  rowKey: string,
  text: string,
  preferredOffset: number,
): Range | null {
  const candidates = [...root.querySelectorAll<HTMLElement>('[data-history-key]')].filter(
    (node) =>
      (node.dataset.entryKey || node.dataset.historyKey) === rowKey &&
      node.textContent?.includes(text),
  );
  // Equal provider timestamps are possible. Never guess between identical entries.
  const row = candidates.length === 1 ? candidates[0] : null;
  if (!row) return null;
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  const content = nodes.map((node) => node.data).join('');
  let offset =
    content.slice(preferredOffset, preferredOffset + text.length) === text
      ? preferredOffset
      : content.indexOf(text);
  if (offset < 0) return null;
  const range = document.createRange();
  const end = offset + text.length;
  let position = 0,
    started = false;
  for (const node of nodes) {
    if (!started && offset <= position + node.length) {
      range.setStart(node, offset - position);
      started = true;
    }
    if (started && end <= position + node.length) {
      range.setEnd(node, end - position);
      return range;
    }
    position += node.length;
  }
  return null;
}

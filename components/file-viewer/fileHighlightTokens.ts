import type { RootContent } from 'hast';
import { tokenizeCode } from '@cortex/chat-markdown/highlight';

/** Tokenize with retained prefix context, but return only the visible page. */
export function highlightFilePage(text: string, language: string, prefix = ''): RootContent[] {
  if (text.length > 200_000 || prefix.length + text.length > 2_097_152) {
    throw new Error('Source exceeds the highlighting preview limit.');
  }
  const tokens = tokenizeCode(prefix + text, language);
  const start = prefix.length;
  const end = start + text.length;
  let position = 0;
  const crop = (nodes: RootContent[]): RootContent[] => nodes.flatMap((node): RootContent[] => {
    if (position >= end) return [];
    if (node.type === 'text') {
      const nodeStart = position;
      position += node.value.length;
      const value = node.value.slice(Math.max(0, start - nodeStart), Math.max(0, end - nodeStart));
      return value ? [{ type: 'text', value }] : [];
    }
    if (node.type !== 'element') return [];
    const children = crop(node.children);
    return children.length ? [{ ...node, children: children as typeof node.children }] : [];
  });
  return crop(tokens);
}

import { createElement, type ReactNode } from 'react';
import type { RootContent } from 'hast';

function render(node: RootContent, index: number): ReactNode {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return null;
  const classes = node.properties.className as string[] | undefined;
  return createElement('span', { key: index, className: classes?.join(' ') }, node.children.map(render));
}

/** Only text and classed spans are emitted, never document HTML. */
export function renderHighlightedCode(nodes: RootContent[]): ReactNode {
  return nodes.map(render);
}

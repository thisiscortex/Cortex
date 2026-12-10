import { isValidElement, type ReactNode } from 'react';

/** Split token text into rows while preserving every containing token class. */
export function highlightedLines(nodes: ReactNode, skipCharacters = 0): ReactNode[][] {
  const lines: ReactNode[][] = [[]];
  let key = 0;
  const visit = (node: ReactNode, classes: string[] = []) => {
    if (Array.isArray(node)) { node.forEach((child) => visit(child, classes)); return; }
    if (isValidElement<{ className?: string; children?: ReactNode }>(node)) {
      visit(node.props.children, node.props.className ? [...classes, node.props.className] : classes); return;
    }
    if (typeof node !== 'string' && typeof node !== 'number') return;
    const text = String(node);
    const visible = text.slice(skipCharacters);
    skipCharacters = Math.max(0, skipCharacters - text.length);
    if (!visible) return;
    visible.split('\n').forEach((part, index) => {
      if (index) lines.push([]);
      if (part) lines.at(-1)!.push(classes.length ? <span key={key++} className={classes.join(' ')}>{part}</span> : part);
    });
  };
  visit(nodes);
  return lines;
}

'use client';

import { cloneElement, isValidElement, memo, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StreamdownContext, useIsCodeFenceIncomplete } from 'streamdown';
import type { ChatMarkdownSlots } from './slots';
import { defaultWriteText, resolveLabels } from './slots';
import MarkdownCopyButton from './MarkdownCopyButton';
import styles from './markdown.module.css';

/** Split highlighted nodes into per-line rows, cloning spans that cross newlines. */
function splitNodesIntoLines(nodes: ReactNode): ReactNode[][] {
  const lines: ReactNode[][] = [[]];
  let key = 0;
  const push = (node: ReactNode): void => { lines[lines.length - 1].push(node); };
  const pushText = (text: string): void => {
    const parts = text.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) push(part);
    });
  };
  const collect = (node: ReactNode, out: ReactNode[][]): void => {
    if (typeof node === 'string') {
      const parts = node.split('\n');
      parts.forEach((part, partIndex) => {
        if (partIndex > 0) out.push([]);
        if (part) out[out.length - 1].push(part);
      });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(child => collect(child, out));
      return;
    }
    out[out.length - 1].push(node);
  };
  const walk = (node: ReactNode): void => {
    if (typeof node === 'string' || Array.isArray(node)) {
      if (typeof node === 'string') pushText(node);
      else node.forEach(walk);
      return;
    }
    if (isValidElement<{ children?: ReactNode }>(node)) {
      const childLines: ReactNode[][] = [[]];
      collect(node.props.children, childLines);
      if (childLines.length < 2) {
        push(node);
        return;
      }
      childLines.forEach((childLine, index) => {
        if (index > 0) lines.push([]);
        if (childLine.length) push(cloneElement(node, { key: `l${key++}`, children: childLine.length === 1 ? childLine[0] : childLine }));
      });
      return;
    }
    push(node);
  };
  walk(nodes);
  return lines;
}

export interface CodeBlockProps {
  code: string;
  language: string;
  /** First gutter number, Claude-style. Defaults to 1. */
  startLine?: number;
  /** Initial wrap mode. Defaults to wrap; truncate cuts long lines with an ellipsis. */
  defaultWrap?: boolean;
  slots?: ChatMarkdownSlots;
}

/** Props are stable across streaming frames, so unchanged fences skip re-renders entirely. */
const CodeBlock = memo(function CodeBlock({ code, language, startLine = 1, defaultWrap = true, slots }: CodeBlockProps) {
  const labels = resolveLabels(slots);
  const writeText = slots?.writeText ?? defaultWriteText;
  const incomplete = useIsCodeFenceIncomplete();
  const { isAnimating } = useContext(StreamdownContext);
  const pending = incomplete && isAnimating;
  const [expanded, setExpanded] = useState(false);
  const [wrap, setWrap] = useState(defaultWrap);
  const [highlighted, setHighlighted] = useState<{ source: string; language: string; nodes: ReactNode }>();
  const lines = code.split('\n').length;
  const isDiff = language.toLowerCase() === 'diff';
  /** Claude stops highlighting past a size budget and says so; we do the same. */
  const overBudget = lines > 2000 || code.length > 200_000;
  useEffect(() => {
    if (pending || overBudget || !language) return;
    let disposed = false;
    void import('./highlightCode').then(({ highlightCode }) => {
      if (!disposed) setHighlighted({ source: code, language, nodes: highlightCode(code, language) });
    }).catch(() => { /* Plain code remains readable if a chunk cannot load. */ });
    return () => { disposed = true; };
  }, [code, language, overBudget, pending]);
  const content = !pending && highlighted?.source === code && highlighted.language === language ? highlighted.nodes : code;
  const rows = useMemo(() => {
    if (typeof content === 'string') return content.split('\n');
    return splitNodesIntoLines(content);
  }, [content]);
  return <div className={styles.codeBlock} data-markdown-code data-incomplete={pending || undefined} data-diff={isDiff || undefined}>
    <div className={styles.toolbar}>
      <span className={styles.language}>{language || labels.plainText}</span>
      <button type="button" className={styles.wrapToggle} aria-pressed={!wrap} onClick={() => setWrap(!wrap)} title={wrap ? labels.truncateLines : labels.wrapLines}>
        {wrap ? labels.truncateLines : labels.wrapLines}
      </button>
      <MarkdownCopyButton icon text={code} label={labels.copyCode} copiedLabel={labels.copied} failedLabel={labels.failed} writeText={writeText} />
    </div>
    {overBudget ? <div className={styles.highlightNotice}>{labels.highlightPaused}</div> : null}
    <pre tabIndex={0} className={[lines > 30 && !expanded ? styles.collapsedCode : '', wrap ? '' : styles.truncatedCode].filter(Boolean).join(' ') || undefined}><code>{pending ? content : (
      <ol className={styles.codeLines} style={{ counterReset: `code-line ${startLine - 1}` }}>
        {(rows as (string | ReactNode[])[]).map((row, index) => (
          <li key={index} className={styles.codeLine}>{Array.isArray(row) ? (row.length ? row : '\u00a0') : (row || '\u00a0')}</li>
        ))}
      </ol>
    )}</code></pre>
    {lines > 30 ? <button type="button" className={styles.expand} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? labels.showLess : labels.showMore}</button> : null}
  </div>;
});

export default CodeBlock;

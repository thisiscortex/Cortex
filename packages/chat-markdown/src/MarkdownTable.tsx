'use client';

import { useRef, type ReactNode } from 'react';
import { extractTableDataFromElement, tableDataToMarkdown, tableDataToTSV } from 'streamdown';
import type { ChatMarkdownSlots } from './slots';
import { defaultWriteText, resolveLabels } from './slots';
import MarkdownCopyButton from './MarkdownCopyButton';
import styles from './markdown.module.css';

export default function MarkdownTable({ children, slots }: { children?: ReactNode; slots?: ChatMarkdownSlots }) {
  const labels = resolveLabels(slots);
  const writeText = slots?.writeText ?? defaultWriteText;
  const table = useRef<HTMLTableElement>(null);
  const copy = (format: 'markdown' | 'tsv') => {
    if (!table.current) return '';
    const data = extractTableDataFromElement(table.current);
    if (format === 'tsv') return tableDataToTSV(data);
    const lines = tableDataToMarkdown(data).split('\n');
    const alignment = [...table.current.querySelectorAll('th')].map(cell => {
      const align = cell.style.textAlign;
      return align === 'right' ? '---:' : align === 'center' ? ':---:' : align === 'left' ? ':---' : '---';
    });
    if (alignment.length) lines[1] = `| ${alignment.join(' | ')} |`;
    return lines.join('\n');
  };
  return <div className={styles.tableBlock} data-markdown-table>
    <div className={styles.toolbar}>
      <MarkdownCopyButton text={() => copy('markdown')} label={labels.copyMarkdown} copiedLabel={labels.copied} failedLabel={labels.failed} writeText={writeText} />
      <MarkdownCopyButton text={() => copy('tsv')} label={labels.copyTsv} copiedLabel={labels.copied} failedLabel={labels.failed} writeText={writeText} />
    </div>
    <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={labels.table}>
      <table ref={table}>{children}</table>
    </div>
  </div>;
}

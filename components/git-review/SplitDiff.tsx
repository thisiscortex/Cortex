'use client';
import { useTranslations } from 'next-intl';
import type { DiffLine } from './helpers';

interface SplitRow {
  old?: DiffLine;
  next?: DiffLine;
  meta?: DiffLine;
}

function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (line.kind === 'meta' || line.kind === 'hunk') {
      rows.push({ meta: line });
      index += 1;
      continue;
    }
    if (line.kind === 'del') {
      const deleted: DiffLine[] = [];
      const added: DiffLine[] = [];
      while (lines[index]?.kind === 'del') deleted.push(lines[index++]);
      while (lines[index]?.kind === 'add') added.push(lines[index++]);
      const count = Math.max(deleted.length, added.length);
      for (let row = 0; row < count; row += 1) rows.push({ old: deleted[row], next: added[row] });
      continue;
    }
    if (line.kind === 'add') rows.push({ next: line });
    else rows.push({ old: line, next: line });
    index += 1;
  }
  return rows;
}

export default function SplitDiff({ lines }: { lines: DiffLine[] }) {
  const ui = useTranslations('interfaceLabels');
  const rows = splitRows(lines);
  return (
    <div className="split-diff" role="table" aria-label={ui('splitDiff')}>
      <div className="split-header" role="row">
        <span role="columnheader">Before</span>
        <span role="columnheader">After</span>
      </div>
      {rows.map((row, index) => {
        if (row.meta) {
          return (
            <div key={`${index}:${row.meta.text}`} className={`split-row ${row.meta.kind}`} role="row">
              <code className="split-meta-cell" role="cell">{row.meta.text || ' '}</code>
            </div>
          );
        }
        const rowClass = [
          'split-row',
          row.old?.kind === 'del' ? 'del' : '',
          row.next?.kind === 'add' ? 'add' : '',
          row.old?.kind === 'context' ? 'context' : '',
        ].filter(Boolean).join(' ');
        return (
          <div key={`${index}:${row.old?.text || ''}:${row.next?.text || ''}`} className={rowClass} role="row">
            <div
              className={`split-cell old${row.old?.kind === 'del' ? ' del' : ''}`}
              role="cell"
              aria-label={row.old ? ui('beforeLineValue', { value: row.old.oldNo ?? 'context' }) : ui('noCorrespondingBeforeLine')}
              data-side="before"
              data-label="Before"
            >
              <span className="diff-line-no" aria-hidden="true">{row.old?.oldNo ?? ''}</span>
              <code>{row.old?.text || ' '}</code>
            </div>
            <div
              className={`split-cell new${row.next?.kind === 'add' ? ' add' : ''}`}
              role="cell"
              aria-label={row.next ? ui('afterLineValue', { value: row.next.newNo ?? 'context' }) : ui('noCorrespondingAfterLine')}
              data-side="after"
              data-label="After"
            >
              <span className="diff-line-no" aria-hidden="true">{row.next?.newNo ?? ''}</span>
              <code>{row.next?.text || ' '}</code>
            </div>
          </div>
        );
      })}
    </div>
  );
}

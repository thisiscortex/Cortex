'use client';
import { useTranslations } from 'next-intl';
import type { DiffLine } from './helpers';


export default function InlineDiff({ lines }: { lines: DiffLine[] }) {
  const ui = useTranslations('interfaceLabels');
  return (
    <div className="inline-diff" role="table" aria-label={ui('inlineDiff')}>
      {lines.map((line, index) => (
        <div key={`${index}:${line.text}`} className={`diff-line ${line.kind}`} role="row">
          <span className="diff-line-no">{line.oldNo ?? ''}</span>
          <span className="diff-line-no">{line.newNo ?? ''}</span>
          <code>{line.text || ' '}</code>
        </div>
      ))}
    </div>
  );
}

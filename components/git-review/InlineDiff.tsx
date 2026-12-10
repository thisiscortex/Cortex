'use client';
import type { DiffLine } from './helpers';


export default function InlineDiff({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="inline-diff" role="table" aria-label="Inline diff">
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

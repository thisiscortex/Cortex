import type { CSSProperties } from 'react';
import { splitHighlightSegments } from '@/lib/search-highlight';

/**
 * Result text with the query's matches marked. The single root span matters: a
 * line-clamped parent would otherwise lay out each mark as its own line.
 */
export default function GlobalSearchHighlight({ text, query }: { text: string; query: string }) {
  return (
    <span>
      {splitHighlightSegments(text, query).map((segment, index) => (
        segment.match
          ? <mark key={index} style={styles.match}>{segment.text}</mark>
          : segment.text
      ))}
    </span>
  );
}

const styles: Record<string, CSSProperties> = {
  match: {
    background: 'color-mix(in srgb, var(--cortex-warning-strong) 38%, transparent)',
    color: 'var(--cortex-text)',
    borderRadius: 2,
  },
};

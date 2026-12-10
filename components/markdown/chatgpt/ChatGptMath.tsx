'use client';

import { useMemo } from 'react';
import katex from 'katex';

/** A formula as MathML, which the browser draws itself: no stylesheet and no fonts to load. */
export default function ChatGptMath({ value, display }: { value: unknown; display: boolean }) {
  const source = typeof value === 'string' ? value : '';
  const html = useMemo(() => {
    try { return katex.renderToString(source, { output: 'mathml', displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxSize: 50, maxExpand: 500 }); }
    catch { return ''; }
  }, [source, display]);
  if (!html) return <code>{source}</code>;
  return <span className="cortex-gpt-math" data-display={display ? 'block' : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}

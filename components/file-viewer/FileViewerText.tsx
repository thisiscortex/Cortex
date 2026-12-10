'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, Search, WrapText } from 'lucide-react';
import type { FileTargetLocation } from '@/lib/file-viewer/types';
import { fileColumnRange, fileFindRanges, fileSearchText } from './fileFindRanges';
import { highlightedLines } from './highlightedLines';
import { useFileHighlight } from './useFileHighlight';
import { renderHighlightedCode } from '@cortex/chat-markdown/highlight';
import { writeClipboard } from '@/lib/clipboard';
import markdownStyles from '@cortex/chat-markdown/styles.css';
import styles from './file-viewer.module.css';

const fileViewerHighlightStyles = `
.${styles.source}::highlight(cortex-file-find) {
  color: var(--cortex-accent-ink);
  background: var(--cortex-warning);
}
.${styles.source}::highlight(cortex-file-location) {
  color: var(--cortex-accent-ink);
  background: var(--cortex-accent);
}`;

export function FileViewerText({ text, language, startLine, target, highlightPrefix = '' }: {
  text: string; language?: string; startLine: number; target: FileTargetLocation; highlightPrefix?: string;
}) {
  const t = useTranslations('fileViewer');
  const highlight = useFileHighlight(text, language, highlightPrefix);
  const [wrap, setWrap] = useState(true);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const lines = useMemo(() => highlight.tokens
    ? highlightedLines(renderHighlightedCode(highlight.tokens)) : highlightedLines(text), [highlight.tokens, text]);
  const matches = useMemo(() => {
    if (!query) return [];
    const needle = fileSearchText(query);
    return text.split('\n').flatMap((line, index) => fileSearchText(line).includes(needle) ? [index] : []);
  }, [text, query]);
  useEffect(() => { setActive(0); setCopyStatus('idle'); }, [query, text]);
  useEffect(() => {
    const line = query ? matches[active] : target.line ? target.line - startLine : undefined;
    const row = line === undefined ? null : body.current?.querySelector<HTMLElement>(`[data-file-line="${line}"]`);
    row?.scrollIntoView({ block: 'center', inline: 'nearest' });
    const registry = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights;
    const Constructor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    if (registry && Constructor && body.current && query) registry.set('cortex-file-find', new Constructor(...fileFindRanges(body.current, query)));
    if (row && !query && target.column && body.current) {
      const range = fileColumnRange(row, target.column);
      if (range) {
        if (registry && Constructor) registry.set('cortex-file-location', new Constructor(range));
        const rect = range.getBoundingClientRect(), bounds = body.current.getBoundingClientRect();
        body.current.scrollTop += rect.top - bounds.top - body.current.clientHeight / 2;
        if (!wrap) body.current.scrollLeft += rect.left - bounds.left - body.current.clientWidth / 2;
      }
    }
    return () => { registry?.delete('cortex-file-find'); registry?.delete('cortex-file-location'); };
  }, [active, matches, query, target.line, target.column, startLine, wrap, lines]);
  const CopyIcon = copyStatus === 'copied' ? Check : Copy;
  return <>
    <style>{fileViewerHighlightStyles}</style>
    <div className={styles.textShell}>
    {highlight.loading ? <div className={styles.highlightStatus} role="status"><span className={styles.spinner} aria-hidden="true" />{t('highlighting')}</div> : null}
    {highlight.error ? <div className={`${styles.notice} ${styles.errorNotice}`} role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{highlight.error}</span><button className={styles.ghostButton} onClick={highlight.retry}>{t('retry')}</button></div> : null}
    <div className={styles.searchBar}>
      <label className={styles.searchField}><Search size={14} aria-hidden="true" /><span className={styles.srOnly}>{t('find')}</span><input data-file-viewer-find className={styles.searchInput} ref={input} value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('findInFile')} placeholder={t('findInFile')} /></label>
      <span className={styles.statusText} role="status">{matches.length ? t('matchCount', { current: active + 1, total: matches.length }) : query ? t('noMatches') : ''}</span>
      <button className={styles.iconButton} title={t('previousMatch')} aria-label={t('previousMatch')} disabled={!matches.length} onClick={() => setActive((active + matches.length - 1) % matches.length)}><ChevronUp size={15} aria-hidden="true" /><span className={styles.srOnly}>{t('previousMatch')}</span></button>
      <button className={styles.iconButton} title={t('nextMatch')} aria-label={t('nextMatch')} disabled={!matches.length} onClick={() => setActive((active + 1) % matches.length)}><ChevronDown size={15} aria-hidden="true" /><span className={styles.srOnly}>{t('nextMatch')}</span></button>
      <span className={styles.toolbarSpacer} />
      <label className={styles.toggleLabel} title={t('wrapLongLines')}><input type="checkbox" checked={wrap} onChange={(event) => setWrap(event.target.checked)} /><WrapText size={14} aria-hidden="true" /><span>{t('wrap')}</span></label>
      <button className={styles.iconButton} title={t(copyStatus === 'copied' ? 'copied' : copyStatus === 'failed' ? 'copyFailed' : 'copyPage')} aria-label={t('copyPage')} onClick={() => { void writeClipboard(text).then(() => setCopyStatus('copied'), () => setCopyStatus('failed')); }}><CopyIcon size={15} aria-hidden="true" /><span className={styles.srOnly}>{t(copyStatus === 'copied' ? 'copied' : copyStatus === 'failed' ? 'copyFailed' : 'copyPage')}</span></button>
    </div>
    <div ref={body} className={`${styles.source} ${markdownStyles.markdown}`} tabIndex={0}
      onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); event.stopPropagation(); input.current?.focus(); } }}>
      {lines.map((nodes, index) => <div key={index} className={styles.line} data-file-line={index} data-selected={target.line === index + startLine || undefined}>
        <span className={styles.lineNumber} aria-hidden="true">{startLine + index}</span>
        <code className={wrap ? styles.wrap : styles.noWrap}>{nodes.length ? nodes : '\u200b'}</code>
      </div>)}
    </div>
    </div>
  </>;
}

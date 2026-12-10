'use client';

import { FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import MarkdownLink from '../MarkdownLink';

type Row = Record<string, unknown>;
const line = (value: unknown) => typeof value === 'string' ? value : '';
const rows = (value: unknown) => (Array.isArray(value) ? value.slice(0, 50) : []).filter((item): item is Row => !!item && typeof item === 'object');
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** A file citation: the file's name, with the cited passage on hover. */
export function ChatGptFileCite({ resolved }: { resolved: unknown }) {
  const data = (resolved && typeof resolved === 'object' ? resolved : {}) as Row;
  const name = line(data.name);
  if (!name) return null;
  return <span className="cortex-gpt-chip cortex-gpt-file" title={[name, line(data.location), line(data.snippet)].filter(Boolean).join('\n')}>
    <FileText size={11} aria-hidden="true" />{name}
  </span>;
}

/** The files a reply points to, listed under it. */
export function ChatGptFiles({ files }: { files: unknown }) {
  const items = rows(files).filter(item => line(item.name));
  if (!items.length) return null;
  return <span className="cortex-gpt-map">
    {items.map((item, index) => <span key={`${line(item.name)}:${index}`} className="cortex-gpt-place">
      <FileText size={14} aria-hidden="true" />
      <span>{line(item.name)}{line(item.description) ? <small>{line(item.description)}</small> : null}</span>
    </span>)}
  </span>;
}

/** ChatGPT's "Sources" control at the end of a researched reply. */
export function ChatGptSourceList({ sources }: { sources: unknown }) {
  const t = useTranslations('markdown');
  const items = rows(sources).filter(item => /^https?:\/\//i.test(line(item.url)));
  if (!items.length) return null;
  return <details className="cortex-gpt-sources">
    <summary>{t('sources', { count: items.length })}</summary>
    {items.map((item, index) => <span key={`${line(item.url)}:${index}`} className="cortex-gpt-place">
      <span><MarkdownLink href={line(item.url)}>{line(item.title) || line(item.url)}</MarkdownLink><small>{line(item.attribution) || host(line(item.url))}</small></span>
    </span>)}
  </details>;
}

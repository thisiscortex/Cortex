import { Star } from 'lucide-react';
import MarkdownLink from '../MarkdownLink';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const line = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const webUrl = (value: unknown) => /^https?:\/\//i.test(line(value)) ? line(value) : '';
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** `<LinkCard>`: source, two-line title and two-line snippet. */
export function ChatGptLinkCard({ attrs }: { attrs: Row }) {
  const data = { ...attrs, ...row(attrs.resolved) } as Row;
  const url = webUrl(data.url);
  const title = line(data.title) || url;
  if (!title) return null;
  const source = line(data.source ?? data.subtitle) || host(url);
  return <span className="cortex-gpt-linkcard">
    {source ? <small>{source}</small> : null}
    {url ? <MarkdownLink href={url}>{title}</MarkdownLink> : <strong>{title}</strong>}
    {line(data.snippet) ? <small>{line(data.snippet)}</small> : null}
  </span>;
}

export function ChatGptProductCard({ resolved }: { resolved: unknown }) {
  const data = row(resolved);
  const title = line(data.title);
  if (!title) return null;
  const url = webUrl(data.url);
  const image = webUrl(data.image);
  return <span className="cortex-gpt-linkcard">
    {image ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
    {url ? <MarkdownLink href={url}>{title}</MarkdownLink> : <strong>{title}</strong>}
    {line(data.price) || line(data.merchant) ? <small>{[line(data.price), line(data.merchant)].filter(Boolean).join(' · ')}</small> : null}
    {line(data.description) ? <small>{line(data.description)}</small> : null}
  </span>;
}

export function ChatGptRating({ resolved }: { resolved: unknown }) {
  const data = row(resolved);
  if (!line(data.rating)) return null;
  const url = webUrl(data.url);
  return <span className="cortex-gpt-rating">
    <Star size={13} fill="currentColor" aria-hidden="true" /> {line(data.rating)} <small>{line(data.reviews)}</small>
    {line(data.provider) ? <> <small>{url ? <MarkdownLink href={url}>{line(data.provider)}</MarkdownLink> : line(data.provider)}</small></> : null}
  </span>;
}

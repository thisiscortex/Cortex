import MarkdownLink from '../MarkdownLink';

function host(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** Citation chips. Unresolved references render nothing rather than raw ids. */
export default function ChatGptSources({ sources }: { sources: unknown }) {
  const items = (Array.isArray(sources) ? sources : []).filter((item): item is { url: string; title?: string } =>
    typeof item?.url === 'string' && /^https?:\/\//i.test(item.url) && !!host(item.url));
  return items.length ? <>{items.slice(0, 6).map(item => (
    <span key={item.url} className="cortex-gpt-chip" title={item.title || item.url}>
      <MarkdownLink href={item.url}>{host(item.url)}</MarkdownLink>
    </span>
  ))}</> : null;
}

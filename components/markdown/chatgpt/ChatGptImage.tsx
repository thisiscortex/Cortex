'use client';

const webUrl = (value: unknown) => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';

/** `<AsyncImage>`: the picture ChatGPT found for a query, or the query itself. */
export default function ChatGptImage({ attrs }: { attrs: Record<string, unknown> }) {
  const image = (attrs.image || {}) as Record<string, unknown>;
  const src = webUrl(image.src);
  const query = typeof attrs.query === 'string' ? attrs.query : '';
  const label = typeof image.title === 'string' && image.title ? image.title : query;
  if (!src) return label ? <p className="cortex-gpt-caption">{label}</p> : null;
  const pixels = parseInt(String(attrs.maxWidth), 10);
  const ratio = /^(\d{1,3}):(\d{1,3})$/.exec(String(attrs.aspectRatio));
  const picture = <img src={src} alt={label} loading="lazy" referrerPolicy="no-referrer"
    style={{ aspectRatio: ratio ? `${ratio[1]} / ${ratio[2]}` : undefined, objectFit: attrs.fit === 'contain' ? 'contain' : 'cover' }} />;
  const href = webUrl(image.href);
  return <span className="cortex-gpt-image" style={{ maxWidth: pixels > 0 ? Math.min(pixels, 640) : 320 }}>
    {href ? <a href={href} target="_blank" rel="noopener noreferrer" title={label}>{picture}</a> : picture}
  </span>;
}

/** `<AsyncImageGroup>`: the found pictures as a strip, each linking to its page. */
export function ChatGptImageGroup({ resolved, layout }: { resolved: unknown; layout?: unknown }) {
  const list = (resolved as { images?: unknown } | undefined)?.images;
  const images = (Array.isArray(list) ? list.slice(0, 12) : []).filter((image): image is Record<string, unknown> => !!webUrl(image?.src));
  // The "bento" layout is one large picture beside two stacked ones, with the total on the last.
  const bento = layout === 'bento' && images.length >= 3;
  return images.length ? <span className={bento ? 'cortex-gpt-images cortex-gpt-bento' : 'cortex-gpt-images'}>
    {(bento ? images.slice(0, 3) : images).map((image, index) => {
      const label = typeof image.title === 'string' ? image.title : '';
      const picture = <img src={webUrl(image.src)} alt={label} loading="lazy" referrerPolicy="no-referrer" />;
      const href = webUrl(image.href);
      return <span key={`${webUrl(image.src)}:${index}`}>
        {href ? <a href={href} target="_blank" rel="noopener noreferrer" title={label}>{picture}</a> : picture}
        {bento && index === 2 && images.length > 3 ? <small>{images.length}</small> : null}
      </span>;
    })}
  </span> : null;
}

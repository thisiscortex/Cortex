'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './web-artifact.module.css';

function documentTitle(html: string, fallback: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match?.[1]?.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || fallback;
}

export default function HtmlArtifactPreview({
  html,
  owner,
  identity,
  onOpenUrl,
  streaming = false,
  inline = false,
  title: widgetTitle,
}: {
  html: string;
  owner: string;
  identity: string;
  onOpenUrl: (url: string) => void | Promise<void>;
  streaming?: boolean;
  inline?: boolean;
  title?: string;
}) {
  const t = useTranslations('webArtifacts');
  const [expanded, setExpanded] = useState(inline);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(360);
  const [result, setResult] = useState<{ id?: string; title?: string; error?: string }>({});
  const title = useMemo(() => widgetTitle || documentTitle(html, t('previewTitle')), [html, t, widgetTitle]);
  const supported = !!owner && /(?:<!doctype\s+html|<html[\s>])/i.test(html);
  useEffect(() => { setExpanded(inline); setHeight(360); }, [identity, inline]);
  useEffect(() => {
    if (!inline || !result.id) return;
    const resize = (event: MessageEvent) => {
      const data = event.data;
      if (event.source !== frameRef.current?.contentWindow || event.origin !== 'null'
        || data?.id !== result.id) return;
      if (data.type === 'cortex:web-artifact-slide') {
        if (document.activeElement === frameRef.current) frameRef.current?.scrollIntoView({ block: 'start' });
        return;
      }
      if (data.type !== 'cortex:web-artifact-size' || typeof data.height !== 'number' || !Number.isFinite(data.height)) return;
      setHeight(Math.max(120, Math.min(760, Math.ceil(data.height))));
    };
    window.addEventListener('message', resize);
    return () => window.removeEventListener('message', resize);
  }, [inline, result.id]);

  useEffect(() => {
    if (!supported || streaming) return;
    let canceled = false;
    setResult({});
    fetch('/api/web-artifacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html, title, messageId: `${owner}:${identity}` }),
    }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t('unavailable'));
      return data as { id: string; title: string };
    }).then((data) => { if (!canceled) setResult(data); })
      .catch((error) => { if (!canceled) setResult({ error: error instanceof Error ? error.message : String(error) }); });
    return () => { canceled = true; };
  }, [html, identity, owner, streaming, supported, t, title]);

  if (!supported || streaming) return null;
  if (result.error) return <div className={styles.error} role="status">{t('unavailable')}: {result.error}</div>;
  if (!result.id) return <div className={styles.loading} role="status">{t('preparing')}</div>;
  const url = `/api/web-artifacts/${result.id}`;
  return (
    <section className={`${styles.preview} ${inline ? styles.inline : ''}`} aria-label={result.title || title}>
      <div className={styles.toolbar}>
        <strong>{result.title || title}</strong>
        <span className={styles.actions}>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
            {t(expanded ? 'hidePreview' : 'showPreview')}
          </button>
          <button type="button" onClick={() => void onOpenUrl(new URL(url, window.location.origin).toString())}>
            <ExternalLink size={13} aria-hidden="true" />{t('openInBrowser')}
          </button>
        </span>
      </div>
      {expanded ? <iframe ref={frameRef} style={inline ? { height } : undefined} title={result.title || title} src={inline ? `${url}?inline=1` : url} sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" /> : null}
    </section>
  );
}

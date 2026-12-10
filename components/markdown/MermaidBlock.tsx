'use client';

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { StreamdownContext, useIsCodeFenceIncomplete } from 'streamdown';
import { Maximize2 } from 'lucide-react';
import { writeClipboard } from '@/lib/clipboard';
import { CodeBlock, MarkdownCopyButton } from '@cortex/chat-markdown';
import MermaidFullscreen from './MermaidFullscreen';
import styles from '@cortex/chat-markdown/styles.css';

const MAX_MERMAID_CHARS = 50_000;
const MAX_MERMAID_EDGES = 500;
let renderSequence = 0;
let renderQueue: Promise<void> = Promise.resolve();

type MermaidTheme = 'dark' | 'default';

function currentTheme(): MermaidTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('theme-light') ? 'default' : 'dark';
}

function renderMermaid(source: string, theme: MermaidTheme): Promise<string> {
  const job = renderQueue.then(async () => {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme,
      maxTextSize: MAX_MERMAID_CHARS,
      maxEdges: MAX_MERMAID_EDGES,
      htmlLabels: false,
    });
    const id = `cortex-mermaid-${Date.now().toString(36)}-${renderSequence++}`;
    return (await mermaid.render(id, source)).svg;
  });
  renderQueue = job.then(() => undefined, () => undefined);
  return job;
}

export default function MermaidBlock({ code }: { code: string }) {
  const t = useTranslations('markdown');
  const incomplete = useIsCodeFenceIncomplete();
  const { isAnimating } = useContext(StreamdownContext);
  const pending = incomplete && isAnimating;
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [theme, setTheme] = useState<MermaidTheme>(() => currentTheme());
  const [rendered, setRendered] = useState<{ source: string; theme: MermaidTheme; svg: string }>();

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setTheme(currentTheme()));
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (pending || !code.trim() || code.length > MAX_MERMAID_CHARS) return;
    let disposed = false;
    void renderMermaid(code, theme).then((svg) => {
      if (!disposed) setRendered({ source: code, theme, svg });
    }).catch(() => {
      if (!disposed) setRendered(undefined);
    });
    return () => { disposed = true; };
  }, [code, pending, theme]);

  const ready = !pending && code.length <= MAX_MERMAID_CHARS
    && rendered?.source === code && rendered.theme === theme;
  useEffect(() => {
    if (!ready) setFullscreen(false);
  }, [ready]);

  const closeFullscreen = useCallback(() => {
    setFullscreen(false);
    requestAnimationFrame(() => fullscreenButtonRef.current?.focus());
  }, []);

  if (!ready) {
    return <CodeBlock code={code} language="mermaid" />;
  }

  return <div className={styles.mermaidBlock} data-markdown-mermaid data-mermaid-theme={rendered.theme}>
    <div className={styles.toolbar}>
      <span className={styles.language}>mermaid</span>
      <button
        ref={fullscreenButtonRef}
        type="button"
        className={styles.iconButton}
        onClick={() => setFullscreen(true)}
        aria-label={t('viewFullscreen')}
        title={t('viewFullscreen')}
        aria-haspopup="dialog"
        aria-expanded={fullscreen}
      >
        <Maximize2 size={15} strokeWidth={2} aria-hidden="true" />
      </button>
      <MarkdownCopyButton icon text={code} label={t('copyCode')} copiedLabel={t('copied')} failedLabel={t('failed')} writeText={writeClipboard} />
    </div>
    <div className={styles.mermaidScroll} tabIndex={0}>
      <div
        className={styles.mermaidDiagram}
        data-mermaid-diagram
        role="img"
        aria-label={t('mermaidDiagram')}
        dangerouslySetInnerHTML={{ __html: rendered.svg }}
      />
    </div>
    <MermaidFullscreen
      open={fullscreen}
      svg={rendered.svg}
      identity={`${rendered.theme}:${rendered.source}`}
      onClose={closeFullscreen}
    />
  </div>;
}

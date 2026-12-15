'use client';
import { useContext, useEffect, useRef, useState } from 'react';
import type { VisualizeDirective } from '@/lib/visualize/parse';
import { useTranslations } from 'next-intl';
import { Maximize2 } from 'lucide-react';
import InstallAsAppButton from '../installed-apps/InstallAsAppButton';
import { VisualizeFollowUpContext } from './VisualizeFollowUpContext';
import styles from './visualize.module.css';

export default function VisualizeFrame({ id, stateKey, directive }: { id: string; stateKey: string; directive: VisualizeDirective }) {
  const ui = useTranslations('interfaceLabels');
  const submitFollowUp = useContext(VisualizeFollowUpContext);
  const t = useTranslations('visualize');
  const [followUpError, setFollowUpError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  const [height, setHeight] = useState(260);
  const [theme, setTheme] = useState('dark');
  const [fontSize, setFontSize] = useState(14);
  const [followUp, setFollowUp] = useState<{title: string; prompt: string} | null>(null);
  // The frame reports pointer enter/leave (`HOVER_REPORTER` in lib/visualize/kit.ts),
  // because :hover never reaches this document while the pointer is over the iframe.
  const [frameHovered, setFrameHovered] = useState(false);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { type?: unknown; inside?: unknown } | null;
      if (data && data.type === 'cortex-visualize-hover' && typeof data.inside === 'boolean') setFrameHovered(data.inside);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => {
    if (!frameHovered) return;
    // A pointer event in this document means the pointer left the iframe; the
    // frame's own leave report is not delivered reliably. CSS :hover keeps the
    // icon up while the pointer is on the icon itself.
    const leave = () => setFrameHovered(false);
    document.addEventListener('pointermove', leave);
    return () => document.removeEventListener('pointermove', leave);
  }, [frameHovered]);
  useEffect(() => {
    const sync = () => {
      setTheme(document.documentElement.classList.contains('theme-light') ? 'light' : 'dark');
      const size = parseFloat(getComputedStyle(document.body).fontSize);
      if (Number.isFinite(size)) setFontSize(size);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ['class', 'style']});
    return () => { observer.disconnect(); port.current?.close(); };
  }, []);
  const initialize = () => {
    port.current?.close();
    const channel = new MessageChannel();
    port.current = channel.port1;
    channel.port1.onmessage = async ({data}) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'height' && typeof data.height === 'number' && Number.isFinite(data.height)) setHeight(Math.max(120, Math.min(1600, Math.ceil(data.height))));
      if (data.type === 'widget-state-write' && Number.isSafeInteger(data.id) && data.id > 0) {
        let ok = false;
        try {
          if (typeof data.state !== 'string' || new TextEncoder().encode(data.state).length > 16384) throw new Error('State too large');
          const state = JSON.parse(data.state);
          const response = await fetch(`/api/visualize/${id}/state?key=${encodeURIComponent(stateKey)}`, {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({state})});
          ok = response.ok;
        } catch { /* The widget receives a failed persistence receipt. */ }
        channel.port1.postMessage({type:'widget-state-result', id:data.id, ok});
      }
      if (data.type === 'open-external' && typeof data.href === 'string' && /^https?:\/\//i.test(data.href)) {
        const link = document.createElement('a'); link.href = data.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click();
      }
      if (data.type === 'scroll-to' && typeof data.top === 'number' && Number.isFinite(data.top) && data.top >= 0) frame.current?.scrollIntoView({block:'nearest'});
      if (data.type === 'follow-up' && typeof data.prompt === 'string' && data.prompt.length <= 16000) setFollowUp({title: typeof data.title === 'string' ? data.title.slice(0,250) : ui('visualizationFollowUp'), prompt:data.prompt});
    };
    channel.port1.start();
    frame.current?.contentWindow?.postMessage({type:'codex-visualization-initialize'}, '*', [channel.port2]);
  };
  return <div className={`${styles.visualize} ${directive.mode === 'wide' ? styles.wide : ''} ${frameHovered ? styles.hovered : ''}`}>
    <div className={styles.toolbar}>
      <InstallAsAppButton path={directive.path} />
      {/* Opens the assembled page (fragment + kit) in the system browser.
          Electron's open-external allows exactly this app's own
          /api/visualize/<id> URL; outside Electron it is a new tab. */}
      <button type="button" className={styles.expand} aria-label={t('openInBrowser')} title={t('openInBrowser')} onClick={() => {
        const url = new URL(`/api/visualize/${id}`, window.location.origin);
        url.search = new URLSearchParams({theme, mode:'wide', fontSize:String(fontSize), stateKey}).toString();
        // The window-open handler routes web pages to this session's Cortex Browser.
        window.open(url.toString(), '_blank', 'noopener');
      }}><Maximize2 size={14} aria-hidden="true" /></button>
    </div>
    <iframe ref={frame} src={`/api/visualize/${id}?theme=${theme}&mode=${directive.mode}&fontSize=${fontSize}&stateKey=${encodeURIComponent(stateKey)}`} title={directive.title || directive.path.split(/[\\/]/).pop() || ui('visualization')} height={height} sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" onLoad={initialize} />
    {followUp ? <div role="dialog" aria-modal="true" aria-label={followUp.title} className={styles.followUp}><strong>{followUp.title}</strong><pre>{followUp.prompt}</pre>{followUpError ? <p role="alert">{followUpError}</p> : null}{submitFollowUp ? <button type="button" onClick={() => { void submitFollowUp(followUp.prompt).then(() => setFollowUp(null)).catch(error => setFollowUpError(String(error.message))); }}>{ui('continueInThisConversation')}</button> : <p>Copy this prompt into this conversation to continue.</p>}<button type="button" onClick={() => { void navigator.clipboard.writeText(followUp.prompt); setFollowUp(null); }}>{ui('copyPrompt')}</button><button type="button" onClick={() => setFollowUp(null)}>{ui('cancel')}</button></div> : null}
  </div>;
}

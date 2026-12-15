'use client';
import { useTranslations } from 'next-intl';
import { useContext, useEffect, useState } from 'react';
import { parseVisualizeDirective } from '@/lib/visualize/parse';
import { MarkdownProjectPathContext, MarkdownPathContext } from '../markdown/MarkdownPathContext';
import { VisualizeContext } from './VisualizeContext';
import { VisualizeSessionContext } from './VisualizeFollowUpContext';
import VisualizeFrame from './VisualizeFrame';
import styles from './visualize.module.css';

export default function VisualizeBlock({ source }: { source: string }) {
  const ui = useTranslations('interfaceLabels');
  const { streaming, identity } = useContext(VisualizeContext);
  const session = useContext(VisualizeSessionContext);
  const project = useContext(MarkdownProjectPathContext);
  const cwd = useContext(MarkdownPathContext);
  const parsed = parseVisualizeDirective(source);
  const path = parsed?.value?.path;
  const [result, setResult] = useState<{ id?: string; stateKey?: string; error?: string }>({});
  useEffect(() => {
    if (streaming || !path) return;
    let canceled = false;
    setResult({});
    fetch('/api/visualize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, sessionCwd: project || cwd, messageId: `${session}:${identity}` }) })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Visualization unavailable'); return data; })
      .then(data => { if (!canceled) setResult(data); })
      .catch(error => { if (!canceled) setResult({ error: String(error.message) }); });
    return () => { canceled = true; };
  }, [path, streaming, identity, session, project, cwd]);
  if (!parsed?.value || result.error) return <div className={styles.unavailable} role="status"><small>Visualization unavailable: {parsed?.error || result.error}</small><code>{source}</code></div>;
  if (streaming || !result.id) return <div className={styles.skeleton} role="status" aria-label={ui('loadingVisualization')} />;
  return <VisualizeFrame stateKey={result.stateKey || ''} id={result.id} directive={parsed.value} />;
}

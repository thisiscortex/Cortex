'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Copy, Wand2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { writeClipboard } from '@/lib/clipboard';
import styles from './native-step-progress.module.css';

/** Splits a failure into its sentence and the log lines the main process attached after it. */
export function splitFailure(message: string): { summary: string; log: string } {
  const [summary, ...rest] = message.split(/\r?\n/);
  return { summary: summary.trim(), log: rest.join('\n').trim() };
}

/** The message that asks the session's agent to fix a failed mini app step. */
export function askAgentFixPrompt(t: ReturnType<typeof useTranslations>, appName: string, message: string): string {
  const { summary, log } = splitFailure(message);
  return t('askAgentPrompt', { app: appName, summary, log: log || summary });
}

/**
 * A failed step: what failed in one line, the log behind a disclosure, and the
 * two next steps — copy it, or (inside the app's session) ask the agent to fix it.
 */
export default function InstallAppError({ message, onAskAgent }: { message: string; onAskAgent?: (() => void) | null }) {
  const t = useTranslations('installApp');
  const [copied, setCopied] = useState(false);
  const { summary, log } = splitFailure(message);
  const box = useRef<HTMLDivElement>(null);
  // A failure usually lands below the step list: bring it into view.
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [message]);
  const copy = async () => {
    try { await writeClipboard(message); setCopied(true); window.setTimeout(() => setCopied(false), 1_500); } catch { /* clipboard refused */ }
  };
  return <div ref={box} className={styles.error} role="alert">
    <p>{summary}</p>
    {log ? <details className={styles.errorLog}>
      <summary><ChevronRight className={styles.chevron} size={13} aria-hidden="true" />{t('showLog')}</summary>
      <pre>{log}</pre>
    </details> : null}
    <div className={styles.errorActions}>
      <button type="button" onClick={() => void copy()}><Copy size={12} aria-hidden="true" />{copied ? t('copied') : t('copyLog')}</button>
      {onAskAgent ? <button type="button" onClick={onAskAgent}><Wand2 size={12} aria-hidden="true" />{t('askAgent')}</button> : null}
    </div>
  </div>;
}

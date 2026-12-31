'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, FolderOpen, ScanSearch } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

interface ProbeState {
  supported: boolean;
  ok?: boolean;
  code?: string;
  file?: string | null;
  steps?: { id: string; seconds: number; done: boolean }[];
}

type ProbeApi = (action: 'status' | 'run' | 'reveal', step?: string, phone?: string) => Promise<ProbeState>;

const KNOWN_CODES = ['need_accessibility', 'need_screen', 'number_invalid', 'dial_failed'];

const probeApi = (): ProbeApi | undefined =>
  (window as unknown as { claudeSessions?: { localConciergeUiProbe?: ProbeApi } })
    .claudeSessions?.localConciergeUiProbe;

/** macOS 14/15 only: records the call screens; the user just picks up and hangs up. */
export default function CallUiProbeCard() {
  const t = useTranslations('callAssistantSettings');
  const [state, setState] = useState<ProbeState | null>(null);
  const [running, setRunning] = useState<{ id: string; left: number } | null>(null);
  const [failed, setFailed] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => { void probeApi()?.('status').then(setState).catch(() => {}); }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setRunning((now) => now && { ...now, left: Math.max(0, now.left - 1) }), 1000);
    return () => clearTimeout(timer);
  }, [running]);

  const run = useCallback(async (id: string, seconds: number) => {
    setFailed('');
    setRunning({ id, left: seconds });
    try {
      const next = await probeApi()!('run', id, phone);
      setState(next);
      if (next.ok === false) setFailed(next.code ?? 'unknown');
    } catch (error) {
      setFailed((error as Error).message);
    } finally {
      setRunning(null);
    }
  }, [phone]);

  if (!state?.supported || !state.steps) return null;
  const complete = state.steps.every((step) => step.done);

  return (
    <details className={`${styles.card} ${styles.collapsible}`}>
      <summary className={styles.title}>
        <ScanSearch size={16} aria-hidden="true" />{t('probeTitle')}
        <ChevronDown size={16} className={styles.chevron} aria-hidden="true" />
      </summary>
      <div className={styles.hint}>{t('probeHint')}</div>
      {state.steps.map((step) => (
        <div key={step.id} className={`${styles.field} ${styles.probeStep}`}>
          <strong>{step.done && <Check size={12} aria-hidden="true" />} {t(`probe_${step.id}`)}</strong>
          <span>{t(`probe_${step.id}Do`)}</span>
          {step.id === 'outgoing' && (
            <input type="tel" value={phone} placeholder="+84901234567" aria-label={t('probeNumber')}
              disabled={running !== null} onChange={(event) => setPhone(event.target.value)} />
          )}
          <button type="button" className={styles.action} disabled={running !== null}
            onClick={() => void run(step.id, step.seconds)}>
            {running?.id === step.id
              ? running.left > 0 ? t('probeRecording', { left: running.left }) : t('probeReading')
              : step.done ? t('probeAgain') : t('probeStart')}
          </button>
        </div>
      ))}
      {failed && <div className={styles.error} role="alert">{KNOWN_CODES.includes(failed) ? t(`probe_${failed}`) : t('probeFailed', { code: failed })}</div>}
      {state.file && (
        <>
          {complete && <div className={styles.hint} role="status">{t('probeSend')}</div>}
          <button type="button" className={styles.action} onClick={() => void probeApi()?.('reveal')}>
            <FolderOpen size={14} aria-hidden="true" /> {t('probeReveal')}
          </button>
          <div className={styles.hint}>{state.file}</div>
        </>
      )}
    </details>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { InstallAsAppAction } from './useInstallAsAppState';
import type { NativeStepProgress } from './types';
import styles from './native-step-progress.module.css';

const TAIL_LINES = 6;

function elapsed(from: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - from) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** A running native step: how long it has run, how long it usually takes, and its last output lines. */
export default function NativeStepProgressView({ kind, progress, tauri = false }: { kind: InstallAsAppAction; progress: NativeStepProgress | null; tauri?: boolean }) {
  const t = useTranslations('installApp');
  // The step's own start when the host reports it, else when this view appeared.
  const [mounted] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const started = progress?.startedAt ? Date.parse(progress.startedAt) || mounted : mounted;
  const lines = progress?.lines.slice(-TAIL_LINES) ?? [];
  const hint = kind === 'dependencies' ? t('progress.hintDependencies') : kind === 'build' ? t(tauri ? 'progress.hintBuildTauri' : 'progress.hintBuild') : null;
  return <div className={styles.progress} role="status" aria-live="polite">
    <span className={styles.elapsed}>
      {progress?.cancelled ? t('progress.cancelling') : t('progress.elapsed', { time: elapsed(started, now) })}
      {hint ? ` · ${hint}` : ''}
    </span>
    {lines.length ? <pre className={styles.log} aria-label={t('progress.output')}>{lines.join('\n')}</pre> : null}
    <small className={styles.note}>{t('progress.closeHint')}</small>
  </div>;
}

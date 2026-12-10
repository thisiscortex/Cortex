'use client';

// Step 3's actions when GitHub already holds commits the local source lacks,
// so a plain sync is refused. Pushing again would fail the same way, so this
// replaces the normal footer: skip, or replace GitHub's history. Replacing
// erases those commits, so the first click only arms it and a second click
// within a few seconds confirms.

import { useEffect, useRef, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './builder.module.css';
import studio from './studio.module.css';

interface SyncDivergedNoticeProps {
  repository: string;
  busy: string | null;
  onReplace: () => Promise<unknown>;
  onSkip: () => void;
}

const ARM_MS = 4000;

export function SyncDivergedNotice({ repository, busy, onReplace, onSkip }: SyncDivergedNoticeProps) {
  const t = useTranslations('cortexBuilder');
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const replace = () => {
    if (!armed) {
      setArmed(true);
      timer.current = window.setTimeout(() => setArmed(false), ARM_MS);
      return;
    }
    if (timer.current) window.clearTimeout(timer.current);
    setArmed(false);
    void onReplace();
  };

  return (
    <div className={studio.syncDiverged} role="alert">
      <p className={studio.syncDivergedHint}>{t('syncDivergedHint', { repo: repository })}</p>
      <div className={studio.footer}>
        <span className={studio.spacer} />
        <button type="button" className={`${styles.button} ${styles.ghost}`} disabled={busy !== null} onClick={onSkip}>
          {t('syncSkip')}
        </button>
        <button
          type="button"
          className={`${styles.button} ${styles.danger}${armed ? ` ${studio.dangerArmed}` : ''}`}
          disabled={busy !== null}
          onClick={replace}
        >
          {busy !== null
            ? <><Loader2 size={14} className={styles.spinner} aria-hidden /> {busy}</>
            : <><TriangleAlert size={14} aria-hidden /> {armed ? t('syncReplaceConfirm') : t('syncReplace')}</>}
        </button>
      </div>
    </div>
  );
}

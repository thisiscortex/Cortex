'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CodexRemoteControlPairing } from '@/lib/codex-remote-control/types';
import claudeStyles from '../claude-remote-control/remote-control-settings.module.css';
import styles from './codex-remote-control.module.css';

interface Props {
  pairing: CodexRemoteControlPairing;
  busy: boolean;
  onCancel: () => void;
}

function useSecondsLeft(expiresAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.round(expiresAt - now / 1000));
}

/** The short-lived manual pairing code, with its countdown. It is a credential: shown, never copied into logs. */
export default function CodexPairingCallout({ pairing, busy, onCancel }: Props) {
  const t = useTranslations('codexRemoteControl');
  const seconds = useSecondsLeft(pairing.expiresAt);
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, '0');
  return <div className={`${styles.pairCard} ${claudeStyles.tone_warn}`} role="status">
    <div className={styles.pairHeader}>
      <strong className={styles.pairTitle}>{t('pairTitle')}</strong>
      <button type="button" className={claudeStyles.secondaryButton} disabled={busy} onClick={onCancel}>{t('pairCancel')}</button>
    </div>
    <p className={styles.pairSteps}>{t('pairSteps')}</p>
    <div className={styles.pairCodeRow}>
      <code className={styles.pairCode} aria-label={t('pairCodeLabel')}>{pairing.manualPairingCode}</code>
      <span className={styles.pairExpiry}>{seconds > 0 ? t('pairExpires', { time: `${minutes}:${remainder}` }) : t('pairExpired')}</span>
    </div>
  </div>;
}

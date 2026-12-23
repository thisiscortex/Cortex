'use client';

import { MousePointer2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './composer-computer-nudge.module.css';

/**
 * Voice is running without Computer control. This is an optional upgrade, not a
 * fault, so it stays apart from the live-voice status line and its error tone.
 */
export function ComposerComputerNudge({ saving, onEnable }: { saving?: boolean; onEnable: () => void }) {
  const t = useTranslations('chat');
  return (
    <div className={styles.root} role="status">
      <MousePointer2 className={styles.icon} size={14} strokeWidth={2.2} aria-hidden="true" />
      <span className={styles.label}>{t('computerOffTitle')}</span>
      <button type="button" className={styles.action} disabled={saving} onClick={onEnable}>
        {saving ? t('computerTurningOn') : t('computerTurnOn')}
      </button>
    </div>
  );
}

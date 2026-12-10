'use client';

import { Crosshair } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './pointer-mark-notice.module.css';

/**
 * Brief, non-interactive confirmation that the pointer position was recorded
 * with the message just sent. Only coordinates were kept; nothing was captured.
 */
export function PointerMarkNotice({ visible }: { visible: boolean }) {
  const t = useTranslations('pointerContext');
  if (!visible) return null;
  return (
    <div className={styles.notice} role="status" aria-live="polite" title={t('markedTitle')}>
      <Crosshair className={styles.icon} size={13} strokeWidth={2.2} aria-hidden="true" />
      <span>{t('marked')}</span>
    </div>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import styles from './MessageRevealCover.module.css';

/** Hides a conversation while it reads older pages toward a Global Search match. */
export function MessageRevealCover() {
  const t = useTranslations('chat');
  return (
    <div className={styles.cover} role="status" aria-live="polite" aria-atomic="true">
      <span className={styles.spinner} aria-hidden="true" />
      <span>{t('revealLoading')}</span>
    </div>
  );
}

'use client';

import { ArrowDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './ScrollToEndButton.module.css';

/** Floating "jump to latest" control shown while the reader is above the tail. */
export function ScrollToEndButton({ visible, onClick }: { visible: boolean; onClick: () => void }) {
  const t = useTranslations('chat');
  return (
    <button
      type="button"
      className={`${styles.button}${visible ? ` ${styles.visible}` : ''}`}
      onClick={onClick}
      aria-label={t('scrollToLatest')}
      title={t('scrollToLatest')}
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
    >
      <ArrowDown size={18} strokeWidth={2} aria-hidden />
    </button>
  );
}

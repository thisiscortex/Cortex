'use client';

import { MonitorDot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './JarvisHud.module.css';

/** The folded HUD: the bar's red icon alone. It can be dragged, and a click opens the HUD. */
export default function JarvisDot({ onOpen }: { onOpen: () => void }) {
  const t = useTranslations('chatHud');
  return (
    <button type="button" className={styles.dot} data-jarvis-drag onClick={onOpen} aria-label={t('liveShowHud')} title={t('liveShowHud')}>
      <MonitorDot size={18} aria-hidden="true" />
    </button>
  );
}

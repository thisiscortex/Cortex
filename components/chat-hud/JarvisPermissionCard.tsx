'use client';

import { useTranslations } from 'next-intl';
import { Check, CircleAlert } from 'lucide-react';
import type { JarvisLive } from './useJarvisLive';
import styles from './JarvisHud.module.css';

/** A call needs both macOS grants; it starts by itself as soon as they are given. */
export default function JarvisPermissionCard({ live }: { live: JarvisLive }) {
  const t = useTranslations('chatHud');
  const rows = [
    { granted: live.permissions.accessibility, label: t('livePermAccessibility') },
    { granted: live.permissions.screen, label: t('livePermScreen') },
  ];
  return (
    <div className={styles.setup} role="group" aria-label={t('livePermTitle')} data-jarvis-drag>
      <strong>{t('livePermTitle')}</strong>
      <ul className={styles.grants}>
        {rows.map((row) => (
          <li key={row.label} data-granted={row.granted}>
            {row.granted ? <Check size={13} aria-hidden="true" /> : <CircleAlert size={13} aria-hidden="true" />}
            {row.label}
          </li>
        ))}
      </ul>
      <p>{t('livePermHint')}</p>
      <div className={styles.setupActions}>
        <button type="button" onClick={live.grant}>{t('livePermGrant')}</button>
        <button type="button" onClick={live.start}>{t('liveRecheck')}</button>
      </div>
    </div>
  );
}

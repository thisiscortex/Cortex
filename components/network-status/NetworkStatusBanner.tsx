'use client';

import { Wifi, WifiOff, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useNetworkBannerState } from './useNetworkStatus';
import styles from './network-status.module.css';

/** App-wide floating notice while the machine has no network connection. */
export default function NetworkStatusBanner() {
  const t = useTranslations('networkStatus');
  const { phase, dismiss } = useNetworkBannerState();
  if (phase === 'hidden') return null;
  const offline = phase === 'offline';
  return (
    <div
      className={`${styles.banner} ${offline ? styles.offline : styles.restored}`}
      role={offline ? 'alert' : 'status'}
      aria-live={offline ? 'assertive' : 'polite'}
      data-network-status={phase}
    >
      {offline
        ? <WifiOff className={styles.icon} size={15} aria-hidden="true" />
        : <Wifi className={styles.icon} size={15} aria-hidden="true" />}
      <div className={styles.copy}>
        <span className={styles.title}>{t(offline ? 'offlineTitle' : 'restoredTitle')}</span>
        {offline && <span className={styles.body}>{t('offlineBody')}</span>}
      </div>
      <button type="button" className={styles.dismiss} onClick={dismiss} aria-label={t('dismiss')}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

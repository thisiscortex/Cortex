'use client';

import { WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useOnline } from './useNetworkStatus';
import styles from './network-status.module.css';

/**
 * Replaces the generic "Something went wrong" card when a send failed because
 * the provider could not be reached (`network_unavailable`). No AI repair or
 * diagnosis is offered: neither can run without a connection.
 */
export default function NetworkErrorCard() {
  const t = useTranslations('networkStatus');
  const online = useOnline();
  return (
    <div className={styles.card} role="alert" data-network-error>
      <WifiOff className={styles.cardIcon} size={18} aria-hidden="true" />
      <div className={styles.copy}>
        <span className={styles.title}>{t('cardTitle')}</span>
        <span className={styles.body}>{t('cardBody')}</span>
        <span className={styles.cardState} data-network-online={online ? 'true' : 'false'}>
          {t(online ? 'cardBackOnline' : 'cardStillOffline')}
        </span>
      </div>
    </div>
  );
}

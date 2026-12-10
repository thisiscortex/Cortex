'use client';

import { AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './provider-auth.module.css';

export function ProviderApiKeyAttentionCard({
  provider,
  onOpenSettings,
}: {
  provider: 'claude' | 'codex';
  onOpenSettings: () => void;
}) {
  const t = useTranslations('settings');
  const label = provider === 'claude' ? 'Claude' : 'Codex';
  return (
    <div className={styles.attentionCard} role="alert">
      <span className={styles.attentionIcon} aria-hidden="true"><AlertTriangle size={15} /></span>
      <div className={styles.attentionBody}>
        <div className={styles.attentionTitle}>{t('providerAuthAttentionTitle', { provider: label })}</div>
        <div className={styles.attentionNote}>{t('providerAuthAttentionNote')}</div>
        <button type="button" className={styles.attentionAction} onClick={onOpenSettings}>
          {t('providerAuthOpenModelAccess')}
        </button>
      </div>
    </div>
  );
}

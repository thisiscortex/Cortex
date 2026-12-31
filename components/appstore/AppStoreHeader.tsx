'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Search, X } from 'lucide-react';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import styles from './appstore.module.css';

/** `cortex` = no Builder Pass, but Cortex access is active. */
export type ProPillState = 'active' | 'cortex' | 'inactive' | 'checking';

/** Title, subtitle, search and the Pro status pill. */
export default function AppStoreHeader({
  query,
  onQueryChange,
  pro,
  periodEndsAt,
  proExpanded,
  onProClick,
  onClose,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  pro: ProPillState;
  /** End of the Builder Pass period, when the service reports one. */
  periodEndsAt?: string;
  proExpanded: boolean;
  onProClick: () => void;
  onClose: (() => void) | undefined;
}) {
  const t = useTranslations('appstore.store');
  const locale = useLocale();
  const activeLabel = periodEndsAt
    ? t('builderProActiveUntil', { date: new Date(periodEndsAt).toLocaleDateString(locale, { dateStyle: 'medium' }) })
    : t('builderProActive');
  const proLabel = pro === 'active' ? activeLabel : pro === 'cortex' ? t('cortexPassActive') : pro === 'checking' ? t('builderProChecking') : t('builderProInactive');
  return (
    <header className={styles.header}>
      <div>
        <h1 className={styles.title}>{t('title')}</h1>
        <p className={styles.subtitle}>{ACTIVE_PRODUCT_ID === 'w3i' ? t('subtitleW3i') : t('subtitle')}</p>
      </div>
      <div className={styles.headerTools}>
        <label className={styles.search}>
          <Search size={17} strokeWidth={1.7} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            aria-label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
          />
        </label>
        <button
          type="button"
          className={`${styles.pro}${pro === 'active' || pro === 'cortex' ? '' : ` ${styles.proInactive}`}`}
          aria-expanded={proExpanded}
          onClick={onProClick}
        >
          <i aria-hidden="true" />
          {proLabel}
        </button>
        {onClose && (
          <button type="button" className={styles.close} onClick={onClose} aria-label={t('close')}>
            <X size={16} />
          </button>
        )}
      </div>
    </header>
  );
}

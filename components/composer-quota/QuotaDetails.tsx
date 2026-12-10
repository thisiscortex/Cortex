'use client';

import { X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import type { LiveQuotaProvider } from '@/lib/usage/live-quota-types';
import type { UsageQuotaWindow } from '@/lib/usage/types';
import { quotaRemaining, quotaTone } from './quota-model';
import styles from './composer-quota.module.css';

export default function QuotaDetails({ id, provider, windows, asOf, now, stale, loading, spark, windowLabel, percent, onClose }: {
  id: string;
  provider: LiveQuotaProvider;
  windows: UsageQuotaWindow[];
  asOf?: string;
  now: number;
  stale: boolean;
  loading: boolean;
  spark: boolean;
  windowLabel: (minutes: number) => string;
  percent: (remaining: number) => string;
  onClose: () => void;
}) {
  const t = useTranslations('composerQuota');
  const format = useFormatter();
  const resetLabel = (resetsAt: number) => {
    if (!resetsAt) return t('resetUnknown');
    const minutes = Math.ceil((resetsAt * 1000 - now) / 60_000);
    if (minutes <= 0) return t('resetting');
    const duration = minutes >= 1440
      ? t('daysHours', { days: Math.floor(minutes / 1440), hours: Math.floor(minutes / 60) % 24 })
      : minutes >= 60 ? t('hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
        : t('minutes', { count: minutes });
    return t('resetsIn', { duration });
  };
  const observedAt = asOf ? Date.parse(asOf) : NaN;
  return (
    <AppOverlay id={id} className={styles.popover} role="dialog" aria-labelledby={`${id}-title`}>
      <div className={styles.heading}>
        <strong id={`${id}-title`}>{t('title', { provider: t(provider), bucket: spark ? t('sparkSuffix') : '' })}</strong>
        <button type="button" className={styles.close} onClick={onClose} aria-label={t('close')}><X size={15} aria-hidden="true" /></button>
      </div>
      <p className={styles.note}>{t('accountShared')}</p>
      {windows.map((window, index) => {
        const remaining = quotaRemaining(window);
        const label = windowLabel(window.windowMinutes);
        return <div key={`${window.windowMinutes}:${index}`} className={styles.window} data-tone={stale ? 'normal' : quotaTone(remaining)}>
          <div className={styles.windowHeading}><span>{label}</span><strong>{t('percentLeft', { percent: percent(remaining) })}</strong></div>
          <div className={styles.track} role="progressbar" aria-label={t('windowAria', { window: label })}
            aria-valuenow={remaining} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${remaining}%` }} />
          </div>
          <span className={styles.note} title={window.resetsAt ? format.dateTime(window.resetsAt * 1000, { dateStyle: 'medium', timeStyle: 'short' }) : undefined}>{resetLabel(window.resetsAt)}</span>
        </div>;
      })}
      {!windows.length && <p className={styles.empty}>{t(loading ? 'loading' : 'unavailableDetail')}</p>}
      {stale && <p className={styles.note}>{t('staleDetail')}</p>}
      {Number.isFinite(observedAt) && <p className={styles.updated}>{t('updatedAt', { time: format.dateTime(observedAt, { dateStyle: 'short', timeStyle: 'short' }) })}</p>}
    </AppOverlay>
  );
}

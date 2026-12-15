'use client';

import { useTranslations } from 'next-intl';
import type { UsageQuotaWindow as QuotaWindow } from '@/lib/usage/types';
import { clamp, formatReset, implausibleReset } from './quota-format';
import styles from './usage.module.css';

export default function QuotaBar({ label, window, now }: { label: string; window?: QuotaWindow; now: number }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('usage');
  if (!window) return <div className="usage-quota-muted">{label} unavailable</div>;
  // A window past its provider-reported reset has rolled over; the old usage no longer applies.
  const usedPercent = window.resetsAt > 0 && window.resetsAt * 1000 <= now ? 0 : window.usedPercent;
  const level = usedPercent >= 90 ? 'danger' : usedPercent >= 70 ? 'warn' : '';
  const remainingPercent = clamp(100 - usedPercent, 0, 100);
  return (
    <div
      className={`usage-quota-row ${styles.row} ${level}`}
      title={ui('quotaUsage', { value: Math.round(remainingPercent), other: Math.round(usedPercent) })}
    >
      <span>{label}</span>
      <div className="usage-quota-track" role="progressbar" aria-label={ui('valueQuotaRemaining', { value: label })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remainingPercent}><span style={{ width: `${remainingPercent}%` }} /></div>
      <strong>{Math.round(remainingPercent)}% left</strong>
      {implausibleReset(window, now)
        ? <em className={styles.resetPending} aria-busy="true" title={t('loadingLimits')}>…</em>
        : <em>{formatReset(window.resetsAt, now)}</em>}
    </div>
  );
}

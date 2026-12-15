'use client';

import { useTranslations } from 'next-intl';
import type { UsageQuotaResponse } from '@/lib/usage/quota';
import { quotaWindowLabel } from '@/lib/usage/quota-windows';
import QuotaBar from './QuotaBar';
import QuotaLoading from './QuotaLoading';
import { formatTime, isQuotaWindow } from './quota-format';
import styles from './usage.module.css';

export default function AntigravityQuotaBlock({ quota, now }: {
  quota: UsageQuotaResponse['antigravity'];
  now: number;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('usage');
  if (quota && 'unavailable' in quota && quota.notInstalled) return null;
  const available = quota && !('unavailable' in quota) ? quota : null;
  const live = !!available?.additionalLimits?.length;
  const status = live ? null : quota ? t('quotaUnavailable') : t('loadingLimits');
  const reason = available?.reason || (quota && 'reason' in quota ? quota.reason : undefined);
  return (
    <div className="usage-quota-block" data-antigravity-quota>
      <div className="usage-quota-head">
        <span className="usage-provider-pill antigravity" title={available ? ui('asOfValue', { value: new Date(available.asOf).toLocaleString() }) : undefined}>Antigravity</span>
        {status && <span>{status}</span>}
      </div>
      {live ? available!.additionalLimits!.map((bucket) => (
        <div key={bucket.limitId} className={styles.bucket}>
          <div className={styles.bucketTitle} title={ui('asOfValue', { value: new Date(bucket.timestamp).toLocaleString() })}>
            {bucket.limitName || bucket.limitId}
            {available!.stale && ` · ${formatTime(available!.asOf)}`}
          </div>
          {[bucket.primary, bucket.secondary].filter(isQuotaWindow).map((window) => (
            <QuotaBar key={window.windowMinutes} label={quotaWindowLabel(window.windowMinutes)} window={window} now={now} />
          ))}
        </div>
      )) : !quota ? <QuotaLoading label={t('loadingLimits')} rows={4} /> : <div className="usage-quota-muted">{reason || status}</div>}
    </div>
  );
}

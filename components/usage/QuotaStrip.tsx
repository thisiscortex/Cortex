'use client';

import { useTranslations } from 'next-intl';
import type { UsageQuotaResponse } from '@/lib/usage/quota';
import QuotaBar from './QuotaBar';
import AntigravityQuotaBlock from './AntigravityQuotaBlock';
import QuotaLoading from './QuotaLoading';
import { isQuotaWindow, formatTime } from './quota-format';
import { quotaWindowLabel } from '@/lib/usage/quota-windows';
import styles from './usage.module.css';

export default function QuotaStrip({ quota, now }: { quota: UsageQuotaResponse | null; now: number }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('usage');
  const codex = quota?.codex && !('unavailable' in quota.codex) ? quota.codex : null;
  const claude = quota?.claude;
  const claudeHidden = !!claude && 'unavailable' in claude && !!claude.notInstalled;
  const claudeAvailable = claude && !('unavailable' in claude) ? claude : null;
  const claudeLive = !!claudeAvailable && (isQuotaWindow(claudeAvailable.primary) || isQuotaWindow(claudeAvailable.secondary));
  const codexStatus = codex
    ? codex.source === 'local'
      ? codex.stale ? `as of ${formatTime(codex.asOf)}` : t('localSnapshot')
      : null
    : quota?.codex ? t('quotaUnavailable') : t('loadingLimits');
  const claudeAuthState = claude && 'authState' in claude ? claude.authState : undefined;
  const claudeStatus = claudeLive ? null
    : claudeAuthState === 'reauth_required' ? t('quotaSignInAgain')
      : claude ? t('quotaUnavailable') : t('loadingLimits');
  return (
    <section className="usage-quota-strip">
      {!claudeHidden && <div className="usage-quota-block">
        <div className="usage-quota-head">
          <span className="usage-provider-pill claude" title={claudeAvailable?.reason || (claudeAvailable ? ui('asOfValue', { value: new Date(claudeAvailable.asOf).toLocaleString() }) : undefined)}>Claude</span>
          {claudeStatus && <span>{claudeStatus}</span>}
        </div>
        {claudeLive && claudeAvailable ? (
          <>
            <QuotaBar label={ui('fiveHours')} window={isQuotaWindow(claudeAvailable.primary) ? claudeAvailable.primary : undefined} now={now} />
            <QuotaBar label={ui('week')} window={isQuotaWindow(claudeAvailable.secondary) ? claudeAvailable.secondary : undefined} now={now} />
          </>
        ) : !claude ? <QuotaLoading label={t('loadingLimits')} /> : (
          <div className="usage-quota-muted">{'reason' in claude && claude.reason ? claude.reason : claudeStatus}</div>
        )}
      </div>}
      <div className="usage-quota-block">
        <div className="usage-quota-head">
          <span className="usage-provider-pill codex" title={codex?.reason || (codex ? ui('asOfValue', { value: new Date(codex.asOf).toLocaleString() }) : undefined)}>Codex</span>
          {(codex?.planType || codexStatus) && <span>{[codex?.planType, codexStatus].filter(Boolean).join(' · ')}</span>}
        </div>
        {codex ? (
          <>
            {[codex.primary, codex.secondary].filter(isQuotaWindow).map((window, index) => (
              <QuotaBar key={`codex:${index}`} label={quotaWindowLabel(window.windowMinutes)} window={window} now={now} />
            ))}
            {codex.additionalLimits?.map((bucket) => (
              <div key={bucket.limitId} className={styles.bucket}>
                <div className={styles.bucketTitle} title={ui('asOfValue', { value: new Date(bucket.timestamp).toLocaleString() })}>
                  {bucket.limitName || bucket.limitId}
                  {codex.source === 'local' && ` · snapshot ${formatTime(bucket.timestamp)}`}
                </div>
                {[bucket.primary, bucket.secondary].filter(isQuotaWindow).map((window, index) => (
                  <QuotaBar key={`${bucket.limitId}:${index}`} label={quotaWindowLabel(window.windowMinutes)} window={window} now={now} />
                ))}
              </div>
            ))}
          </>
        ) : !quota?.codex ? <QuotaLoading label={t('loadingLimits')} /> : (
          <div className="usage-quota-muted">{codexStatus}</div>
        )}
      </div>
      <AntigravityQuotaBlock quota={quota?.antigravity} now={now} />
    </section>
  );
}

'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ExternalLink, RefreshCw, Sparkles } from 'lucide-react';
import { formatSubscriptionExpiry } from './subscriptionUi';
import type { AppStoreSubscription } from '../session-workspace/types';
import styles from './AppStoreSubscriptionBanner.module.css';
import { trackAnalyticsEvent } from '@/lib/analytics/client';

export default function AppStoreSubscriptionBanner({
  subscription,
  loading,
  checkoutBusy,
  checkoutError,
  onRefresh,
  onCheckout,
  onRestore,
  restoreBusy,
  onOpenManagement,
}: {
  subscription: AppStoreSubscription | null;
  loading: boolean;
  checkoutBusy: boolean;
  checkoutError: string | null;
  onRefresh: () => Promise<unknown> | void;
  onCheckout: () => Promise<unknown> | void;
  onRestore: () => Promise<unknown> | void;
  restoreBusy: boolean;
  onOpenManagement: (url: string) => Promise<unknown> | void;
}) {
  const t = useTranslations('appstore');
  const [managementBusy, setManagementBusy] = useState(false);
  const [managementError, setManagementError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const openManagement = async () => {
    if (!subscription?.manageUrl) return;
    trackAnalyticsEvent('subscription_manage_click', { source: 'offer_banner' });
    setManagementBusy(true);
    setManagementError(null);
    try {
      await onOpenManagement(subscription.manageUrl);
    } catch (error) {
      setManagementError(error instanceof Error ? error.message : t('couldNotOpenManagement'));
    } finally {
      setManagementBusy(false);
    }
  };

  const restorePurchase = async () => {
    trackAnalyticsEvent('pass_restore_click', { source: 'offer_banner' });
    setRestoreError(null);
    try {
      await onRestore();
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : 'Could not open Whop purchase recovery.');
    }
  };

  if (subscription?.subscribed) {
    return (
      <div className="appstore-subscription active appstore-active-pass">
        <span className="appstore-active-mark" aria-hidden="true">
          <Check size={22} strokeWidth={2.8} />
          <i />
        </span>
        <div className="appstore-active-copy">
          <div className="appstore-active-eyebrow">
            <Sparkles size={11} strokeWidth={2.5} />
            <span>{t('builderStoreName')}</span>
            <em><i /> {t('active')}</em>
          </div>
          <strong>{t('builderStoreUnlocked')}</strong>
          <span className="appstore-active-expiry">{formatSubscriptionExpiry(subscription)}</span>
          {managementError && <span className={styles.managementError} role="alert">{managementError}</span>}
        </div>
        <div className={styles.activeActions}>
          <button
            type="button"
            className={`appstore-btn install ${styles.manageButton}`}
            onClick={() => void openManagement()}
            disabled={!subscription.manageUrl || managementBusy}
            title={subscription.manageUrl ? t('openWhopLicenseSettings') : t('managementLinkUnavailable')}
          >
            <ExternalLink size={13} />
            <span>
              <strong>{managementBusy ? t('opening') : t('manageSubscription')}</strong>
              <small>{subscription.manageUrl ? t('licenseBilling') : t('linkUnavailable')}</small>
            </span>
          </button>
          <button
            type="button"
            className="appstore-btn ghost appstore-active-refresh"
            onClick={() => void onRefresh()}
            disabled={loading}
            aria-label={t('refreshWhopSubscription')}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>
              <strong>{loading ? t('syncing') : t('syncAccess')}</strong>
              <small>{t('checkWhop')}</small>
            </span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="appstore-subscription locked appstore-offer">
      <div className="appstore-offer-headline">
        <div className="appstore-offer-eyebrow">
          <Sparkles size={12} strokeWidth={2.4} />
          <span>{t('builderStoreName')}</span>
          <em>{t('allAccess')}</em>
        </div>
        <strong>{t('onePassEveryInstall')}</strong>
      </div>
      <div className="appstore-offer-copy">
        <p>{subscription?.expiresAt
          ? formatSubscriptionExpiry(subscription)
          : t('unlockEveryTool')}</p>
        <div className="appstore-offer-perks" aria-label={t('subscriptionBenefits')}>
          <span><Check size={11} strokeWidth={3} /> {t('allApps')}</span>
          <span><Check size={11} strokeWidth={3} /> {t('instantAccess')}</span>
        </div>
        {(checkoutError || restoreError || subscription?.error) && (
          <div className="appstore-offer-error" role="alert">{checkoutError || restoreError || subscription?.error}</div>
        )}
        {managementError && <div className="appstore-offer-error" role="alert">{managementError}</div>}
      </div>
      <div className={styles.offerActions}>
        {subscription?.manageUrl && (
          <button
            type="button"
            className={`appstore-btn ghost ${styles.restoreButton}`}
            onClick={() => void openManagement()}
            disabled={managementBusy}
          >
            <ExternalLink size={13} />
            {managementBusy ? t('openingBilling') : t('manageSubscription')}
          </button>
        )}
        <button
          type="button"
          className={`appstore-btn ghost ${styles.restoreButton}`}
          onClick={() => void restorePurchase()}
          disabled={loading || checkoutBusy || restoreBusy}
        >
          <RefreshCw size={13} className={restoreBusy ? 'spin' : undefined} />
          {restoreBusy ? t('startingRestore') : t('restorePurchase')}
        </button>
        <button
          type="button"
          className="appstore-btn install appstore-offer-cta"
          onClick={() => void onCheckout()}
          disabled={loading || checkoutBusy || restoreBusy}
        >
          <span className="appstore-offer-cta-label">
            <Sparkles size={14} strokeWidth={2.4} />
            {loading ? t('checking') : checkoutBusy ? t('openingWhop') : t('unlockAppStore')}
          </span>
          <span className="appstore-offer-cta-meta">
            {t('secureCheckoutWhop')} <ExternalLink size={10} />
          </span>
        </button>
      </div>
    </div>
  );
}

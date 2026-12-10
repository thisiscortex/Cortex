'use client';

import { useState } from 'react';
import { useProductT } from '@/components/appstore/useProductT';
import { AppOverlay } from '../../NativeViewOcclusion';
import { trackAnalyticsEvent } from '@/lib/analytics/client';
import { Check, RefreshCw, X } from 'lucide-react';
import { BUILDER_PASS_CHECKOUT_EVENT, BUILDER_PASS_RESTORE_EVENT } from '../../cortex-builder/mini-app/useBuilderPass';
import { hasActiveAppStoreSubscription } from '../subscriptionUi';
import { usePassPricing } from '../usePassPricing';
import type { AppStoreSubscription } from '../../session-workspace/types';
import styles from './AppStorePaywallModal.module.css';

export default function AppStorePaywallModal({
  subscription,
  onClose,
  onRefresh,
  restoreBusy,
}: {
  subscription: AppStoreSubscription | null;
  onClose: () => void;
  onRefresh: () => Promise<AppStoreSubscription>;
  restoreBusy: boolean;
}) {
  const t = useProductT();
  const pricing = usePassPricing();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(subscription?.error || null);

  // The App Store is unlocked by the Builder Pass, bought in the shared checkout dialog.
  const startCheckout = () => {
    trackAnalyticsEvent('pass_checkout_click', { source: 'paywall' });
    window.dispatchEvent(new Event(BUILDER_PASS_CHECKOUT_EVENT));
    onClose();
  };

  // A dismissal is the user closing without buying; closing after a
  // successful refresh goes straight to onClose.
  const dismiss = () => {
    trackAnalyticsEvent('paywall_dismiss');
    onClose();
  };

  const refresh = async () => {
    trackAnalyticsEvent('pass_refresh_click', { source: 'paywall' });
    setBusy(true);
    setError(null);
    const next = await onRefresh();
    setBusy(false);
    if (hasActiveAppStoreSubscription(next)) onClose();
    else if (next.error) setError(next.error);
    else setError(t('paymentNotFound'));
  };

  const restore = () => {
    trackAnalyticsEvent('pass_restore_click', { source: 'paywall' });
    window.dispatchEvent(new Event(BUILDER_PASS_RESTORE_EVENT));
    onClose();
  };

  return (
    <AppOverlay className="appstore-paywall-overlay" onClick={dismiss} role="presentation">
      <section
        className="appstore-paywall"
        role="dialog"
        aria-modal="true"
        aria-labelledby="appstore-paywall-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="appstore-drawer-close" onClick={dismiss} aria-label={t('closePaymentPopup')}>
          <X size={16} />
        </button>
        <article className="cortex-gate-plan">
          <span className="cortex-gate-eyebrow">{t('gateForCreators')}</span>
          <h3 id="appstore-paywall-title">{t('gateBuilderTitle')}</h3>
          <p className="cortex-gate-tagline">{t('gateBuilderTagline')}</p>
          <div className="cortex-gate-price"><b>{pricing.builder}</b><span>{t('gatePerMonth')}</span></div>
          <ul>
            <li><Check size={14} /> {t('gateBuilderFeatureEverything')}</li>
            <li><Check size={14} /> {t('gateBuilderFeaturePublish')}</li>
            <li><Check size={14} /> {t('gateBuilderFeatureDistribute')}</li>
          </ul>
          {error && <div className="appstore-paywall-error" role="alert">{error}</div>}
          <button type="button" className="cortex-gate-cta solid" onClick={startCheckout} disabled={busy || restoreBusy}>
            {t('gateBecomeBuilder')}
          </button>
          <small className="cortex-gate-note">{t('gateBuilderIncluded')}</small>
        </article>
        <div className={styles.links}>
          <button type="button" onClick={() => void refresh()} disabled={busy || restoreBusy}>
            <RefreshCw size={12} className={busy ? 'spin' : ''} /> {t('checkPayment')}
          </button>
          <button type="button" onClick={restore} disabled={busy || restoreBusy}>{t('restorePurchase')}</button>
        </div>
      </section>
    </AppOverlay>
  );
}

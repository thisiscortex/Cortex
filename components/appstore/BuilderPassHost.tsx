'use client';

import { useCallback, useEffect, useState } from 'react';
import { builderApi } from '../cortex-builder/builderApi';
import { useProductT } from '@/components/appstore/useProductT';
import { Check, Crown, RefreshCw, X } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import {
  BUILDER_PASS_CHANGED_EVENT,
  BUILDER_PASS_CHECKOUT_EVENT,
  BUILDER_PASS_OFFER_EVENT,
  BUILDER_PASS_RESTORE_EVENT,
  type BuilderPassStatus,
} from '../cortex-builder/mini-app/useBuilderPass';
import PassCheckoutDialog from './PassCheckoutDialog';
import { usePassPricing } from './usePassPricing';
import PassCongratsDialog from './PassCongratsDialog';
import { announcePassActivated, PASS_ACTIVATED_EVENT, type ActivatedPass } from './passActivated';

/**
 * The one place a Builder Pass is offered and bought outside the access gate:
 * the project bar's Activate Pass and a blocked "open Cortex Builder" both land
 * here. Buying runs in the shared checkout dialog.
 */
export default function BuilderPassHost() {
  const t = useProductT();
  const pricing = usePassPricing();
  const [view, setView] = useState<'offer' | 'checkout' | 'restore' | null>(null);
  const [congrats, setCongrats] = useState<ActivatedPass | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const checkout = () => setView('checkout');
    const offer = () => { setError(null); setView('offer'); };
    const activated = (event: Event) => setCongrats((event as CustomEvent<ActivatedPass>).detail);
    window.addEventListener(PASS_ACTIVATED_EVENT, activated);
    const restore = () => setView('restore');
    window.addEventListener(BUILDER_PASS_RESTORE_EVENT, restore);
    window.addEventListener(BUILDER_PASS_CHECKOUT_EVENT, checkout);
    window.addEventListener(BUILDER_PASS_OFFER_EVENT, offer);
    return () => {
      window.removeEventListener(PASS_ACTIVATED_EVENT, activated);
      window.removeEventListener(BUILDER_PASS_RESTORE_EVENT, restore);
      window.removeEventListener(BUILDER_PASS_CHECKOUT_EVENT, checkout);
      window.removeEventListener(BUILDER_PASS_OFFER_EVENT, offer);
    };
  }, []);

  const close = useCallback(() => setView(null), []);
  const closeCongrats = useCallback(() => setCongrats(null), []);

  // The user says they paid: ask the service, and celebrate only a real answer.
  const checkPayment = async () => {
    setChecking(true);
    setError(null);
    try {
      const pass = await builderApi<BuilderPassStatus>('pass?refresh=1');
      window.dispatchEvent(new CustomEvent(BUILDER_PASS_CHANGED_EVENT, { detail: pass }));
      if (pass.active) {
        setView(null);
        announcePassActivated('builder');
      } else {
        setError(pass.error || t('paymentNotFound'));
      }
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : t('accessGateUnreachable'));
    } finally {
      setChecking(false);
    }
  };

  if (view === 'checkout' || view === 'restore') {
    return (
      <>
        <PassCheckoutDialog purchase={view === 'restore' ? 'restore' : 'builder'} requires="builder" onClose={close} onCompleted={close} />
        {congrats && <PassCongratsDialog pass={congrats} onClose={closeCongrats} />}
      </>
    );
  }
  if (view !== 'offer') {
    return congrats ? <PassCongratsDialog pass={congrats} onClose={closeCongrats} /> : null;
  }

  return (
    <AppOverlay className="appstore-paywall-overlay cortex-access-gate" onClick={close} role="presentation">
      <section
        className="appstore-paywall"
        role="dialog"
        aria-modal="true"
        aria-labelledby="builder-pass-offer-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="appstore-drawer-close" onClick={close} aria-label={t('closePaymentPopup')}>
          <X size={16} />
        </button>
        <span className="appstore-paywall-mark" aria-hidden="true"><Crown size={24} /></span>
        <h2 id="builder-pass-offer-title">{t('builderOfferTitle')}</h2>
        <p>{t('builderOfferBody')}</p>
        <div className="appstore-paywall-points">
          <span><Check size={14} /> {t('gateBuilderIncludesCortex')}</span>
          <span><Check size={14} /> {t('gateBuilderPublish')}</span>
        </div>
        {error && <div className="appstore-paywall-error" role="alert">{error}</div>}
        <div className="appstore-paywall-actions">
          <button type="button" className="appstore-btn install" onClick={() => setView('checkout')}>
            {t('gateGetBuilder')} {pricing.builder}
          </button>
        </div>
        <div className="cortex-gate-links">
          <button type="button" onClick={() => void checkPayment()} disabled={checking}>
            <RefreshCw size={12} className={checking ? 'spin' : ''} /> {t('checkPayment')}
          </button>
          <button type="button" onClick={() => { setError(null); setView('restore'); }}>{t('restorePurchase')}</button>
        </div>
      </section>
    </AppOverlay>
  );
}

'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { AppOverlay } from '../NativeViewOcclusion';
import { builderApi } from '../cortex-builder/builderApi';
import { BUILDER_PASS_CHANGED_EVENT, type BuilderPassStatus } from '../cortex-builder/mini-app/useBuilderPass';
import type { BrowserSnapshot } from '../InternalBrowser';
import { announcePassActivated, type ActivatedPass } from './passActivated';
import LicenseKeyForm from './LicenseKeyForm';
import { redeemPassLicense } from './redeemPassLicense';
import type { BillingInterval } from './usePassPricing';
import { createAppStoreCheckoutUrl, hasActiveAppStoreSubscription } from './subscriptionUi';
import type { AppStoreSubscription } from '../session-workspace/types';
import { useWhopPurchaseRestore } from './useWhopPurchaseRestore';
import { whopReceiptIdFromCheckoutSuccessUrl } from './whopCheckoutReceipt';

// The checkout runs inside this dialog, not in the app's browser pane: if the
// dialog stepped aside to show the pane, the app behind it would be usable for free.
const InternalBrowser = dynamic(() => import('../InternalBrowser'), { ssr: false });

// Its own browser workspace. Sharing the workbench's would make both browsers
// drive one native view, which then jumps between their bounds.
const CHECKOUT_BROWSER_OWNER = 'cortex-pass-checkout';

export type PassPurchase = 'cortex' | 'builder' | 'restore';

/**
 * A Whop checkout for a Cortex Pass / Builder Pass, run in an embedded browser.
 * It ends on the receipt page, which is redeemed into a saved license key, then
 * `onCompleted` fires. Used by the access gate and by every Builder Pass entry.
 */
export default function PassCheckoutDialog({
  purchase,
  interval = 'month',
  requires = purchase === 'builder' ? 'builder' : 'access',
  onClose,
  onCompleted,
}: {
  purchase: PassPurchase;
  /** Billing period of a Builder Pass purchase. */
  interval?: BillingInterval;
  /**
   * What counts as success. `builder`: only a Builder Pass (the App Store and Builder
   * need it, so a Cortex Pass found on the way must not read as done). `access`: Cortex access.
   */
  requires?: 'builder' | 'access';
  onClose: () => void;
  onCompleted: () => void;
}) {
  const t = useTranslations('appstore');
  const [error, setError] = useState<string | null>(null);
  // The browser's own home page shows until the checkout page has loaded; a cover hides that.
  const [pageReady, setPageReady] = useState(false);
  const pending = useRef<'cortex' | 'builder' | null>(null);
  const redeeming = useRef(false);
  const [checking, setChecking] = useState(false);
  // Which pass a recovered license turned out to be.
  const restoredPass = useRef<ActivatedPass>('cortex');
  const alive = useRef(true);
  const callbacks = useRef({ onClose, onCompleted });
  callbacks.current = { onClose, onCompleted };

  const stopBrowser = useCallback(() => {
    void apiClient.post('/api/internal-browser', {
      action: 'stop', workspaceOwner: CHECKOUT_BROWSER_OWNER,
    }).catch(() => null);
  }, []);

  const finish = useCallback((pass: ActivatedPass) => {
    pending.current = null;
    stopBrowser();
    announcePassActivated(pass);
    callbacks.current.onCompleted();
  }, [stopBrowser]);

  const restore = useWhopPurchaseRestore({
    browserVisible: true,
    workspaceOwner: CHECKOUT_BROWSER_OWNER,
    pass: requires,
    onOpened: () => undefined,
    onRejected: () => { if (alive.current) setError(t('restoreNoActivePass')); },
    // Whop recovery finds one license; it is a Cortex Pass or a Builder Pass.
    redeemLicense: async (licenseId) => {
      // Throws for a key that is not an active pass, so the capture moves on to the next one.
      restoredPass.current = await redeemPassLicense(licenseId, requires === 'builder' ? 'builder' : 'any');
    },
    onRestored: () => finish(restoredPass.current),
  });

  useEffect(() => {
    alive.current = true;
    // Never leave the cover up for good if the first snapshot is missed.
    const reveal = window.setTimeout(() => setPageReady(true), 12_000);
    void (async () => {
      try {
        if (purchase === 'restore') {
          await restore.begin();
          return;
        }
        const url = purchase === 'builder'
          ? (await builderApi<{ purchaseUrl: string }>('pass', {
            method: 'POST',
            body: JSON.stringify({ action: 'checkout', interval }),
          })).purchaseUrl
          : await createAppStoreCheckoutUrl();
        pending.current = purchase;
        await apiClient.post('/api/internal-browser', {
          action: 'navigate', url, workspaceOwner: CHECKOUT_BROWSER_OWNER,
        });
      } catch (startError) {
        if (alive.current) setError(startError instanceof Error ? startError.message : t('couldNotStartCheckout'));
      }
    })();
    return () => { alive.current = false; window.clearTimeout(reveal); };
    // Starts once per dialog; `restore` is stable for the dialog's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchase]);

  const close = useCallback(() => {
    restore.cancel();
    pending.current = null;
    stopBrowser();
    callbacks.current.onClose();
  }, [restore, stopBrowser]);

  // The checkout ends on a receipt page; redeeming it saves the license key.
  const onSnapshot = useCallback((snapshot: BrowserSnapshot) => {
    if (snapshot.running && snapshot.url && snapshot.url !== 'about:blank') setPageReady(true);
    if (restore.consumeSnapshot(snapshot)) return;
    const kind = pending.current;
    const receiptId = whopReceiptIdFromCheckoutSuccessUrl(snapshot.url);
    if (!kind || !receiptId || redeeming.current) return;
    redeeming.current = true;
    void (async () => {
      try {
        if (kind === 'builder') {
          const pass = await builderApi<BuilderPassStatus>('pass', {
            method: 'POST',
            body: JSON.stringify({ action: 'receipt', receiptId }),
          });
          window.dispatchEvent(new CustomEvent(BUILDER_PASS_CHANGED_EVENT, { detail: pass }));
        } else {
          await apiClient.post('/api/appstore/subscription', { action: 'receipt', receiptId });
        }
        finish(kind);
      } catch (redeemError) {
        if (alive.current) setError(redeemError instanceof Error ? redeemError.message : t('couldNotStartCheckout'));
      } finally {
        redeeming.current = false;
      }
    })();
  }, [restore, finish, t]);

  // For a payment that went through but whose receipt page was never reached.
  const checkPayment = async () => {
    setChecking(true);
    setError(null);
    try {
      const [builder, cortex] = await Promise.all([
        builderApi<BuilderPassStatus>('pass?refresh=1').catch(() => null),
        requires === 'access'
          ? apiClient.get<AppStoreSubscription>('/api/appstore/subscription?scope=access&refresh=1').catch(() => null)
          : Promise.resolve(null),
      ]);
      if (builder) window.dispatchEvent(new CustomEvent(BUILDER_PASS_CHANGED_EVENT, { detail: builder }));
      // Celebrate the pass that was being bought: an access purchase must not read as a Builder Pass.
      if (requires === 'access' && cortex && hasActiveAppStoreSubscription(cortex)) {
        finish(cortex.status === 'builder_pass' ? 'builder' : 'cortex');
      } else if (builder?.active) finish('builder');
      else setError(t('paymentNotFound'));
    } finally {
      setChecking(false);
    }
  };

  return (
    <AppOverlay className="appstore-paywall-overlay cortex-access-gate" role="presentation">
      <section className="cortex-gate-browser" role="alertdialog" aria-modal="true" aria-label={t('accessGateCheckout')}>
        <header>
          <button type="button" className="appstore-btn ghost" onClick={close}>
            <ArrowLeft size={14} /> {t('accessGateBack')}
          </button>
          <strong>{t('accessGateCheckout')}</strong>
          <button type="button" className="appstore-btn ghost cortex-gate-check" onClick={() => void checkPayment()} disabled={checking}>
            <RefreshCw size={13} className={checking ? 'spin' : ''} /> {t('checkPayment')}
          </button>
        </header>
        {purchase === 'restore' && (
          <div className="cortex-gate-license-strip">
            <span>{t('restoreManualHint')}</span>
            <LicenseKeyForm compact showHint={false} target={requires === 'builder' ? 'builder' : 'any'} onActivated={finish} />
          </div>
        )}
        {error && <div className="appstore-paywall-error" role="alert">{error}</div>}
        <div className="cortex-gate-browser-body">
          {!pageReady && !error ? (
            <div className="cortex-gate-loading" role="status">
              <Loader2 size={22} className="spin" aria-hidden />
              <span>{t('accessGateLoading')}</span>
            </div>
          ) : null}
          {/* This browser is the one thing the dialog's own occlusion must not hide. */}
          <InternalBrowser
            workspaceOwner={CHECKOUT_BROWSER_OWNER}
            obscureNativeView={false}
            onSnapshotChange={onSnapshot}
          />
        </div>
      </section>
    </AppOverlay>
  );
}

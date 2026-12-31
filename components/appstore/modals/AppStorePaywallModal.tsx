'use client';

import { useState } from 'react';
import { useProductT } from '@/components/appstore/useProductT';
import { RefreshCw } from 'lucide-react';
import { BUILDER_PASS_CHECKOUT_EVENT, BUILDER_PASS_RESTORE_EVENT } from '../../cortex-builder/mini-app/useBuilderPass';
import { hasActiveAppStoreSubscription } from '../subscriptionUi';
import BuilderUpgradeDialog from '../BuilderUpgradeDialog';
import type { BillingInterval } from '../usePassPricing';
import type { AppStoreSubscription } from '../../session-workspace/types';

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(subscription?.error || null);

  // The App Store is unlocked by the Builder Pass, bought in the shared checkout dialog.
  const startCheckout = (interval: BillingInterval) => {
    window.dispatchEvent(new CustomEvent(BUILDER_PASS_CHECKOUT_EVENT, { detail: { interval } }));
    onClose();
  };

  const refresh = async () => {
    setBusy(true);
    setError(null);
    const next = await onRefresh();
    setBusy(false);
    if (hasActiveAppStoreSubscription(next)) onClose();
    else if (next.error) setError(next.error);
    else setError(t('paymentNotFound'));
  };

  const restore = () => {
    window.dispatchEvent(new Event(BUILDER_PASS_RESTORE_EVENT));
    onClose();
  };

  return (
    <BuilderUpgradeDialog error={error} busy={busy || restoreBusy} onClose={onClose} onCheckout={startCheckout}>
      <button type="button" onClick={() => void refresh()} disabled={busy || restoreBusy}>
        <RefreshCw size={12} className={busy ? 'spin' : ''} /> {t('checkPayment')}
      </button>
      <button type="button" onClick={restore} disabled={busy || restoreBusy}>{t('restorePurchase')}</button>
    </BuilderUpgradeDialog>
  );
}

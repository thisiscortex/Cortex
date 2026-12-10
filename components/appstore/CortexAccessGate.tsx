'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useProductT } from './useProductT';
import { Check, Crown, LockKeyhole, ShieldCheck } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { AppOverlay } from '../NativeViewOcclusion';
import { BUILDER_PASS_CHANGED_EVENT } from '../cortex-builder/mini-app/useBuilderPass';
import type { AppStoreSubscription } from '../session-workspace/types';
import GateLicenseEntry from './GateLicenseEntry';
import GateRestoreLink from './GateRestoreLink';
import { announcePassActivated } from './passActivated';
import PassCheckoutDialog, { type PassPurchase } from './PassCheckoutDialog';
import { usePassPricing } from './usePassPricing';
import { hasActiveAppStoreSubscription } from './subscriptionUi';

const STATUS_URL = '/api/appstore/subscription?scope=access';
const RECHECK_INTERVAL_MS = 5 * 60_000;

type GatePlan = 'cortex' | 'builder';

/**
 * Blocks the whole app until the user holds Cortex access: a Cortex Pass, or a
 * Builder Pass (which includes it). The server folds both into this status.
 *
 * Fails open: only a verdict the hosted service actually gave ("authoritative")
 * and that says "not subscribed" locks the app. An unreachable service, an
 * unconfigured checkout, or a transport error must never lock a paying user out.
 */
export function shouldBlockCortexAccess(status: AppStoreSubscription | null): boolean {
  if (!status) return false;
  if (!status.authoritative) return false;
  if (status.checkoutConfigured === false) return false;
  return !hasActiveAppStoreSubscription(status);
}

export default function CortexAccessGate() {
  const t = useProductT();
  const pricing = usePassPricing();
  const [status, setStatus] = useState<AppStoreSubscription | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [purchase, setPurchase] = useState<PassPurchase | null>(null);
  // Which pass a restore must recover; each plan restores its own.
  const [restoring, setRestoring] = useState<GatePlan>('cortex');
  const mounted = useRef(true);

  const load = useCallback(async (force: boolean): Promise<AppStoreSubscription | null> => {
    try {
      const res = await apiClient.fetch(force ? `${STATUS_URL}&refresh=1` : STATUS_URL);
      if (!res.ok) return null;
      const next = (await res.json()) as AppStoreSubscription;
      if (mounted.current) setStatus(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load(false);
    const timer = window.setInterval(() => void load(true), RECHECK_INTERVAL_MS);
    const onFocus = () => void load(true);
    // A Builder Pass bought or removed anywhere else changes access too.
    const onPassChanged = () => void load(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener(BUILDER_PASS_CHANGED_EVENT, onPassChanged);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(BUILDER_PASS_CHANGED_EVENT, onPassChanged);
    };
  }, [load]);

  if (!shouldBlockCortexAccess(status)) return null;

  const restore = (plan: GatePlan) => {
    setRestoring(plan);
    setPurchase('restore');
  };

  if (purchase) {
    return (
      <PassCheckoutDialog
        purchase={purchase}
        requires={purchase === 'restore' && restoring === 'builder' ? 'builder' : undefined}
        onClose={() => setPurchase(null)}
        onCompleted={() => {
          setPurchase(null);
          void load(true);
        }}
      />
    );
  }

  return (
    <AppOverlay className="appstore-paywall-overlay cortex-access-gate" role="presentation">
      <section className="appstore-paywall cortex-gate-card" role="alertdialog" aria-modal="true" aria-labelledby="cortex-access-title">
        <header className="cortex-gate-head">
          <span className="appstore-paywall-mark" aria-hidden="true"><LockKeyhole size={24} /></span>
          <h2 id="cortex-access-title">{t('gateHeadline')}</h2>
          <p>{t('gateSubhead')}</p>
        </header>

        <div className="cortex-gate-plans">
          <article className="cortex-gate-plan primary">
            <span className="cortex-gate-eyebrow">{t('gateForEveryone')}</span>
            <h3>{t('gateCortexTitle')}</h3>
            <p className="cortex-gate-tagline">{t('gateCortexTagline')}</p>
            <div className="cortex-gate-price"><b>{pricing.access}</b><span>{t('gatePerMonth')}</span></div>
            <ul>
              <li><Check size={14} /> {t('gateCortexFeatureAccess')}</li>
              <li><Check size={14} /> {t('gateCortexFeatureMiniApps')}</li>
              <li><Check size={14} /> {t('gateCortexFeatureStore')}</li>
            </ul>
            <button type="button" className="cortex-gate-cta solid" onClick={() => setPurchase('cortex')}>
              {pricing.accessTrialDays > 0 ? t('gateGetCortexTrial', { days: pricing.accessTrialDays }) : t('gateGetCortex')}
            </button>
            <small className="cortex-gate-note">{t('gateThenPrice', { price: pricing.access })}</small>
            <GateRestoreLink onRestore={() => restore('cortex')} />
          </article>

          <article className="cortex-gate-plan">
            <span className="cortex-gate-badge"><Crown size={11} /> {t('gateBestValue')}</span>
            <span className="cortex-gate-eyebrow">{t('gateForCreators')}</span>
            <h3>{t('gateBuilderTitle')}</h3>
            <p className="cortex-gate-tagline">{t('gateBuilderTagline')}</p>
            <div className="cortex-gate-price">
              <b>{pricing.builder}</b>
              <span>{t('gatePerMonth')}</span>
            </div>
            <ul>
              <li><Check size={14} /> {t('gateBuilderFeatureEverything')}</li>
              <li><Check size={14} /> {t('gateBuilderFeaturePublish')}</li>
              <li><Check size={14} /> {t('gateBuilderFeatureDistribute')}</li>
            </ul>
            <button type="button" className="cortex-gate-cta outline" onClick={() => setPurchase('builder')}>
              {t('gateBecomeBuilder')}
            </button>
            <small className="cortex-gate-note">{t('gateBuilderIncluded')}</small>
            <GateRestoreLink onRestore={() => restore('builder')} />
          </article>
        </div>

        {error && <div className="appstore-paywall-error" role="alert">{error}</div>}

        <footer className="cortex-gate-footer">
          <GateLicenseEntry onActivated={(pass) => { announcePassActivated(pass); void load(true); }} />
          <p className="cortex-gate-secure"><ShieldCheck size={15} aria-hidden="true" /> {t('gateSecureCancel')}</p>
        </footer>
      </section>
    </AppOverlay>
  );
}

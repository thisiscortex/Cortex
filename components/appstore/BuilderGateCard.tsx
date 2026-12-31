'use client';

import { Check, Crown } from 'lucide-react';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import CertificationBonus from './CertificationBonus';
import GateRestoreLink from './GateRestoreLink';
import { useBillingInterval } from './useBillingInterval';
import type { BillingInterval, PassPricingView } from './usePassPricing';
import { useProductT } from './useProductT';
import styles from './builderOffer.module.css';

/** The Builder Pass plan on the access gate, with its monthly / yearly switch. */
export default function BuilderGateCard({
  pricing,
  onCheckout,
  onRestore,
}: {
  pricing: PassPricingView;
  onCheckout: (interval: BillingInterval) => void;
  onRestore: () => void;
}) {
  const t = useProductT();
  const [billing, setBilling] = useBillingInterval(pricing);
  const yearly = pricing.builderYearly;
  const isYear = billing === 'year';
  const bonus = Boolean(yearly) && ACTIVE_PRODUCT_ID === 'cortex';
  const price = isYear && yearly ? yearly.price : pricing.builder;

  return (
    <article className="cortex-gate-plan primary">
      <span className="cortex-gate-badge">
        {yearly && yearly.monthsFree > 0
          ? t('billingMonthsFree', { months: yearly.monthsFree })
          : <><Crown size={11} /> {t('gateBestValue')}</>}
      </span>
      <span className="cortex-gate-eyebrow">{t('gateForCreators')}</span>
      <h3>{t('gateBuilderTitle')}</h3>
      <p className="cortex-gate-tagline">{t('gateBuilderTagline')}</p>
      {yearly && (
        <div className={styles.switch} role="group" aria-label={t('billingPeriod')}>
          <button type="button" aria-pressed={!isYear} onClick={() => setBilling('month')}>
            <b>{t('billingMonthly')}</b>
            <span>{pricing.builder}{t('gatePerMonth')}</span>
          </button>
          <button type="button" aria-pressed={isYear} onClick={() => setBilling('year')}>
            <b>{t('billingYearly')}</b>
            <span>{t(bonus ? 'billingSaveBonus' : 'billingSave', { amount: yearly.saved })}</span>
          </button>
        </div>
      )}
      <div className={`cortex-gate-price ${styles.price}`}>
        <b>{price}</b><span>{t(isYear ? 'gatePerYear' : 'gatePerMonth')}</span>
        <small>{t(isYear ? 'billedAnnually' : 'billedMonthly')}</small>
      </div>
      <ul>
        <li><Check size={14} /> {t('gateBuilderFeatureEverything')}</li>
        <li><Check size={14} /> {t('gateBuilderFeatureBuild')}</li>
        <li><Check size={14} /> {t('gateBuilderFeatureSell')}</li>
      </ul>
      {bonus && <CertificationBonus />}
      <button type="button" className="cortex-gate-cta solid" onClick={() => onCheckout(billing)}>
        {t(isYear ? 'gateGetBuilderYearly' : 'gateGetBuilderMonthly', { price })}
      </button>
      <small className="cortex-gate-note">{t('gateBuilderIncluded')}</small>
      <GateRestoreLink onRestore={onRestore} />
    </article>
  );
}

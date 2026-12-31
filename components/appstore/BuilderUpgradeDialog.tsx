'use client';

import type { ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import { AppOverlay } from '../NativeViewOcclusion';
import CertificationBonus from './CertificationBonus';
import { useBillingInterval } from './useBillingInterval';
import { usePassPricing, type BillingInterval } from './usePassPricing';
import { useProductT } from './useProductT';
import styles from './builderOffer.module.css';

/**
 * "Upgrade to Builder Pass": the offer shown by the App Store and Cortex Builder.
 * `children` are the caller's recovery links (check payment, restore purchase).
 */
export default function BuilderUpgradeDialog({
  error,
  busy = false,
  onClose,
  onCheckout,
  children,
}: {
  error?: string | null;
  busy?: boolean;
  onClose: () => void;
  onCheckout: (interval: BillingInterval) => void;
  children?: ReactNode;
}) {
  const t = useProductT();
  const pricing = usePassPricing();
  const [billing, setBilling] = useBillingInterval(pricing);
  const yearly = pricing.builderYearly;
  const bonus = Boolean(yearly) && ACTIVE_PRODUCT_ID === 'cortex';
  const price = billing === 'year' && yearly ? yearly.price : pricing.builder;

  const option = (value: BillingInterval, amount: string) => (
    <label className={styles.option} data-selected={billing === value}>
      <span className={styles.optionHead}>
        <input type="radio" name="builder-billing" checked={billing === value} onChange={() => setBilling(value)} />
        {t(value === 'year' ? 'billingYearly' : 'billingMonthly')}
        {value === 'year' && yearly && yearly.monthsFree > 0 && (
          <em>{t('billingMonthsFree', { months: yearly.monthsFree })}</em>
        )}
      </span>
      <span className={styles.amount}><b>{amount}</b>{t(value === 'year' ? 'gatePerYear' : 'gatePerMonth')}</span>
      <small>{t(value === 'year' ? 'billedAnnually' : 'billedMonthly')}</small>
      {value === 'year' && yearly && (
        <strong>{t(bonus ? 'billingSaveBonus' : 'billingSave', { amount: yearly.saved })}</strong>
      )}
    </label>
  );

  return (
    <AppOverlay className="appstore-paywall-overlay cortex-access-gate" onClick={onClose} role="presentation">
      <section
        className={`appstore-paywall ${styles.dialog}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="builder-upgrade-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="appstore-drawer-close" onClick={onClose} aria-label={t('closePaymentPopup')}>
          <X size={16} />
        </button>
        <span className="cortex-gate-eyebrow">{t('gateForCreators')}</span>
        <h2 id="builder-upgrade-title">{t('upgradeHeadline')}</h2>
        <p className={styles.subhead}>{t('upgradeSubhead')}</p>
        <div className={styles.options} data-single={!yearly}>
          {option('month', pricing.builder)}
          {yearly && option('year', yearly.price)}
        </div>
        <ul className={styles.features}>
          <li><Check size={15} aria-hidden="true" /> {t('gateBuilderFeatureEverything')}</li>
          <li><Check size={15} aria-hidden="true" /> {t('upgradeFeatureBuild')}</li>
          <li><Check size={15} aria-hidden="true" /> {t('upgradeFeatureSell')}</li>
        </ul>
        {bonus && <CertificationBonus />}
        {error && <div className="appstore-paywall-error" role="alert">{error}</div>}
        <button type="button" className="cortex-gate-cta solid" onClick={() => onCheckout(billing)} disabled={busy}>
          {t(billing === 'year' ? 'upgradeCtaYearly' : 'upgradeCtaMonthly', { price })}
        </button>
        <small className="cortex-gate-note">{t('upgradePaidApps')}</small>
        <button type="button" className="cortex-gate-cta outline" onClick={onClose}>{t('stayOnPass')}</button>
        <small className="cortex-gate-note">{t('taxesAtCheckout')}</small>
        {children && <div className={styles.links}>{children}</div>}
      </section>
    </AppOverlay>
  );
}

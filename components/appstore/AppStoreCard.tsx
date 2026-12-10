'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { LucideIcon } from 'lucide-react';
import type { StoreProduct } from '@/lib/appstore';
import { productPreviews } from '@/lib/appstore';
import AppStorePreview from './AppStorePreview';
import AppStoreAccessAction from './AppStoreAccessAction';
import AppStorePassBadge from './AppStorePassBadge';
import AppStoreProductIcon from './AppStoreProductIcon';
import type { PassTier } from '@/lib/appstore-pass-tier';
import { productShortDescription, type PrimaryAction } from './appStoreView';
import styles from './appstore.module.css';

/**
 * One store card: screenshot (opens the details popup), icon, name, short
 * description, the primary action and the product's management controls
 * (status, version, update check, configure, uninstall, progress). Longer
 * details live in the popup. Presentational: props in, callbacks out.
 */
export default function AppStoreCard({
  product,
  tone,
  logo,
  Glyph,
  primary,
  controls,
  tier,
  covered,
  onOpenDetails,
}: {
  product: StoreProduct;
  tone: string;
  logo: string | undefined;
  Glyph: LucideIcon;
  primary: PrimaryAction;
  controls: ReactNode;
  /** The pass the app comes with; `null` for listings outside the pass catalog. */
  tier: PassTier | null;
  /** Whether the user's pass already covers `tier`; `null` while unverified. */
  covered: boolean | null;
  onOpenDetails: () => void;
}) {
  const t = useTranslations('appstore.store');
  return (
    <article className={styles.card} style={{ '--tone': tone } as CSSProperties}>
      <button
        type="button"
        className={styles.previewButton}
        onClick={onOpenDetails}
        aria-label={t('viewDetails', { name: product.name })}
      >
        <AppStorePreview name={product.name} previewUrl={productPreviews(product)[0] ?? null} logo={logo} Glyph={Glyph} />
      </button>
      <div className={styles.cardFooter}>
        <AppStoreProductIcon name={t('iconLabel', { name: product.name })} logo={logo} Glyph={Glyph} />
        <div className={styles.appCopy}>
          <h2>{product.name}</h2>
          {tier && (
            <span className={styles.publisher}>
              {tier === 'creator' ? t('publishedByCreator') : t('publishedByCortex')}
            </span>
          )}
          <p>{productShortDescription(product)}</p>
        </div>
        {(!tier || primary.tone !== 'get') && <button
          type="button"
          className={`${styles.action}${primary.tone === 'quiet' || primary.tone === 'manage' ? ` ${styles.actionQuiet}` : ''}`}
          disabled={primary.disabled}
          title={primary.title}
          aria-label={`${primary.label} ${product.name}`}
          onClick={primary.onClick}
        >
          {primary.label}
        </button>}
      </div>
      {tier && (
        <div className={styles.cardPass}>
          <AppStorePassBadge tier={tier} />
          <AppStoreAccessAction name={product.name} tier={tier} covered={covered} primary={primary} />
        </div>
      )}
      <div className={styles.cardControls}>{controls}</div>
    </article>
  );
}

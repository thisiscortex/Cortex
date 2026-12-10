'use client';

import { Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PassTier } from '@/lib/appstore-pass-tier';
import type { PrimaryAction } from './appStoreView';
import styles from './appstore.module.css';

/**
 * The card's full-width action and the line under it. For a not-yet-installed
 * app the label follows the user's pass: Install when covered, an upgrade when
 * not, View price for a creator app. Other states (Open, Update, …) keep the
 * label the panel computed. `covered` is `null` while passes are unverified.
 */
export default function AppStoreAccessAction({
  name,
  tier,
  covered,
  primary,
}: {
  name: string;
  tier: PassTier;
  covered: boolean | null;
  primary: PrimaryAction;
}) {
  const t = useTranslations('appstore.store');
  const isGet = primary.tone === 'get';
  // Once the app is installed (Open, Update, …) the action moves back to the
  // card header and this block states the licence instead.
  if (!isGet) {
    if (covered !== true || tier === 'creator') return null;
    return (
      <div className={styles.licence}>
        <strong>{t('licenceTitle')}</strong>
        <span>{t('licenceBody')}</span>
      </div>
    );
  }
  const locked = tier !== 'creator' && covered === false;
  const label = tier === 'creator' ? t('actionViewPrice')
    : locked ? (tier === 'cortex' ? t('actionGetCortex') : t('actionUpgradeBuilder'))
    : t('actionInstall');
  const variant = tier === 'creator' ? styles.accessCreator
    : locked ? (tier === 'cortex' ? styles.accessLockedCortex : styles.accessLockedBuilder)
    : styles.accessPrimary;
  const caption = tier === 'creator' ? t('captionCreator')
    : covered !== true ? null
    : tier === 'cortex' ? t('captionCortex') : t('captionBuilder');
  return (
    <>
      <button
        type="button"
        className={`${styles.accessButton} ${variant}`}
        disabled={primary.disabled}
        title={primary.title}
        aria-label={`${label} ${name}`}
        onClick={primary.onClick}
      >
        {locked && <Lock size={16} strokeWidth={2} aria-hidden="true" />}
        {label}
      </button>
      {caption && <span className={styles.accessCaption}>{caption}</span>}
    </>
  );
}

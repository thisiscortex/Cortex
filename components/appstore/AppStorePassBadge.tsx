'use client';

import { Box, Check, Tag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PassTier } from '@/lib/appstore-pass-tier';
import styles from './appstore.module.css';

/** The pill under a card's name: which pass the app comes with. */
export default function AppStorePassBadge({ tier }: { tier: PassTier }) {
  const t = useTranslations('appstore.store');
  const Icon = tier === 'cortex' ? Check : tier === 'builder' ? Box : Tag;
  const label = tier === 'cortex' ? t('badgeCortex') : tier === 'builder' ? t('badgeBuilder') : t('badgeCreator');
  return (
    <span className={`${styles.passBadge} ${styles[`passBadge_${tier}`]}`}>
      <Icon size={15} strokeWidth={2} aria-hidden="true" />
      {label}
    </span>
  );
}

'use client';

import { Award, Gift } from 'lucide-react';
import { useProductT } from './useProductT';
import styles from './builderOffer.module.css';

/** The certification exam that comes with a yearly Builder Pass. */
export default function CertificationBonus() {
  const t = useProductT();
  return (
    <div className={styles.bonus}>
      <Award size={30} aria-hidden="true" />
      <div>
        <strong>{t('certTitle')}</strong>
        <span>{t('certValue')}</span>
        <em>{t('certYearlyOnly')}</em>
      </div>
      <span className={styles.bonusBadge}><Gift size={13} aria-hidden="true" /> {t('certBadge')}</span>
    </div>
  );
}

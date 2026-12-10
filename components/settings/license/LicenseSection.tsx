'use client';

import { useTranslations } from 'next-intl';
import LicenseKeyForm from '@/components/appstore/LicenseKeyForm';
import { ACCESS_PASS_NAME } from '@/components/appstore/useProductT';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import PassCard from './PassCard';
import styles from './license.module.css';

const BUILDER_PASS_NAME = ACTIVE_PRODUCT_ID === 'w3i' ? 'W3I Builder Pass' : 'Builder Pass';

export default function LicenseSection() {
  const t = useTranslations('settings');
  return (
    <section className={styles.section}>
      <p className={styles.intro}>{t('licenseIntro')}</p>

      <div className={styles.group}>
        <h4 className={styles.groupTitle}>{t('licenseYourPasses')}</h4>
        <PassCard kind="cortex" name={ACCESS_PASS_NAME} />
        <PassCard kind="builder" name={BUILDER_PASS_NAME} />
      </div>

      <div className={styles.group}>
        <h4 className={styles.groupTitle}>{t('licenseAddTitle')}</h4>
        <div className={styles.addBox}>
          <LicenseKeyForm />
        </div>
      </div>

      <p className={styles.note}>{t('licenseNote')}</p>
    </section>
  );
}

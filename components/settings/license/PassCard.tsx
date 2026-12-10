'use client';

import { useState } from 'react';
import { Crown, KeyRound, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useLicenseState, type LicenseKind } from './useLicenseState';
import styles from './license.module.css';

export default function PassCard({ kind, name }: { kind: LicenseKind; name: string }) {
  const t = useTranslations('settings');
  const { view, busy, error, remove } = useLicenseState(kind);
  const [confirming, setConfirming] = useState(false);

  const state = !view ? 'loading' : !view.hasKey ? 'none' : !view.authoritative ? 'unverified' : view.active ? 'active' : 'inactive';
  const Icon = kind === 'builder' ? Crown : KeyRound;

  return (
    <section className={`${styles.card} ${styles[`tone_${state}`]}`} aria-label={name}>
      <div className={styles.cardMain}>
        <span className={styles.icon} aria-hidden="true"><Icon size={16} /></span>
        <div className={styles.body}>
          <div className={styles.titleRow}>
            <h4 className={styles.name}>{name}</h4>
            <span className={styles.pill}>
              {state === 'loading' ? <Loader2 size={11} className="spin" aria-hidden="true" /> : <i className={styles.dot} aria-hidden="true" />}
              {t(`licenseState_${state}` as never)}
            </span>
          </div>
          <p className={styles.desc}>{t(`licenseDesc_${kind}` as never)}</p>
          {view?.hasKey && <code className={styles.key}>{view.maskedKey}</code>}
        </div>
        {view?.hasKey && !confirming && (
          <button type="button" className={styles.ghost} disabled={busy} onClick={() => setConfirming(true)}>
            {t('licenseRemove')}
          </button>
        )}
      </div>

      {confirming && (
        <div className={styles.confirm} role="group" aria-label={t('licenseRemoveConfirm')}>
          <span>{t('licenseRemoveConfirm')}</span>
          <span className={styles.confirmActions}>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)}>{t('licenseCancel')}</button>
            <button type="button" className={styles.danger} disabled={busy} onClick={async () => { if (await remove()) setConfirming(false); }}>
              {busy ? <Loader2 size={13} className="spin" aria-hidden="true" /> : t('licenseRemoveYes')}
            </button>
          </span>
        </div>
      )}

      {(error || view?.error) && <p className={styles.error} role="alert">{error || view?.error}</p>}
    </section>
  );
}

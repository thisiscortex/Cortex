'use client';

import { LoaderCircle, Sparkles } from 'lucide-react';
import type { InstalledAppIcon } from '@/lib/installed-apps/types';
import { useTranslations } from 'next-intl';
import InstalledAppIconPreview from './InstalledAppIconPreview';
import styles from './install-as-app-dialog.module.css';

/** Name and launcher icon: the only choices most installs need. */
export default function InstallAppIdentityFields({ title, icon, busy, generating, onTitle, onIcon, onGenerate }: {
  title: string;
  icon: InstalledAppIcon;
  busy: boolean;
  generating: boolean;
  onTitle: (value: string) => void;
  onIcon: (patch: Partial<InstalledAppIcon>) => void;
  onGenerate: () => void;
}) {
  const t = useTranslations('installApp');
  const lettersIcon = icon.symbol === 'letters' || !icon.symbol;
  return <section className={styles.identity} aria-label={t('identity.section')}>
    <InstalledAppIconPreview icon={icon} className={styles.identityIcon} />
    <div className={styles.identityFields}>
      <label className={styles.field}>
        <span>{t('identity.name')}</span>
        <input value={title} maxLength={80} autoFocus placeholder={t('identity.namePlaceholder')} onChange={(event) => onTitle(event.target.value)} />
      </label>
      <div className={styles.iconControls}>
        <label className={styles.lettersField} title={t(lettersIcon ? 'identity.lettersHint' : 'identity.lettersReplace')}>
          <span className={styles.srOnly}>{t('identity.letters')}</span>
          <input
            value={icon.glyph}
            maxLength={2}
            aria-label={t('identity.letters')}
            onChange={(event) => onIcon({ glyph: event.target.value.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase(), symbol: 'letters' })}
          />
        </label>
        <label className={styles.swatch} title={t('identity.color')}>
          <span className={styles.srOnly}>{t('identity.color')}</span>
          <span className={styles.swatchChip} style={{ background: icon.background }} aria-hidden="true" />
          <input type="color" value={icon.background} aria-label={t('identity.color')} onChange={(event) => onIcon({ background: event.target.value })} />
        </label>
        <button
          type="button"
          className={styles.ghostButton}
          disabled={busy}
          onClick={onGenerate}
          title={t('identity.generateTitle')}
        >
          {generating ? <LoaderCircle className={styles.spinner} size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
          {t(generating ? 'identity.generating' : 'identity.generate')}
        </button>
      </div>
      <small className={styles.hint}>{t('identity.generateHint')}</small>
    </div>
  </section>;
}

'use client';

// Shown in place of git's raw error when a release step finds that the
// selected GitHub repository has no default branch yet (SOURCE_NOT_SYNCED):
// the release is built from GitHub, so the first sync is not optional.

import { ArrowLeft, UploadCloud } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './builder.module.css';
import studio from './studio.module.css';

interface SyncRequiredNoticeProps {
  repository: string;
  /** Omitted on the sync step itself, where the push button is already shown. */
  onGoToSync?: () => void;
}

export function SyncRequiredNotice({ repository, onGoToSync }: SyncRequiredNoticeProps) {
  const t = useTranslations('cortexBuilder');
  return (
    <div className={`${styles.error} ${studio.syncRequired}`} role="alert">
      <UploadCloud size={15} aria-hidden />
      <div className={studio.syncRequiredBody}>
        <strong>{t('syncRequiredTitle')}</strong>
        <span>{t('syncRequiredHint', { repo: repository })}</span>
      </div>
      {onGoToSync ? (
        <button type="button" className={`${styles.button} ${styles.primary}`} onClick={onGoToSync}>
          <ArrowLeft size={14} aria-hidden /> {t('syncRequiredAction')}
        </button>
      ) : null}
    </div>
  );
}

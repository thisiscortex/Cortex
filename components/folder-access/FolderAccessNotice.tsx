'use client';

import { useState } from 'react';
import { FolderCheck, FolderLock, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { folderAccessSettingsPane, type ProtectedFolderArea } from '@/lib/folder-access/area';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { openPrivacySettings, privacySettingsAvailable } from './open-privacy-settings';
import type { FolderAccessViewStatus } from './useFolderAccess';
import styles from './folder-access.module.css';

type Outcome = 'granted' | 'stillBlocked' | 'pending' | null;

function folderName(cwd: string | null | undefined): string | null {
  const name = cwd?.replace(/\/+$/, '').split('/').pop();
  return name || null;
}

function outcomeFor(status: FolderAccessViewStatus | null): Outcome {
  if (status === 'ok') return 'granted';
  if (status === 'pending') return 'pending';
  return status === 'denied' ? 'stillBlocked' : null;
}

/**
 * How to give this app access to a session folder macOS is blocking. Shared by
 * the composer banner and the failed-send card; it fetches nothing itself.
 */
export default function FolderAccessNotice({ cwd, area, variant, checking, onCheckAgain, onDismiss }: {
  cwd: string | null | undefined;
  area: ProtectedFolderArea | null;
  variant: 'banner' | 'card';
  checking: boolean;
  onCheckAgain: () => Promise<FolderAccessViewStatus | null>;
  onDismiss?: () => void;
}) {
  const t = useTranslations('folderAccess');
  const [outcome, setOutcome] = useState<Outcome>(null);
  const app = ACTIVE_PRODUCT_PROFILE.productName;
  const folder = folderName(cwd);
  const pane = area ? folderAccessSettingsPane(area) : 'files-and-folders';
  const body = folder && area
    ? t('body', { app, folder, area: t(`area_${area}`) })
    : t('bodyUnknownFolder', { app });
  const toggleArea = area === 'desktop' || area === 'documents' || area === 'downloads' ? area : null;
  const steps = toggleArea && pane === 'files-and-folders'
    ? t('stepsFilesAndFolders', { app, toggle: t(`toggle_${toggleArea}`) })
    : t('stepsFullDisk', { app });

  const checkAgain = async () => {
    setOutcome(null);
    setOutcome(outcomeFor(await onCheckAgain()));
  };

  const granted = !checking && outcome === 'granted';
  return (
    <div
      className={`${styles.notice} ${variant === 'card' ? styles.card : styles.banner} ${granted ? styles.granted : ''}`}
      role={variant === 'card' ? undefined : 'alert'}
      data-folder-access={variant}
      data-folder-access-state={granted ? 'granted' : 'blocked'}
    >
      {granted
        ? <FolderCheck className={styles.icon} size={15} aria-hidden="true" />
        : <FolderLock className={styles.icon} size={15} aria-hidden="true" />}
      <div className={styles.copy}>
        {granted ? (
          <span className={styles.title} role="status">{t('granted')}</span>
        ) : (
          <>
            <span className={styles.title}>{t('title', { app })}</span>
            <span>{body}</span>
            <span className={styles.steps}>{steps}</span>
            <span className={styles.hint}>{t('otherApp')}</span>
            {checking && <span className={styles.status} role="status">{t('checking')}</span>}
            {!checking && outcome && (
              <span className={styles.status} role="status">
                {outcome === 'stillBlocked' ? t('stillBlocked', { app }) : t(outcome)}
              </span>
            )}
          </>
        )}
      </div>
      <div className={styles.actions}>
        {!granted && privacySettingsAvailable() && (
          <button type="button" className={styles.primary} data-folder-access-open-settings onClick={() => void openPrivacySettings(pane)}>
            {t('openSettings')}
          </button>
        )}
        {!granted && (
          <button type="button" className={styles.secondary} data-folder-access-check disabled={checking} onClick={() => void checkAgain()}>
            {t('checkAgain')}
          </button>
        )}
      </div>
      {onDismiss && (
        <button type="button" className={styles.dismiss} onClick={onDismiss} aria-label={t('dismiss')}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

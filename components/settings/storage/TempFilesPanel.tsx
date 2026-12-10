'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { TEMP_CLEANUP_WINDOWS_DAYS, type TempCleanupWindowDays } from '@/lib/storage/types';
import { formatBytes } from './format';
import type { CleanupState } from './useSessionCleanup';
import styles from './storage.module.css';

/**
 * Inline cleanup for Cortex's leftovers in the system temp folders, shown inside the
 * Other row's Details. Only scratch folders Cortex and its agents created are listed,
 * and nothing is deleted until the preview is confirmed.
 */
export default function TempFilesPanel({
  state,
  onPreview,
  onRun,
  onClose,
}: {
  state: CleanupState;
  onPreview: (days: TempCleanupWindowDays) => void;
  onRun: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('settings');
  const locale = useLocale();
  const [days, setDays] = useState<TempCleanupWindowDays>(7);
  const busy = state.phase === 'previewing' || state.phase === 'running';

  return (
    <div className={styles.cleanup}>
      <p className={styles.cleanupLead}>{t('storageTempLead')}</p>
      <div className={styles.cleanupControls}>
        <label className={styles.cleanupLabel}>
          {t('storageTempWindow')}
          <select
            className={styles.select}
            value={days}
            disabled={busy}
            onChange={(event) => setDays(Number(event.target.value) as TempCleanupWindowDays)}
          >
            {TEMP_CLEANUP_WINDOWS_DAYS.map((value) => (
              <option key={value} value={value}>{t('storageTempDays', { days: value })}</option>
            ))}
          </select>
        </label>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => onPreview(days)}>
          {state.phase === 'previewing' ? t('storageCleanupChecking') : t('storageCleanupReview')}
        </button>
      </div>

      {(state.phase === 'preview' || state.phase === 'running') && (
        <div className={styles.cleanupCard} role="group" aria-label={t('storageTempReviewLabel')}>
          {state.preview.count === 0 ? (
            <p>{t('storageTempNone', { days: state.preview.olderThanDays })}</p>
          ) : (
            <>
              <p className={styles.cleanupSummary}>
                {t('storageTempSummary', { count: state.preview.count, size: formatBytes(state.preview.bytes, locale) })}
              </p>
              <ul className={styles.exampleList}>
                {state.preview.examples.map((example, index) => (
                  <li key={index}>
                    <span className={styles.exampleTitle}>{example.title}</span>
                    <span className={styles.legendBytes}>{formatBytes(example.bytes, locale)}</span>
                  </li>
                ))}
              </ul>
              <p className={styles.warn}>{t('storageTempWarning')}</p>
            </>
          )}
          <div className={styles.cleanupActions}>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={onClose}>
              {t('storageCancel')}
            </button>
            {state.preview.count > 0 && (
              <button type="button" className={styles.dangerButton} disabled={busy} onClick={onRun}>
                {state.phase === 'running' ? t('storageCleanupDeleting') : t('storageTempConfirm', { count: state.preview.count })}
              </button>
            )}
          </div>
        </div>
      )}

      {state.phase === 'done' && (
        <p className={styles.notice} role="status">
          {t('storageCleanupDone', {
            removed: state.result.removedCount,
            size: formatBytes(state.result.freedBytes, locale),
            skipped: state.result.skippedCount,
            failed: state.result.failedCount,
          })}
        </p>
      )}
      {state.phase === 'error' && (
        <p className={styles.warn} role="alert">
          {state.expired ? t('storageCleanupExpired') : t('storageCleanupFailed')}
        </p>
      )}
    </div>
  );
}

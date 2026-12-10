'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CLEANUP_WINDOWS_DAYS, type CleanupProvider, type CleanupWindowDays } from '@/lib/storage/types';
import { formatBytes } from './format';
import { providerLabel } from './providerLabel';
import type { CleanupState } from './useSessionCleanup';
import styles from './storage.module.css';

/**
 * Inline cleanup for one provider's inactive sessions, shown inside the sessions row's
 * Details. Nothing is deleted until the preview is confirmed.
 */
export default function SessionCleanupPanel({
  provider,
  state,
  onPreview,
  onRun,
  onClose,
}: {
  provider: CleanupProvider;
  state: CleanupState;
  onPreview: (days: CleanupWindowDays) => void;
  onRun: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('settings');
  const locale = useLocale();
  const [days, setDays] = useState<CleanupWindowDays>(30);
  const providerName = provider === 'claude' || provider === 'codex' ? '' : providerLabel(t, provider);
  const busy = state.phase === 'previewing' || state.phase === 'running';

  return (
    <div className={styles.cleanup}>
      <p className={styles.cleanupLead}>{providerName ? t('storageCleanupLeadProvider', { provider: providerName }) : t(provider === 'codex' ? 'storageCleanupLeadCodex' : 'storageCleanupLead')}</p>
      <div className={styles.cleanupControls}>
        <label className={styles.cleanupLabel}>
          {t('storageCleanupWindow')}
          <select
            className={styles.select}
            value={days}
            disabled={busy}
            onChange={(event) => setDays(Number(event.target.value) as CleanupWindowDays)}
          >
            {CLEANUP_WINDOWS_DAYS.map((value) => (
              <option key={value} value={value}>{t('storageCleanupDays', { days: value })}</option>
            ))}
          </select>
        </label>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => onPreview(days)}>
          {state.phase === 'previewing' ? t('storageCleanupChecking') : t('storageCleanupReview')}
        </button>
      </div>

      {(state.phase === 'preview' || state.phase === 'running') && (
        <div className={styles.cleanupCard} role="group" aria-label={t('storageCleanupReviewLabel')}>
          {state.preview.count === 0 ? (
            <p>{providerName ? t('storageCleanupNoneProvider', { provider: providerName, days: state.preview.olderThanDays }) : t(provider === 'codex' ? 'storageCleanupNoneCodex' : 'storageCleanupNone', { days: state.preview.olderThanDays })}</p>
          ) : (
            <>
              <p className={styles.cleanupSummary}>
                {t('storageCleanupSummary', { count: state.preview.count, size: formatBytes(state.preview.bytes, locale) })}
              </p>
              <ul className={styles.exampleList}>
                {state.preview.examples.map((example, index) => (
                  <li key={index}>
                    <span className={styles.exampleTitle}>{example.title}</span>
                    <span className={styles.legendBytes}>{formatBytes(example.bytes, locale)}</span>
                  </li>
                ))}
              </ul>
              <p className={styles.warn}>{t('storageCleanupWarning')}</p>
            </>
          )}
          <div className={styles.cleanupActions}>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={onClose}>
              {t('storageCancel')}
            </button>
            {state.preview.count > 0 && (
              <button type="button" className={styles.dangerButton} disabled={busy} onClick={onRun}>
                {state.phase === 'running' ? t('storageCleanupDeleting') : t('storageCleanupConfirm', { count: state.preview.count })}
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

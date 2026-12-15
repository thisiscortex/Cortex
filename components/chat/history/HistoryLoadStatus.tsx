'use client';

import { useTranslations } from 'next-intl';
import type { SessionTranscriptHistoryLoadProgress } from '@/lib/session-transcripts/history-load';
import styles from './HistoryLoadStatus.module.css';

export function HistoryLoadStatus({
  loading,
  progress,
  onContinue,
}: {
  readonly loading: boolean;
  readonly progress?: SessionTranscriptHistoryLoadProgress | null;
  readonly onContinue?: () => Promise<boolean>;
}) {
  const t = useTranslations('chat');
  if (!loading && progress?.status !== 'limited') return null;

  const message = progress?.sameTurn && progress.entriesLoaded > 0
    ? t('loadingEarlierSameTurn', { count: progress.entriesLoaded })
    : t('loadingEarlierHistory');

  return (
    <div className={styles.slot}>
      <div className={styles.status} role="status" aria-live="polite" aria-atomic="true">
        {loading ? <span className={styles.spinner} aria-hidden="true" /> : null}
        <span>{progress?.status === 'limited' ? t('largeTurnLoadPaused', { count: progress.entriesLoaded }) : message}</span>
        {!loading && progress?.status === 'limited' && onContinue ? (
          <button className={styles.button} type="button" onClick={() => { void onContinue(); }}>
            {t('continueLoadingHistory')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

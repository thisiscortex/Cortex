'use client';

import { Download, LoaderCircle } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { VoiceModelState } from '@/lib/voice/model-gate';
import { formatMegabytes, formatPercent } from './format';
import styles from './voice-model-gate.module.css';

/** Composite: the "Download offline voice" card. Props in, callbacks out; the hook owns the fetching. */
export default function VoiceModelDownloadCard({ state, busy, requestError, onDownload, onCancel }: {
  state: VoiceModelState | null;
  busy: boolean;
  requestError: string | null;
  onDownload: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('voiceModelGate');
  const locale = useLocale();
  const phase = state?.phase ?? 'missing';
  const downloading = phase === 'downloading';
  const percent = state ? formatPercent(state.bytesDone, state.bytesTotal) : 0;
  const watchingOther = downloading && !!state?.sharedWithPid;
  const stage = state?.stage ?? 'model';
  const determinate = downloading && (stage === 'model' || watchingOther) && !!state && state.bytesDone > 0;
  const resumable = (state?.resumableBytes ?? 0) > 0;
  const size = formatMegabytes(state?.bytesTotal ?? 219_088_535, locale);

  return (
    <section className={`${styles.card} ${downloading ? styles.active : ''}`} aria-labelledby="voice-model-b-title">
      <h3 id="voice-model-b-title" className={styles.cardTitle}><Download size={16} aria-hidden="true" />{t('downloadTitle')}</h3>
      <p className={styles.cardBody}>{t('downloadBody', { size })}</p>

      {phase === 'unsupported' && <p className={styles.meta} role="note">{state?.reason ?? t('unsupported')}</p>}
      {phase === 'missing' && state?.reason && <p className={styles.meta} role="note">{state.reason}</p>}
      {(phase === 'error' || requestError) && (
        <p className={styles.error} role="alert">{requestError ?? state?.error}</p>
      )}

      {downloading && (
        <div role="status" aria-live="polite">
          <div className={styles.progressHead}>
            <span>{watchingOther ? t('stageShared') : t(`stage.${stage}`)}</span>
            {determinate && <span>{percent}%</span>}
          </div>
          <div
            className={`${styles.track} ${determinate ? '' : styles.indeterminate}`}
            role="progressbar"
            aria-label={t('downloadTitle')}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(determinate ? { 'aria-valuenow': percent } : {})}
          >
            <span style={determinate ? { width: `${percent}%` } : undefined} />
          </div>
          {determinate && state && (
            <span className={styles.meta}>
              {t('bytes', { done: formatMegabytes(state.bytesDone, locale), total: formatMegabytes(state.bytesTotal, locale) })}
            </span>
          )}
        </div>
      )}

      <span className={styles.spacer} />
      <div className={styles.actions}>
        {downloading ? (
          !watchingOther && <button type="button" onClick={onCancel} disabled={busy}>{t('cancel')}</button>
        ) : (
          <button type="button" className={styles.primary} onClick={onDownload} disabled={busy || phase === 'unsupported' || phase === 'ready'}>
            {busy ? <LoaderCircle size={14} aria-hidden="true" /> : null}
            {phase === 'error' ? t('retry') : resumable ? t('resume', { done: formatMegabytes(state?.resumableBytes ?? 0, locale) }) : t('download', { size })}
          </button>
        )}
      </div>
      {!downloading && phase !== 'unsupported' && <span className={styles.meta}>{t('shared')}</span>}
    </section>
  );
}

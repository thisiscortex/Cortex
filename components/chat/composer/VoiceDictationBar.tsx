'use client';

import { useEffect, useRef } from 'react';
import { ArrowUp, LoaderCircle, Square, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { VoiceState } from '../types';
import DictationWaveform from './DictationWaveform';
import styles from './voice-dictation.module.css';

function formatElapsed(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

/**
 * Replaces the message box while dictating: cancel, a live level meter, then
 * Stop (transcribe into the box to review) and Send (transcribe and submit).
 */
export default function VoiceDictationBar({ state, elapsedMs, stream, canSend, onCancel, onReview, onSend }: {
  state: VoiceState;
  elapsedMs: number;
  stream: MediaStream | null;
  canSend: boolean;
  onCancel: () => void;
  onReview: () => void;
  onSend: () => void;
}) {
  const t = useTranslations('voiceDictation');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const recording = state === 'recording';

  // The textarea is hidden while dictating, so keyboard focus moves here and
  // Escape / Enter keep working without reaching for the mouse.
  useEffect(() => {
    if (state === 'recording') rootRef.current?.focus({ preventScroll: true });
  }, [state]);

  const status = state === 'requesting' ? t('openingMic') : state === 'transcribing' ? t('transcribing') : formatElapsed(elapsedMs);

  return (
    <div
      ref={rootRef}
      className={styles.bar}
      data-state={state}
      role="group"
      aria-label={t('label')}
      tabIndex={-1}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          // Enter always follows Send, even when a different button has focus.
          // Consume repeats and transcription-time keys to avoid extra actions.
          if (!recording || event.repeat) return;
          if (event.shiftKey) onReview();
          else if (canSend) onSend();
        }
      }}
    >
      <button type="button" className={`${styles.iconButton} ${styles.cancel}`} onClick={onCancel}
        aria-label={t('cancel')} title={t('cancelHint')}>
        <X size={18} strokeWidth={2.4} aria-hidden="true" />
      </button>
      <div className={styles.meter}>
        {recording && <span className={styles.liveDot} aria-hidden="true" />}
        <DictationWaveform stream={recording ? stream : null} className={styles.wave} />
        <span className={styles.status} role="status" aria-live="polite">
          {state === 'recording' ? null : <LoaderCircle className={styles.spinner} size={14} aria-hidden="true" />}
          {status}
        </span>
      </div>
      <button type="button" className={`${styles.iconButton} ${styles.review}`} onClick={onReview}
        disabled={!recording} aria-label={t('stopReview')} title={t('stopReviewHint')}>
        <Square size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" />
      </button>
      <button type="button" className={`${styles.iconButton} ${styles.send}`} onClick={onSend}
        disabled={!recording || !canSend} aria-label={t('sendNow')} title={t('sendNowHint')}>
        <ArrowUp size={18} strokeWidth={2.7} aria-hidden="true" />
      </button>
    </div>
  );
}

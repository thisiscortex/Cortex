'use client';

import { ArrowUp, LoaderCircle, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SteeringUiState } from '../types';
import styles from './composer-submit.module.css';

export default function ComposerSubmitActions({ onSend, onStop, stopDisabled, canSend, hideSend, busy, submitMode, steeringState }: {
  onSend: () => void;
  onStop?: () => void;
  stopDisabled?: boolean;
  canSend: boolean;
  // Dictation shows its own Send while recording; avoid two competing buttons.
  hideSend?: boolean;
  busy: boolean;
  submitMode: 'send' | 'steer';
  steeringState: SteeringUiState;
}) {
  const t = useTranslations('composerSubmit');
  const pending = busy || steeringState !== 'idle';
  const label = submitMode === 'steer'
    ? t(steeringState === 'idle' ? 'steerResponse' : 'steeringResponse')
    : t(busy ? 'sendingMessage' : 'sendMessage');
  return (
    <div className={`composer-toolbar-submit ${styles.actions}`}>
      {!hideSend && (!onStop || submitMode === 'steer') && (
        <button type="button"
          className={`composer-send ${styles.button}${submitMode === 'steer' ? ` composer-steer ${styles.steer}` : ''}${pending ? ' composer-steer-loading' : ''}`}
          onClick={onSend} disabled={!canSend} aria-label={label} aria-busy={pending}
          title={submitMode === 'steer' ? t('steerResponse') : t('send')}>
          {pending
            ? <LoaderCircle className={styles.spinner} size={18} strokeWidth={2.2} aria-hidden="true" />
            : <ArrowUp size={18} strokeWidth={2.7} aria-hidden="true" />}
        </button>
      )}
      {onStop && (
        <button type="button" className={`composer-send composer-stop ${styles.button} ${styles.stop}`}
          onClick={onStop} disabled={stopDisabled} aria-label={t('stopGenerating')} title={t('stop')}>
          <Square size={15} fill="currentColor" strokeWidth={0} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { LoaderCircle, Square, Volume2, VolumeX } from 'lucide-react';
import { readAloudPlayback } from '@/lib/voice/tts/read-aloud';
import FeatureErrorBlock from '@/components/error-recovery/FeatureErrorBlock';
import styles from './SpeakMessageButton.module.css';

export function SpeakMessageButton({ id, text }: { readonly id: string; readonly text: string }) {
  const t = useTranslations('common');
  const state = useSyncExternalStore(
    readAloudPlayback.subscribe,
    readAloudPlayback.getSnapshot,
    readAloudPlayback.getServerSnapshot,
  );
  const active = state.activeId === id;
  const label = state.blocked
    ? t('speakUnavailableDuringLiveVoice')
    : active && state.phase === 'loading'
      ? t('preparingSpeech')
      : active && state.phase === 'speaking'
        ? t('stopSpeaking')
        : active && state.phase === 'error'
          ? t('speechUnavailable')
          : t('speakWithCodex');
  const Icon = active && state.phase === 'loading'
    ? LoaderCircle
    : active && state.phase === 'speaking'
      ? Square
      : active && state.phase === 'error'
        ? VolumeX
        : Volume2;

  return (
    <div className={styles.action}>
      <button
        type="button"
        className="msg-export-btn"
        onClick={() => readAloudPlayback.toggle(id, text)}
        disabled={state.blocked}
        aria-label={label}
        aria-pressed={active && state.phase === 'speaking'}
        title={label}
      >
        <Icon size={15} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {active && state.phase === 'error' && state.error ? (
        <div className={styles.error}>
          <FeatureErrorBlock
            message={state.error.message}
            target={state.error.target}
            reference={state.error.reference}
            operation="Read assistant answer aloud"
            compact
            onRetry={() => readAloudPlayback.toggle(id, text)}
            onSelfFix={async () => readAloudPlayback.retry(id, text)}
          />
        </div>
      ) : null}
    </div>
  );
}

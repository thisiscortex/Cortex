'use client';

import { Mic, MicOff, Square, Volume2, VolumeX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ComposerMenuGroup } from './ComposerMenuGroup';

export function ComposerVoiceSessionControls({ active, inputMuted, outputMuted, onToggleInput, onToggleOutput, onStop }: {
  active: boolean;
  inputMuted: boolean;
  outputMuted: boolean;
  onToggleInput: () => void;
  onToggleOutput: () => void;
  onStop: () => void;
}) {
  const t = useTranslations('chat');
  const more = useTranslations('composerMore');
  return <>
    {active && <ComposerMenuGroup section="tools">
      <button type="button" aria-pressed={inputMuted} onClick={onToggleInput}>
        {inputMuted ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
        <span>{more(inputMuted ? 'unmute' : 'mute')}</span>
      </button>
      <button type="button" aria-pressed={outputMuted} onClick={onToggleOutput}>
        {outputMuted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
        <span>{more(outputMuted ? 'undeafen' : 'deafen')}</span>
      </button>
    </ComposerMenuGroup>}
    <button type="button" className="composer-live-voice-stop" onClick={onStop} aria-label={t('stopLiveVoice')} title={t('stopLiveVoice')}>
      <Square size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" /><span>{t('stop')}</span>
    </button>
  </>;
}

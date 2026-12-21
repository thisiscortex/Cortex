import type { ReactNode, RefObject } from 'react';
import { useTranslations } from 'next-intl';
import type {
  VoiceCapability,
  VoiceConversationState,
} from '@/lib/voice/types';
import { VOICE_OUTPUT_RESOLUTION_COPY } from '@/lib/voice/types';
import type { RealtimeVoiceFilterState } from '@/lib/voice/codex-realtime-client';
import { JarvisVoiceOrb, LiveVoiceAudioControls, JARVIS_ORB_INLINE_SIZE } from '../primitives/JarvisVoiceOrb';
import { Keyboard, PictureInPicture2, Square } from 'lucide-react';
import { VoiceReplyModelControl } from '@/components/voice-model/VoiceReplyModelControl';

export function jarvisVoiceStatus(
  state: VoiceConversationState,
  capability: VoiceCapability | null,
  filterState: RealtimeVoiceFilterState,
  inputMuted = false,
  outputMuted = false,
): string {
  let status = 'Voice ready';
  if (state === 'capturing') status = 'Listening';
  else if (state === 'awaiting_approval') status = 'Waiting for confirmation';
  else if (state === 'speaking') status = 'Speaking';
  else if (state === 'thinking') status = 'Thinking';
  else if (state === 'finalizing') status = 'Transcribing';
  else if (state === 'arming') status = 'Opening voice';
  else if (state === 'error') status = 'Voice unavailable';
  else if (state === 'armed' && capability?.tts === 'none') {
    status = capability.ttsState === 'warming'
      ? 'Voice ready · Speech warming'
      : 'Voice ready · Text only';
  }
  const controls = [inputMuted ? 'Mic muted' : '', outputMuted ? 'Deaf' : ''].filter(Boolean);
  if (filterState === 'active') return [status, ...controls, 'Jarvis robot DSP'].join(' · ');
  if (filterState === 'starting') return [status, ...controls, 'Preparing robot DSP'].join(' · ');
  if (filterState === 'fallback') return [status, ...controls, 'Original voice fallback'].join(' · ');
  const conversionState = capability?.voiceOutput?.state;
  if (conversionState && capability.voiceOutput.requested === 'voice-conversion') {
    return [status, ...controls, VOICE_OUTPUT_RESOLUTION_COPY[conversionState]].join(' · ');
  }
  return [status, ...controls].join(' · ');
}

export function JarvisVoiceStage({
  layerRef,
  state,
  partial,
  capability,
  filterState,
  inputMuted,
  outputMuted,
  onToggleInput,
  onToggleOutput,
  onStop,
  onBackToText,
  hidden,
  computerOn = false,
  dive = false,
  aside,
  onWorkOnHud,
}: {
  layerRef: RefObject<HTMLDivElement | null>;
  state: VoiceConversationState;
  partial: string;
  capability: VoiceCapability | null;
  filterState: RealtimeVoiceFilterState;
  inputMuted: boolean;
  outputMuted: boolean;
  onToggleInput: () => void;
  onToggleOutput: () => void;
  onStop: () => void;
  onBackToText: () => void;
  hidden: boolean;
  computerOn?: boolean;
  /** Dive turn: brand the stage Dive instead of Jarvis. */
  dive?: boolean;
  /** Optional prompt shown under the action row. */
  aside?: ReactNode;
  /** Continue this call in the Chat HUD; absent where there is no HUD. */
  onWorkOnHud?: () => void;
}) {
  const t = useTranslations('chat');
  const speechNotice = state === 'armed' && capability?.tts === 'none'
    ? capability.reason
    : '';

  return (
    <div
      ref={layerRef}
      className={`jarvis-voice-inline ${state}`}
      role="group"
      aria-label={t('jarvisLiveVoice')}
      aria-hidden={hidden || undefined}
      inert={hidden}
    >
      <div className="jarvis-voice-stage">
        <div className="jarvis-voice-glow" aria-hidden="true" />
        <JarvisVoiceOrb state={state} size={JARVIS_ORB_INLINE_SIZE} />
      </div>
      <div className="jarvis-voice-copy">
        <div className="jarvis-voice-kicker">{dive ? t('dive') : t('cortexJarvis')}{computerOn && <span className="jarvis-voice-computer-badge">{t('computerOn')}</span>}</div>
        <div className="jarvis-voice-state" role="status" aria-live="polite">
          {jarvisVoiceStatus(state, capability, filterState, inputMuted, outputMuted)}
        </div>
        <div className={`jarvis-voice-transcript${partial || speechNotice ? '' : ' is-empty'}`}>
          {partial || speechNotice || 'Speak naturally when you are ready.'}
        </div>
        <div className="jarvis-voice-actions">
          <LiveVoiceAudioControls
            inputMuted={inputMuted}
            outputMuted={outputMuted}
            onToggleInput={onToggleInput}
            onToggleOutput={onToggleOutput}
          />
          <VoiceReplyModelControl />
          {onWorkOnHud && (
            <button type="button" className="jarvis-voice-back" onClick={onWorkOnHud}>
              <PictureInPicture2 size={13} strokeWidth={2.2} aria-hidden="true" />
              {t('workOnHud')}
            </button>
          )}
          <button type="button" className="jarvis-voice-back" onClick={onBackToText}>
            <Keyboard size={13} strokeWidth={2.2} aria-hidden="true" />
            {t('typeInstead')}
          </button>
          <button type="button" className="jarvis-voice-stop" onClick={onStop}>
            <Square size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            {t('stopLiveVoice')}
          </button>
        </div>
        {aside ? <div className="jarvis-voice-aside">{aside}</div> : null}
      </div>
    </div>
  );
}

export default JarvisVoiceStage;

'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Mic, Sparkles } from 'lucide-react';
import type { VoiceTurn } from '@/lib/voice/realtime-ui';
import { useFilePreviewChips } from './file-preview/useFilePreviewChips';
import { formatText } from './format';
import { VoiceAvatar } from './voice-history/VoiceAvatar';
import { ScreenTaskSteps } from './chat/composites/ScreenTaskSteps';
import { CopyMessageButton } from './chat/primitives/CopyMessageButton';

export type { VoiceTurn } from '@/lib/voice/realtime-ui';

interface VoiceTurnBubblesProps {
  turns: readonly VoiceTurn[];
  /** Lets ChatView retain its provider-specific assistant avatar. */
  assistantAvatar?: ReactNode;
}

function StreamingDots() {
  const t = useTranslations('voice');
  return (
    <span className="streaming-dots" role="status" aria-label={t("transcribingSpeech")}>
      <span className="dot" />
      <span className="dot" />
      <span className="dot" />
    </span>
  );
}

/**
 * Live and restored realtime speech rows. They deliberately reuse the ordinary chat
 * row and bubble classes so voice remains part of the conversation instead of
 * becoming a second transcript design.
 */
export default function VoiceTurnBubbles({
  turns, assistantAvatar }: VoiceTurnBubblesProps) {
  const t = useTranslations('voice');
  useFilePreviewChips();
  return (
    <>
      {turns.map((turn) => {
        if (!turn.text && turn.status === 'final') return null;
        const streaming = turn.status === 'streaming';
        return (
          <div
            key={`${turn.callId}:${turn.role}:${turn.seq}`}
            className={`msg ${turn.role} voice-turn${streaming ? ' voice-turn-streaming' : ''}`}
            data-voice-seq={turn.seq}
          >
            <VoiceAvatar role={turn.role}>
            {turn.role === 'user' ? (
              <div className="avatar" aria-label={t("spokenUserMessage")}>
                <Mic size={14} strokeWidth={2.2} aria-hidden="true" />
              </div>
            ) : assistantAvatar || (
              <div className="avatar" aria-label={t("spokenAssistantMessage")}>
                <Sparkles size={14} strokeWidth={2.2} aria-hidden="true" />
              </div>
            )}
            </VoiceAvatar>
            <div className="msg-inner">
              <div className="bubble">
                {turn.text ? formatText(turn.text, turn.role === 'user', { streaming }) : null}
                {streaming ? <StreamingDots /> : null}
              </div>
              {turn.screenTask ? <ScreenTaskSteps {...turn.screenTask} /> : null}
              {!streaming && turn.text.trim() ? <div className="msg-meta"><CopyMessageButton text={turn.text} /></div> : null}
            </div>
          </div>
        );
      })}
    </>
  );
}

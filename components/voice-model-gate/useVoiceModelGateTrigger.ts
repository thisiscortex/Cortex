'use client';

import { useEffect, useRef } from 'react';
import { useAppStore } from '@/lib/stores/app-store';
import type { VoiceCapability } from '@/lib/voice/types';

export const VOICE_MODEL_READY_EVENT = 'cortex:voice-model-ready';

/** When Live voice is on and nothing can speak, ask - once - Codex or the offline voice. */
export function useVoiceModelGateTrigger({ capability, liveVoiceRequested, loadCapability, onReady }: {
  capability: VoiceCapability | null;
  liveVoiceRequested: boolean;
  loadCapability: () => Promise<VoiceCapability>;
  onReady: (capability: VoiceCapability) => void;
}) {
  const request = useAppStore((s) => s.requestVoiceModelPrompt);
  const loadRef = useRef(loadCapability);
  const readyRef = useRef(onReady);
  loadRef.current = loadCapability;
  readyRef.current = onReady;

  const needsVoice = !!capability
    && liveVoiceRequested
    && capability.mode === 'stt-tts'
    && capability.tts === 'none'
    && (capability.localVoice === 'missing' || capability.localVoice === 'error' || capability.localVoice === 'downloading');
  const signedOut = capability?.realtimeReason === 'codex_not_signed_in';

  useEffect(() => {
    if (needsVoice) request(signedOut ? 'live-voice' : 'tts');
  }, [needsVoice, signedOut, request]);

  // The host announces a finished download; reread the capability so playback switches to local PCM.
  useEffect(() => {
    const handler = () => { void loadRef.current().then((next) => readyRef.current(next), () => undefined); };
    window.addEventListener(VOICE_MODEL_READY_EVENT, handler);
    return () => window.removeEventListener(VOICE_MODEL_READY_EVENT, handler);
  }, []);
}

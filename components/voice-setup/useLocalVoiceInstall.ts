'use client';

import { useCallback } from 'react';
import type { LocalVoiceRepairProgress } from '@/components/chat/types';
import { useAppStore } from '@/lib/stores/app-store';

/**
 * The "Install local Jarvis voice" action. The in-hook Pocket installer
 * that used to live here is replaced (plans/shared-voice-and-runtime-store):
 * Pocket is fetched once, on demand, through the shared VoiceModelGate prompt,
 * so this now just opens that prompt. The state fields
 * stay so the composer's status row keeps its shape.
 */
export function useLocalVoiceInstall() {
  const request = useAppStore((s) => s.requestVoiceModelPrompt);
  const install = useCallback(async () => { request('tts', { force: true }); }, [request]);
  return { starting: false, progress: null as LocalVoiceRepairProgress | null, error: null as string | null, install };
}

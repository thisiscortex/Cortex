import { useEffect, useRef, useState } from 'react';
import { getChatHudMainBridge, type ChatHudTarget } from '@/lib/chat-hud';
import type { EngineKind } from '@/lib/engines/types';
import {
  HUD_VOICE_HANDOFF_KEY,
  takeHudVoiceHandoff,
  writeHudVoiceHandoff,
  type HudVoiceHandoff,
} from '@/lib/voice/hud-voice-handoff';

/**
 * Both ends of "Work on HUD". In the main window it returns the action (null
 * where there is no HUD); in the HUD it restarts the call once the composer can.
 */
export function useHudVoiceHandoff({
  surface, provider, slug, sessionId, ready, stopVoice, resumeVoice,
}: {
  surface: 'workspace' | 'chat-hud';
  provider: EngineKind | undefined;
  slug: string | null | undefined;
  sessionId: string | null | undefined;
  ready: boolean;
  stopVoice: () => Promise<void>;
  resumeVoice: (dive: boolean) => void;
}): ((dive: boolean) => Promise<void>) | null {
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState<HudVoiceHandoff | null>(null);
  const resumeRef = useRef(resumeVoice);
  resumeRef.current = resumeVoice;

  useEffect(() => {
    if (surface !== 'workspace') return;
    void getChatHudMainBridge()?.status()
      .then((status) => setAvailable(status.available === true))
      .catch(() => { });
  }, [surface]);

  useEffect(() => {
    if (surface !== 'chat-hud' || !provider) return;
    const take = () => {
      const note = takeHudVoiceHandoff({ provider, sessionId: sessionId || null });
      if (note) setPending(note);
    };
    take();
    const onStorage = (event: StorageEvent) => {
      if (event.key === HUD_VOICE_HANDOFF_KEY && event.newValue) take();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [surface, provider, sessionId]);

  useEffect(() => {
    if (!pending || !ready) return;
    setPending(null);
    resumeRef.current(pending.dive);
  }, [pending, ready]);

  if (!available || !provider) return null;
  return async (dive: boolean) => {
    const bridge = getChatHudMainBridge();
    if (!bridge) return;
    const target: ChatHudTarget = slug && sessionId ? { provider, slug, sessionId } : { provider, draft: true };
    // Release the microphone first; work already running keeps going.
    await stopVoice();
    writeHudVoiceHandoff({ provider, sessionId: 'draft' in target && target.draft ? null : sessionId ?? null, dive });
    await bridge.open(target);
  };
}

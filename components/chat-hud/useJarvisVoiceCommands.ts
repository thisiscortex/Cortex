'use client';

import { useEffect, useRef } from 'react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';
import type { JarvisLiveBridge } from '@/lib/voice/jarvis-live/client';
import type { JarvisLive } from './useJarvisLive';

type HudWindow = Window & { claudeSessions?: { jarvisLive?: JarvisLiveBridge } };

/** What a voice asks of the HUD window itself: close it, or start a call in one already open. */
export function useJarvisVoiceCommands(live: JarvisLive, close: () => Promise<void>) {
  const latest = useRef({ live, close });
  latest.current = { live, close };
  useEffect(() => {
    const stopEvents = (window as HudWindow).claudeSessions?.jarvisLive?.onEvent((event) => {
      if (event.kind === 'close-requested') void latest.current.close();
    });
    const stopStart = getChatHudWindowBridge()?.onJarvisStart?.(() => {
      if (latest.current.live.phase === 'ready') void latest.current.live.start();
    });
    return () => { stopEvents?.(); stopStart?.(); };
  }, []);
}

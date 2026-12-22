'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { JarvisLiveBridge } from '@/lib/voice/jarvis-live/client';

type HudWindow = Window & { claudeSessions?: { jarvisLive?: JarvisLiveBridge } };
const bridgeOf = () => (window as HudWindow).claudeSessions?.jarvisLive;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type JarvisExchange = {
  /** What was last said or typed, and the reply to it. The full history lives in the chat view. */
  user: { text: string; voice: boolean } | null;
  assistant: { text: string; voice: boolean } | null;
};

/**
 * The HUD only shows the latest exchange as feedback. Typed turns and calls
 * share one ChatGPT conversation, which the chat view shows in full when the
 * HUD is closed.
 */
export function useJarvisChat() {
  const [exchange, setExchange] = useState<JarvisExchange>({ user: null, assistant: null });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const stop = bridgeOf()?.onEvent((event) => {
      if (event.kind !== 'message' || !event.text || !event.role) return;
      const said = { text: event.text, voice: event.voice === true };
      setExchange((now) => (event.role === 'user' ? { user: said, assistant: null } : { ...now, assistant: said }));
    });
    return () => { alive.current = false; stop?.(); };
  }, []);

  const send = useCallback(async (text: string) => {
    const bridge = bridgeOf();
    const typed = text.trim();
    if (!bridge || !typed) return false;
    setError(null);
    setSending(true);
    setExchange({ user: { text: typed, voice: false }, assistant: null });
    const reply = await bridge.send(typed).catch((failure) => ({ ok: false as const, error: errorText(failure) }));
    if (!reply.ok) setError(reply.error);
    if (alive.current) setSending(false);
    return reply.ok;
  }, []);

  /** Empties what the HUD shows; the conversation itself is untouched. */
  const clear = useCallback(() => { setExchange({ user: null, assistant: null }); setError(null); }, []);

  /** The conversation to show in the chat view, if there is one. */
  const conversation = useCallback(async () => {
    const reply = await bridgeOf()?.conversation().catch(() => null);
    return reply?.ok ? reply.value : null;
  }, []);

  return { exchange, sending, error, send, clear, conversation };
}

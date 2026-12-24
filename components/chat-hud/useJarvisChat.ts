'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { JarvisLiveBridge } from '@/lib/voice/jarvis-live/client';

type HudWindow = Window & { claudeSessions?: { jarvisLive?: JarvisLiveBridge } };
const bridgeOf = () => (window as HudWindow).claudeSessions?.jarvisLive;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type JarvisExchange = {
  /** What was last typed, and the reply to it. */
  user: string | null;
  assistant: string | null;
};

/**
 * The HUD only shows the latest typed exchange: a reply has to be read somewhere.
 * Speech is never shown here; it is read in the chat view.
 */
export function useJarvisChat() {
  const [exchange, setExchange] = useState<JarvisExchange>({ user: null, assistant: null });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const stop = bridgeOf()?.onEvent((event) => {
      const { text } = event;
      if (event.kind !== 'message' || event.voice || !text || event.role !== 'assistant') return;
      setExchange((now) => ({ ...now, assistant: text }));
    });
    return () => { alive.current = false; stop?.(); };
  }, []);

  const send = useCallback(async (text: string) => {
    const bridge = bridgeOf();
    const typed = text.trim();
    if (!bridge || !typed) return false;
    setError(null);
    setSending(true);
    setExchange({ user: typed, assistant: null });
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

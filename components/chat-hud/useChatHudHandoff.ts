'use client';

import { useEffect, useMemo, useState } from 'react';
import { getChatHudWindowBridge, type ChatHudTarget } from '@/lib/chat-hud';

export interface UseChatHudHandoffResult {
  target: ChatHudTarget | null;
  close: () => void;
  retarget: (next: ChatHudTarget) => void;
}

/**
 * Reports the HUD's bootstrap identity to Electron main once mounted
 * (`chatHud.ready`) and reconciles later retarget requests
 * (`chatHud.onGoto`) — the "target report/goto/close reconciliation" surface
 * from plans/cortex-chat-hud/03-target-architecture.md §6.
 *
 * Receives the initial target from the server-rendered page, since the HUD
 * window is loaded fresh per `open()`/reload call
 * (electron/chat-hud-main.js only sends `chat-hud:goto` for a same-provider
 * retarget; a different provider reloads the URL instead). Passing the same
 * validated value to SSR and the first client render is load-bearing: parsing
 * `window.location` in the state initializer made the two trees disagree and
 * forced React to discard the hydrated HUD.
 */
export function useChatHudHandoff(initialTarget: ChatHudTarget | null): UseChatHudHandoffResult {
  const bridge = useMemo(() => getChatHudWindowBridge(), []);
  const [target, setTarget] = useState<ChatHudTarget | null>(initialTarget);

  useEffect(() => {
    if (!bridge || !target) return;
    void bridge.ready(target);
  }, [bridge, target]);

  useEffect(() => {
    if (!bridge) return undefined;
    return bridge.onGoto((next) => setTarget(next));
  }, [bridge]);

  const close = () => {
    void bridge?.close();
  };

  // Optimistically switch the shell to the new target immediately — Electron
  // main's own response (a same-provider `chat-hud:goto` echo, or a full
  // reload for a cross-provider switch) is the source of truth either way,
  // but updating local state right away avoids a visible stall while the
  // round trip completes.
  const retarget = (next: ChatHudTarget) => {
    setTarget(next);
    void bridge?.retarget(next);
  };

  return { target, close, retarget };
}

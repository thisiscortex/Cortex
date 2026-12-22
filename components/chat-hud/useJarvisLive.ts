'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import type { VoiceConversationState } from '@/lib/voice/types';
import { startJarvisLive, type JarvisLiveCall, type JarvisLiveAccount, type JarvisLiveBridge, type JarvisLiveEvent } from '@/lib/voice/jarvis-live/client';

export type JarvisLivePhase = 'hidden' | 'off' | 'settingUp' | 'ready' | 'connecting' | 'live';
export type JarvisLiveNotice = { kind: 'approval' | 'controlLost' | 'controlStopped'; tool?: string } | { kind: 'error'; message: string };

type HudWindow = Window & {
  claudeSessions?: {
    jarvisLive?: JarvisLiveBridge;
    permissionFlow?: { ensure(): Promise<unknown> };
    ensureMicrophone?: () => Promise<unknown>;
  };
};

const bridgeOf = () => (window as HudWindow).claudeSessions?.jarvisLive;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type JarvisLive = ReturnType<typeof useJarvisLive>;

/** One Jarvis Live call as the HUD sees it. Hidden unless the main process offers it. */
export function useJarvisLive() {
  const locale = useLocale();
  const [phase, setPhase] = useState<JarvisLivePhase>('hidden');
  const [tool, setTool] = useState<string | null>(null);
  const [notice, setNotice] = useState<JarvisLiveNotice | null>(null);
  const [autoApprove, setAutoApprove] = useState(false);
  const [account, setAccount] = useState<JarvisLiveAccount | null>(null);
  const call = useRef<JarvisLiveCall | null>(null);
  const [voice, setVoice] = useState<VoiceConversationState>('idle');
  /** What the orb follows: the loudness of whoever is talking, 0..1. */
  const level = useRef(0);
  const toolTimer = useRef<number | undefined>(undefined);

  /** Reads the account and setup state from the main process. */
  const refreshStatus = useCallback(async (isCurrent: () => boolean = () => true) => {
    const reply = await bridgeOf()?.status().catch(() => null);
    if (!reply?.ok || !isCurrent()) return;
    setAutoApprove(reply.value.autoApprove);
    setAccount(reply.value.account);
    setPhase((now) => (now === 'hidden' || now === 'off' || now === 'ready') ? (reply.value.enabled ? 'ready' : 'off') : now);
  }, []);

  useEffect(() => {
    let active = true;
    // Rejects when the experimental flag is off: the panel then stays hidden.
    void refreshStatus(() => active);
    return () => {
      active = false;
      window.clearTimeout(toolTimer.current);
      void call.current?.stop();
      call.current = null;
    };
  }, []);

  // While a call is up: who is talking, from the real audio on both sides.
  useEffect(() => {
    if (phase === 'connecting') { setVoice('arming'); return undefined; }
    if (phase !== 'live') { setVoice('idle'); level.current = 0; return undefined; }
    let frame = 0;
    let lastSpeaker = 0;
    let lastMic = 0;
    let shown: VoiceConversationState = 'armed';
    const tick = (now: number) => {
      const levels = call.current?.levels;
      const out = levels?.speaker() ?? 0;
      const mic = levels?.mic() ?? 0;
      if (out > 0.04) lastSpeaker = now;
      if (mic > 0.08) lastMic = now;
      const speaking = now - lastSpeaker < 450;
      const hearing = now - lastMic < 600;
      // Voice that has just ended with no answer yet is the model thinking.
      const next: VoiceConversationState = speaking ? 'speaking' : hearing ? 'capturing'
        : now - lastMic < 4000 && lastMic > lastSpeaker ? 'thinking' : 'armed';
      const target = speaking ? out : hearing ? mic : 0;
      level.current += (target - level.current) * 0.35;
      if (next !== shown) { shown = next; setVoice(next); }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [phase]);

  const onEvent = useCallback((event: JarvisLiveEvent) => {
    if (event.kind === 'tool') {
      setTool(event.name ?? null);
      setNotice(null);
      window.clearTimeout(toolTimer.current);
      toolTimer.current = window.setTimeout(() => setTool(null), 2500);
    } else if (event.kind === 'approval-needed') setNotice({ kind: 'approval', tool: event.name });
    else if (event.kind === 'control-lost') setNotice({ kind: 'controlLost' });
    else if (event.kind === 'control-restored') setNotice(null);
    else if (event.kind === 'control-stopped') setNotice({ kind: 'controlStopped' });
    else if (event.kind === 'error') setNotice({ kind: 'error', message: event.message ?? '' });
    else if (event.kind === 'stopped') {
      call.current = null;
      setTool(null);
      setPhase('ready');
    }
  }, []);

  const enable = useCallback(async () => {
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    setPhase('settingUp');
    const reply = await bridge.enable(autoApprove).catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (!reply.ok) setNotice({ kind: 'error', message: reply.error });
    setPhase(reply.ok && reply.value.enabled ? 'ready' : 'off');
  }, [autoApprove]);

  /** Changes connector access only after the user explicitly changes the checkbox. */
  const configureAutoApprove = useCallback(async (next: boolean) => {
    setAutoApprove(next);
    if (phase !== 'ready') return;
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    setPhase('settingUp');
    const reply = await bridge.enable(next).catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (!reply.ok) {
      setNotice({ kind: 'error', message: reply.error });
      await refreshStatus();
    }
    setPhase('ready');
  }, [phase, refreshStatus]);

  const disable = useCallback(async () => {
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    setPhase('settingUp');
    const reply = await bridge.disable().catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (!reply.ok) setNotice({ kind: 'error', message: reply.error });
    setPhase(reply.ok ? 'off' : 'ready');
  }, []);

  const start = useCallback(async () => {
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    setPhase('connecting');
    const shell = (window as HudWindow).claudeSessions;
    try {
      await shell?.permissionFlow?.ensure();
      await shell?.ensureMicrophone?.();
      call.current = await startJarvisLive({ bridge, locale: locale === 'vi' ? 'vi-VN' : locale === 'fr' ? 'fr-FR' : 'en-US', onEvent });
      setPhase('live');
    } catch (error) {
      setNotice({ kind: 'error', message: errorText(error) });
      setPhase('ready');
    }
  }, [locale, onEvent]);

  const stop = useCallback(async () => {
    const current = call.current;
    call.current = null;
    setTool(null);
    setNotice(null);
    setPhase('ready');
    await current?.stop();
  }, []);

  return { phase, voice, level, tool, notice, autoApprove, configureAutoApprove, account, refreshStatus, enable, disable, start, stop };
}

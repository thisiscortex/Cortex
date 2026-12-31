'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { startJarvisLive, type JarvisLiveCall, type JarvisLiveAccount, type JarvisLiveBridge, type JarvisLiveEvent, type JarvisLivePermissions } from '@/lib/voice/jarvis-live/client';

export type JarvisLivePhase = 'hidden' | 'off' | 'settingUp' | 'turningOff' | 'permission' | 'ready' | 'connecting' | 'live';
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
  const [blockCortex, setBlockCortex] = useState(false);
  const [account, setAccount] = useState<JarvisLiveAccount | null>(null);
  const call = useRef<JarvisLiveCall | null>(null);
  const [permissions, setPermissions] = useState<JarvisLivePermissions>({ accessibility: true, screen: true });
  const toolTimer = useRef<number | undefined>(undefined);

  /** Reads the account and setup state from the main process. */
  const refreshStatus = useCallback(async (isCurrent: () => boolean = () => true) => {
    const reply = await bridgeOf()?.status().catch(() => null);
    if (!reply?.ok || !isCurrent()) return;
    setAutoApprove(reply.value.autoApprove);
    setBlockCortex(reply.value.blockCortex);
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

  // Opening the HUD is asking to talk: once set up, the call starts by itself, once.
  const autoStarted = useRef(false);

  /** `autoApprove` is the user's answer to the one-time permission question. */
  const enable = useCallback(async (autoApprove: boolean) => {
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    autoStarted.current = false;
    setAutoApprove(autoApprove);
    setPhase('settingUp');
    const reply = await bridge.enable(autoApprove).catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (!reply.ok) setNotice({ kind: 'error', message: reply.error });
    setPhase(reply.ok && reply.value.enabled ? 'ready' : 'off');
  }, []);

  /** Changes connector access only after the user explicitly changes the checkbox. */
  const configureAutoApprove = useCallback(async (next: boolean) => {
    setAutoApprove(next);
    if (phase !== 'ready') return;
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    // The phase stays `ready`: `settingUp` would bring back the first-run setup card.
    const reply = await bridge.enable(next).catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (!reply.ok) {
      setNotice({ kind: 'error', message: reply.error });
      await refreshStatus();
    }
  }, [phase, refreshStatus]);

  /** Applies at once, to a call that is already up too. */
  const configureBlockCortex = useCallback(async (next: boolean) => {
    const bridge = bridgeOf();
    if (!bridge) return;
    const reply = await bridge.blockCortex(next).catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (reply.ok) setBlockCortex(reply.value.blockCortex);
    else setNotice({ kind: 'error', message: reply.error });
  }, []);

  // A chat or normal Jarvis can flip the switch while no call is listening.
  useEffect(() => bridgeOf()?.onEvent((event) => {
    if (event.kind === 'block-cortex') setBlockCortex(event.blocked === true);
  }), []);

  const disable = useCallback(async () => {
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    setPhase('turningOff');
    const reply = await bridge.disable().catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (!reply.ok) setNotice({ kind: 'error', message: reply.error });
    setPhase(reply.ok ? 'off' : 'ready');
  }, []);

  const readPermissions = useCallback(async () => {
    const reply = await bridgeOf()?.permissions().catch(() => null);
    if (!reply?.ok) return null;
    setPermissions(reply.value);
    return reply.value;
  }, []);

  const start = useCallback(async () => {
    const bridge = bridgeOf();
    if (!bridge) return;
    setNotice(null);
    setPhase('connecting');
    const shell = (window as HudWindow).claudeSessions;
    const grants = await readPermissions();
    if (grants && !(grants.accessibility && grants.screen)) { setPhase('permission'); return; }
    try {
      await shell?.ensureMicrophone?.();
      call.current = await startJarvisLive({ bridge, locale: locale === 'vi' ? 'vi-VN' : locale === 'fr' ? 'fr-FR' : 'en-US', onEvent });
      setPhase('live');
    } catch (error) {
      const message = errorText(error);
      // macOS can list the app as allowed and still refuse the capture (another build of it was granted).
      if (/capture constraints|NotAllowed|Permission denied/i.test(message)) {
        setPermissions((now) => ({ ...now, screen: false }));
        setPhase('permission');
        return;
      }
      setNotice({ kind: 'error', message });
      setPhase('ready');
    }
  }, [locale, onEvent, readPermissions]);

  /** Opens the macOS grant guide; the call starts by itself once both are granted. */
  const grant = useCallback(async () => {
    await (window as HudWindow).claudeSessions?.permissionFlow?.ensure();
  }, []);

  const missing = phase === 'permission' && !(permissions.accessibility && permissions.screen);
  useEffect(() => {
    if (!missing) return undefined;
    const timer = window.setInterval(() => {
      void readPermissions().then((now) => { if (now?.accessibility && now.screen) void start(); });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [missing, readPermissions, start]);

  const signedIn = account?.signedIn === true;
  useEffect(() => {
    if (phase !== 'ready' || !signedIn || autoStarted.current) return;
    autoStarted.current = true;
    void start();
  }, [phase, signedIn, start]);

  const stop = useCallback(async () => {
    const current = call.current;
    call.current = null;
    setTool(null);
    setNotice(null);
    setPhase('ready');
    await current?.stop();
  }, []);

  /**
   * The way out of "a tool did not run". A call keeps the access it started with,
   * so it ends, full control is turned on, and a new one starts.
   */
  const allowControl = useCallback(async () => {
    const bridge = bridgeOf();
    if (!bridge) return;
    await stop();
    setPhase('connecting');
    setAutoApprove(true);
    const reply = await bridge.enable(true).catch((error) => ({ ok: false as const, error: errorText(error) }));
    if (reply.ok) return start();
    setNotice({ kind: 'error', message: reply.error });
    setPhase('ready');
    await refreshStatus();
  }, [stop, start, refreshStatus]);

  return { phase, tool, notice, autoApprove, configureAutoApprove, blockCortex, configureBlockCortex, allowControl, account, permissions, refreshStatus, enable, disable, start, stop, grant };
}

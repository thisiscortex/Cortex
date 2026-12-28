'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WINDOWS_INBOUND_ENABLE_DISCLOSURE } from '@/lib/local-concierge/inbound/windows/disclosure';

const UI_HEADERS = { 'x-cortex-local-concierge-ui': '1' };
const IPHONE_CONFIRMED_KEY = 'cortex.callAssistant.iphoneCallsConfirmed';
const POLL_MS = 3_000;

export type CallPlatform = 'mac' | 'windows';

export interface CallAssistantSetup {
  platform: CallPlatform;
  installed: boolean;
  driversReady: boolean;
  restartRequired: boolean;
  rebootRequired: boolean;
  accessibility: boolean;
  microphone: boolean;
  iphoneConfirmed: boolean;
  phoneLinkReady: boolean;
  armed: boolean;
  activeCall: boolean;
}

interface DesktopBridge {
  permissionFlow?: {
    ensure(target?: 'accessibility'): Promise<unknown>;
    status?(): Promise<{ accessibility: boolean; microphone: boolean } | null>;
  };
  ensureMicrophone?(): Promise<unknown>;
}

const bridge = (): DesktopBridge | undefined => (window as { claudeSessions?: DesktopBridge }).claudeSessions;

function currentPlatform(): CallPlatform | null {
  if (typeof window === 'undefined') return null;
  if (/Windows/i.test(window.navigator.userAgent)) return 'windows';
  return /Mac/i.test(window.navigator.userAgent) ? 'mac' : null;
}

async function json(url: string, init?: RequestInit): Promise<Record<string, any> | null> {
  try {
    const response = await fetch(url, { cache: 'no-store', ...init });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function load(platform: CallPlatform): Promise<CallAssistantSetup> {
  const settings = await json('/api/settings');
  const installed = settings?.installedProducts?.['call-assistant'] === true;
  const base = platform === 'mac' ? '/api/local-concierge/inbound' : '/api/local-concierge/inbound/windows';
  const [op, inbound, grants] = await Promise.all([
    installed ? json('/api/appstore/install?productId=call-assistant') : null,
    installed ? json(`${base}/state`, { headers: UI_HEADERS }) : null,
    bridge()?.permissionFlow?.status?.().catch(() => null) ?? null,
  ]);
  const mac = inbound?.inbound;
  return {
    platform,
    installed,
    driversReady: op?.dependencies?.ready === true,
    restartRequired: op?.restartRequired !== false,
    rebootRequired: op?.windowsReboot?.required !== false,
    accessibility: grants?.accessibility === true,
    microphone: grants?.microphone === true,
    iphoneConfirmed: window.localStorage.getItem(IPHONE_CONFIRMED_KEY) === '1',
    phoneLinkReady: inbound?.readiness === 'ready',
    armed: platform === 'mac' ? mac?.armed === true : inbound?.enabled === true,
    activeCall: platform === 'mac' ? mac?.session?.status === 'connected' : inbound?.activeCall === true,
  };
}

export function useCallAssistantSetup(macDisclosure: string) {
  const [setup, setSetup] = useState<CallAssistantSetup | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    const platform = currentPlatform();
    if (!platform) return;
    const next = await load(platform);
    if (alive.current) setSetup(next);
  }, []);

  useEffect(() => {
    alive.current = true;
    let timer: number;
    const poll = async () => {
      await refresh();
      if (alive.current) timer = window.setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { alive.current = false; window.clearTimeout(timer); };
  }, [refresh]);

  const toggle = async () => {
    if (!setup || saving) return;
    const windows = setup.platform === 'windows';
    if (!setup.armed && !window.confirm(windows ? WINDOWS_INBOUND_ENABLE_DISCLOSURE : macDisclosure)) return;
    const path = windows
      ? `/api/local-concierge/inbound/windows/${setup.armed ? 'disable' : 'enable'}`
      : `/api/local-concierge/inbound/${setup.armed ? 'disarm' : 'arm'}`;
    setSaving(true);
    const result = await json(path, {
      method: 'POST', headers: { ...UI_HEADERS, 'content-type': 'application/json' }, body: '{}',
    });
    await refresh();
    if (alive.current) { setFailed(!result); setSaving(false); }
  };

  const grantAccessibility = () => void bridge()?.permissionFlow?.ensure('accessibility');
  const grantMicrophone = () => void bridge()?.ensureMicrophone?.().then(refresh);
  const confirmIphone = () => {
    window.localStorage.setItem(IPHONE_CONFIRMED_KEY, '1');
    void refresh();
  };
  return { setup, saving, failed, refresh, toggle, grantAccessibility, grantMicrophone, confirmIphone };
}

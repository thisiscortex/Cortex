'use client';

// Builder Pass state: read it (the server, /api/builder/pass, asks thisiscortex
// whether the saved key is valid) and start a purchase.

import { useCallback, useEffect, useState } from 'react';
import { builderApi } from '../builderApi';

// Window events between the pass UI and BuilderPassHost, which owns the checkout
// dialog: buying a Builder Pass, offering one (a blocked Builder open), and the
// status a completed purchase announces.
export const BUILDER_PASS_CHECKOUT_EVENT = 'cortex:builder-pass-checkout';
export const BUILDER_PASS_RESTORE_EVENT = 'cortex:builder-pass-restore';
export const BUILDER_PASS_OFFER_EVENT = 'cortex:builder-pass-offer';
export const BUILDER_PASS_CHANGED_EVENT = 'cortex:builder-pass-changed';

export interface BuilderPassStatus {
  active: boolean;
  hasKey: boolean;
  maskedKey: string | null;
  checkedAt: string;
  authoritative: boolean;
  error?: string;
}

// Every place that shows the pass (the chat's project bar, Builder's title
// bar) holds its own copy of the status, so a change in one is announced to the
// others — across windows too, since Builder can open in a window of its own.
const CHANNEL = 'cortex-builder-pass';
const listeners = new Set<(status: BuilderPassStatus) => void>();
let channel: BroadcastChannel | null = null;

function passChannel(): BroadcastChannel | null {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<BuilderPassStatus>) => {
    for (const listener of listeners) listener(event.data);
  };
  return channel;
}

function announce(status: BuilderPassStatus) {
  for (const listener of listeners) listener(status);
  passChannel()?.postMessage(status);
}

export function useBuilderPass() {
  const [status, setStatus] = useState<BuilderPassStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (request: () => Promise<BuilderPassStatus>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await request();
      setStatus(next);
      announce(next);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(
    (force = false) => run(() => builderApi<BuilderPassStatus>(`pass${force ? '?refresh=1' : ''}`)),
    [run],
  );

  useEffect(() => { void refresh(); }, [refresh]);

  // A key entered in Builder (another window) unlocks the chat bar once the user comes back.
  useEffect(() => {
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  useEffect(() => {
    passChannel();
    listeners.add(setStatus);
    return () => { listeners.delete(setStatus); };
  }, []);

  // Buying happens in BuilderPassHost's checkout dialog, which announces the result.
  const buy = useCallback(() => {
    window.dispatchEvent(new Event(BUILDER_PASS_CHECKOUT_EVENT));
  }, []);

  useEffect(() => {
    const onChanged = (event: Event) => {
      const next = (event as CustomEvent<BuilderPassStatus>).detail;
      if (next) { setStatus(next); announce(next); }
    };
    window.addEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
  }, []);

  return { status, busy, error, refresh, buy };
}

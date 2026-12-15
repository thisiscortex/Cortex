'use client';

// Developer ID signing readiness for a mini app release: the same state and
// file choices as Cortex's Set up release (/api/builder/signing). The notary.env
// and API key are picked with Cortex's native file dialog and copied by the
// server; readiness is re-read afterwards either way.

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SigningControl } from '../BuildOptions';
import type { BuilderSigning } from '../types';

const UI_HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };

async function signingRequest(init?: RequestInit): Promise<BuilderSigning> {
  const res = await fetch('/api/builder/signing', { ...init, headers: UI_HEADERS, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`);
  return body.signing as BuilderSigning;
}

/** `active` is true while the Set up release step is open. `stored` is the choice made last time. */
export function useMiniAppSigning(active: boolean, stored: boolean | null, signed: boolean, setSignedAutomatically: (value: boolean) => void, choose: (value: boolean) => void, onOpenUrl: (url: string) => void): { signing: BuilderSigning | null; control: SigningControl; error: string | null } {
  const ui = useTranslations('interfaceLabels');
  const [signing, setSigning] = useState<BuilderSigning | null>(null);
  const [error, setError] = useState<string | null>(null);
  const defaulted = useRef(false);

  const load = useCallback(async () => {
    try { setSigning(await signingRequest()); } catch { setSigning(null); }
  }, []);
  useEffect(() => { if (active) void load(); }, [active, load]);

  // Everything needed to sign is in place: sign, unless it was turned off last time.
  useEffect(() => {
    if (signing?.ready && !defaulted.current) {
      defaulted.current = true;
      setSignedAutomatically(stored ?? true);
    }
    if (signing && !signing.ready && signed) setSignedAutomatically(false);
  }, [signing, signed, stored, setSignedAutomatically]);

  const change = useCallback(async (body: Record<string, unknown>) => {
    setError(null);
    try { setSigning(await signingRequest({ method: 'POST', body: JSON.stringify(body) })); } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    void load();
  }, [load]);

  const pick = useCallback(async (kind: 'notaryEnv' | 'authKey') => {
    const picked = await window.claudeSessions?.showOpenFileDialog?.(kind === 'notaryEnv'
      ? { title: ui('chooseNotaryEnv'), filters: [{ name: 'notary.env', extensions: ['env'] }, { name: ui('allFiles'), extensions: ['*'] }] }
      : { title: ui('chooseSigningKey'), filters: [{ name: ui('apiKey'), extensions: ['p8'] }, { name: ui('allFiles'), extensions: ['*'] }] });
    if (picked) await change({ action: 'select', [kind]: picked });
  }, [ui, change]);

  const control: SigningControl = {
    supported: signing?.supported !== false,
    state: signing,
    on: signed,
    choose,
    onChooseNotaryEnv: () => { void pick('notaryEnv'); },
    onChooseAuthKey: () => { void pick('authKey'); },
    onClear: (kind) => { void change({ action: 'clear', kind }); },
    onRecheck: () => { void load(); },
    onOpenUrl,
  };
  return { signing, control, error };
}

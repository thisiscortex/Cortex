'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { subscribeSessionRuntime } from '../session-workspace/sessionRuntimePoller';
import type { DesktopRuntime } from '@/lib/external-session/types';
import { getDesktopSessionUiBridge } from '@/lib/external-session/desktop-ui-bridge';

// The desktop-runtime probe is the costliest session poll; actions refresh the
// view directly, so observation does not need the transcript's 1 s cadence.
const RUNTIME_POLL_MS = 2_000;

interface View { available: boolean; runtime: DesktopRuntime | null }
export function useClaudeDesktopRuntime(target: { slug: string; sessionId: string } | null) {
  const t = useTranslations('externalSession');
  const url = target ? `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}/external-runtime?provider=claude` : null;
  const [storedView, setStoredView] = useState<{ url: string; view: View } | null>(null);
  const view = storedView && storedView.url === url ? storedView.view : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const alive = useRef(true);
  const request = useRef<AbortController | null>(null);
  const connecting = useRef(false);
  const acting = useRef(false);
  const viewRef = useRef(view); viewRef.current = view;
  useEffect(() => {
    alive.current = true;
    connecting.current = false;
    acting.current = false;
    setError(null); setBusy(false);
    if (!url) return;
    const apply = (next: View) => setStoredView(previous => previous?.url === url
      && previous.view.available === next.available && previous.view.runtime?.revision === next.runtime?.revision ? previous : { url, view: next });
    const unsubscribe = subscribeSessionRuntime(url, RUNTIME_POLL_MS, () => {
      const captured = sequence.current;
      return data => {
        if (!alive.current || captured !== sequence.current || typeof data.available !== 'boolean') return;
        const next = data as unknown as View;
        apply(next);
        if (next.available && !next.runtime && !connecting.current) {
          connecting.current = true;
          const controller = new AbortController(); request.current = controller;
          void fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
            body: JSON.stringify({ action: 'connect' }) }).then(response => response.ok ? response.json() : null).then(value => {
              if (alive.current && captured === sequence.current && value && typeof value.available === 'boolean') apply(value);
            }).catch(() => undefined).finally(() => {
              if (captured === sequence.current) connecting.current = false;
              if (request.current === controller) request.current = null;
            });
        }
        if (next.runtime?.phase === 'idle') setError(null);
      };
    }, { notifyOnValidation: true });
    return () => { alive.current = false; sequence.current++; request.current?.abort(); unsubscribe(); };
  }, [url]);
  const act = useCallback(async (action: string, expectedControlId?: string) => {
    if (!url || acting.current) return;
    acting.current = true;
    const captured = ++sequence.current;
    const controller = new AbortController(); request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    setBusy(true); setError(null);
    try {
      const bridge = getDesktopSessionUiBridge();
      if (!bridge || !target) throw new Error('desktop_required');
      const response = await bridge.act({ ...target, action, ...(['stop', 'deny', 'allow', 'allow_always'].includes(action)
        ? { controlId: expectedControlId ?? viewRef.current?.runtime?.controlId ?? undefined } : {}) });
      if (!response.ok) throw new Error(response.error || 'unavailable');
      const data = response.result as View & { confirmed?: boolean };
      if (alive.current && captured === sequence.current && typeof data.available === 'boolean') setStoredView({ url, view: data });
      if (alive.current && captured === sequence.current && data.confirmed === false) setError(t('unconfirmed'));
    } catch {
      if (alive.current && captured === sequence.current) setError(t('actionFailed'));
    } finally {
      window.clearTimeout(timeout);
      if (alive.current && captured === sequence.current) setBusy(false);
      if (captured === sequence.current) acting.current = false;
      if (request.current === controller) request.current = null;
    }
  }, [t, url, target?.slug, target?.sessionId]);
  return { view, busy, error, act };
}

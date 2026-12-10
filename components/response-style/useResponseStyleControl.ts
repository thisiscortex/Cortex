'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import type {
  ResponseStyleDefinition,
  ResponseStyleProviderStatus,
  ResponseStyleResolution,
  ResponseStyleSettings,
} from '@/lib/response-style/types';

type GlobalResponseStylePayload = {
  settings: ResponseStyleSettings;
  styles: ResponseStyleDefinition[];
  providers: ResponseStyleProviderStatus[];
};

type SessionResponseStylePayload = Pick<ResponseStyleResolution, 'effectiveStyle' | 'override'> & {
  providerStatus: ResponseStyleProviderStatus;
};

export type ResponseStyleSession = {
  slug: string;
  sessionId: string;
};

export function useResponseStyleControl({
  provider,
  session,
  refreshKey,
}: {
  provider: EngineKind;
  session: ResponseStyleSession | null;
  refreshKey?: string;
}) {
  const [global, setGlobal] = useState<GlobalResponseStylePayload | null>(null);
  const [resolution, setResolution] = useState<SessionResponseStylePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSequenceRef = useRef(0);
  const slug = session?.slug ?? null;
  const sessionId = session?.sessionId ?? null;
  const ownerKey = `${provider}\u0000${slug ?? ''}\u0000${sessionId ?? ''}`;
  const ownerKeyRef = useRef(ownerKey);
  ownerKeyRef.current = ownerKey;

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const requestSequence = ++requestSequenceRef.current;
    const globalResponse = await fetch('/api/response-styles/settings', { cache: 'no-store', signal });
    const globalPayload = await globalResponse.json().catch(() => ({}));
    if (!globalResponse.ok) throw new Error(typeof globalPayload.error === 'string' ? globalPayload.error : 'Could not load response styles.');
    if (signal?.aborted || requestSequence !== requestSequenceRef.current) return;
    const parsedGlobal = globalPayload as GlobalResponseStylePayload;
    setGlobal(parsedGlobal);

    if (!slug || !sessionId) {
      const providerStatus = parsedGlobal.providers.find((entry) => entry.id === provider);
      const defaultStyle = parsedGlobal.styles.find((entry) => (
        entry.appId === parsedGlobal.settings.defaultStyle?.appId
        && entry.id === parsedGlobal.settings.defaultStyle?.styleId
      )) ?? null;
      setResolution({
        override: 'inherit',
        effectiveStyle: providerStatus?.supported && parsedGlobal.settings.enabled ? defaultStyle : null,
        providerStatus: providerStatus ?? { id: provider, name: provider, supported: false, reason: 'Response styles are unavailable for this provider.' },
      });
      return;
    }

    const sessionResponse = await fetch(`/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/response-style?provider=${encodeURIComponent(provider)}`, {
      cache: 'no-store',
      signal,
    });
    const sessionPayload = await sessionResponse.json().catch(() => ({}));
    if (!sessionResponse.ok) throw new Error(typeof sessionPayload.error === 'string' ? sessionPayload.error : 'Could not load this conversation’s response style.');
    if (signal?.aborted || requestSequence !== requestSequenceRef.current) return;
    setResolution(sessionPayload as SessionResponseStylePayload);
  }, [provider, sessionId, slug]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void refresh(controller.signal)
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : 'Could not load response styles.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh, refreshKey]);

  useEffect(() => {
    const refreshAfterExternalChange = () => {
      if (document.visibilityState === 'hidden') return;
      void refresh().catch(() => undefined);
    };
    window.addEventListener('focus', refreshAfterExternalChange);
    document.addEventListener('visibilitychange', refreshAfterExternalChange);
    return () => {
      window.removeEventListener('focus', refreshAfterExternalChange);
      document.removeEventListener('visibilitychange', refreshAfterExternalChange);
    };
  }, [refresh]);

  const updateSession = useCallback(async (override: SessionResponseStylePayload['override']) => {
    if (!slug || !sessionId) return;
    const mutationOwner = ownerKey;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/response-style?provider=${encodeURIComponent(provider)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-cortex-response-style': '1' },
        body: JSON.stringify({ override }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Could not update this conversation’s response style.');
      if (ownerKeyRef.current !== mutationOwner) return;
      await refresh();
    } catch (cause) {
      if (ownerKeyRef.current !== mutationOwner) return;
      setError(cause instanceof Error ? cause.message : 'Could not update this conversation’s response style.');
    } finally {
      if (ownerKeyRef.current === mutationOwner) setSaving(false);
    }
  }, [ownerKey, provider, refresh, sessionId, slug]);

  const updateGlobal = useCallback(async (style: ResponseStyleDefinition | null) => {
    const mutationOwner = ownerKey;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/response-styles/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-cortex-response-style': '1' },
        body: JSON.stringify({ style: style ? { appId: style.appId, styleId: style.id } : null }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Could not update the Cortex default.');
      if (ownerKeyRef.current !== mutationOwner) return;
      await refresh();
    } catch (cause) {
      if (ownerKeyRef.current !== mutationOwner) return;
      setError(cause instanceof Error ? cause.message : 'Could not update the Cortex default.');
    } finally {
      if (ownerKeyRef.current === mutationOwner) setSaving(false);
    }
  }, [ownerKey, refresh]);

  const selectedDefault = useMemo(
    () => global?.styles.find((entry) => entry.appId === global.settings.defaultStyle?.appId && entry.id === global.settings.defaultStyle?.styleId) ?? null,
    [global],
  );

  return {
    error,
    global,
    loading,
    resolution,
    refresh,
    saving,
    selectedDefault,
    updateGlobal,
    updateSession,
  };
}

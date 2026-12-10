'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSession } from '@/lib/types';
import type { SessionCatalogRow } from '@/lib/session-catalog/types';
import type { Provider } from '../types';

export interface SessionPinRef {
  slug: string;
  sessionId: string;
}

export interface SessionPinsState {
  pins: readonly SessionPinRef[];
  resolvedSessions: ReadonlyMap<string, ResolvedPinnedSession>;
  isPinned: (slug: string, sessionId: string) => boolean;
  setPinned: (slug: string, sessionId: string, pinned: boolean) => void;
  discardDeletedSession: (slug: string, sessionId: string) => void;
  /** Move `pin` before `before`, or to the end when `before` is null. */
  movePin: (pin: SessionPinRef, before: SessionPinRef | null) => void;
}

export interface ResolvedPinnedSession {
  session: ProjectSession;
  projectLabel: string;
}

const pinId = (slug: string, sessionId: string) => `${slug}\0${sessionId}`;

function validResolvedRow(value: unknown, provider: Provider): value is SessionCatalogRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<SessionCatalogRow>;
  return row.provider === provider && typeof row.slug === 'string' && typeof row.sessionId === 'string'
    && typeof row.projectLabel === 'string' && typeof row.title === 'string' && Number.isFinite(row.updatedAt);
}

function resolvedSession(row: SessionCatalogRow): ResolvedPinnedSession {
  return {
    projectLabel: row.projectLabel,
    session: {
      sessionId: row.sessionId,
      title: row.title,
      ...(row.derivedTitle ? { derivedTitle: row.derivedTitle } : {}),
      mtime: row.updatedAt,
      ...(row.contactName ? { contactName: row.contactName } : {}),
    },
  };
}

function reorder(pins: readonly SessionPinRef[], pin: SessionPinRef, before: SessionPinRef | null): SessionPinRef[] {
  const moving = pinId(pin.slug, pin.sessionId);
  const rest = pins.filter((candidate) => pinId(candidate.slug, candidate.sessionId) !== moving);
  const index = before ? rest.findIndex((candidate) => pinId(candidate.slug, candidate.sessionId) === pinId(before.slug, before.sessionId)) : -1;
  rest.splice(index < 0 ? rest.length : index, 0, pin);
  return rest;
}

async function putPins(body: Record<string, unknown>, signal?: AbortSignal): Promise<SessionPinRef[]> {
  const response = await fetch('/api/session-pins', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.pins)) throw new Error(data.error || 'Could not update pinned sessions.');
  return data.pins;
}

/**
 * Per-provider pinned sessions (Codex-style ordered list persisted in
 * `session-pins.json`). Mutations apply optimistically and roll back to the
 * server's list when the write fails.
 */
export function useSessionPins(provider: Provider, enabled: boolean, errorMessage: string, refreshKey?: string | null): SessionPinsState {
  const [pins, setPins] = useState<readonly SessionPinRef[]>([]);
  const [resolvedSessions, setResolvedSessions] = useState<ReadonlyMap<string, ResolvedPinnedSession>>(new Map());
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const lifecycleEpochRef = useRef(0);
  const reloadEpochRef = useRef(0);
  const resolveEpochRef = useRef(0);
  const resolveControllerRef = useRef<AbortController | null>(null);
  const mutationEpochRef = useRef(0);
  const mutationTailRef = useRef<Promise<void>>(Promise.resolve());
  const mutationControllerRef = useRef<AbortController | null>(null);

  const publishPins = useCallback((next: readonly SessionPinRef[]) => {
    pinsRef.current = next;
    setPins(next);
  }, []);

  const resolve = useCallback(async (nextPins: readonly SessionPinRef[], signal?: AbortSignal) => {
    const lifecycle = lifecycleEpochRef.current;
    const request = ++resolveEpochRef.current;
    resolveControllerRef.current?.abort();
    if (!nextPins.length) {
      resolveControllerRef.current = null;
      setResolvedSessions(new Map());
      return;
    }
    const controller = new AbortController();
    resolveControllerRef.current = controller;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetch('/api/session-catalog/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, refs: nextPins }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null) as unknown;
      const rows = data && typeof data === 'object' && !Array.isArray(data) && Array.isArray((data as { rows?: unknown }).rows)
        ? (data as { rows: unknown[] }).rows : null;
      if (!response.ok || !rows || controller.signal.aborted || lifecycle !== lifecycleEpochRef.current
        || request !== resolveEpochRef.current) return;
      const next = new Map<string, ResolvedPinnedSession>();
      for (const row of rows) {
        if (validResolvedRow(row, provider)) next.set(pinId(row.slug, row.sessionId), resolvedSession(row));
      }
      setResolvedSessions(next);
    } catch {
      // The ordinary project page can still satisfy recent pins.
    } finally {
      signal?.removeEventListener('abort', abort);
      if (resolveControllerRef.current === controller) resolveControllerRef.current = null;
    }
  }, [provider]);

  const reload = useCallback(async (signal?: AbortSignal) => {
    const lifecycle = lifecycleEpochRef.current;
    const request = ++reloadEpochRef.current;
    try {
      const response = await fetch(`/api/session-pins?provider=${encodeURIComponent(provider)}`, { signal });
      const data = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(data.pins) && !signal?.aborted
        && lifecycle === lifecycleEpochRef.current && request === reloadEpochRef.current) {
        publishPins(data.pins);
        void resolve(data.pins, signal);
      }
    } catch {
      // Pins are optional sidebar state; an unreadable list shows no pinned section.
    }
  }, [provider, publishPins, resolve]);

  useEffect(() => {
    lifecycleEpochRef.current += 1;
    reloadEpochRef.current += 1;
    resolveEpochRef.current += 1;
    mutationEpochRef.current += 1;
    resolveControllerRef.current?.abort();
    mutationControllerRef.current?.abort();
    mutationTailRef.current = Promise.resolve();
    publishPins([]);
    setResolvedSessions(new Map());
    return () => {
      lifecycleEpochRef.current += 1;
      reloadEpochRef.current += 1;
      resolveEpochRef.current += 1;
      mutationEpochRef.current += 1;
      resolveControllerRef.current?.abort();
      mutationControllerRef.current?.abort();
    };
  }, [enabled, provider, publishPins]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [enabled, refreshKey, reload]);

  const commit = useCallback((optimistic: SessionPinRef[], body: Record<string, unknown>) => {
    publishPins(optimistic);
    reloadEpochRef.current += 1;
    const lifecycle = lifecycleEpochRef.current;
    const mutation = ++mutationEpochRef.current;
    const run = mutationTailRef.current.catch(() => undefined).then(async () => {
      if (lifecycle !== lifecycleEpochRef.current) return;
      const controller = new AbortController();
      mutationControllerRef.current = controller;
      try {
        const next = await putPins({ provider, ...body }, controller.signal);
        if (controller.signal.aborted || lifecycle !== lifecycleEpochRef.current) return;
        if (mutation === mutationEpochRef.current) {
          publishPins(next);
          void resolve(next);
        }
      } catch (error) {
        if (controller.signal.aborted || lifecycle !== lifecycleEpochRef.current) return;
        if (mutation === mutationEpochRef.current) await reload();
        window.alert(error instanceof Error && error.message ? error.message : errorMessage);
      } finally {
        if (mutationControllerRef.current === controller) mutationControllerRef.current = null;
      }
    });
    mutationTailRef.current = run;
  }, [errorMessage, provider, publishPins, reload, resolve]);

  const setPinned = useCallback((slug: string, sessionId: string, pinned: boolean) => {
    const current = pinsRef.current;
    const without = current.filter((pin) => pinId(pin.slug, pin.sessionId) !== pinId(slug, sessionId));
    commit(pinned ? [...without, { slug, sessionId }] : without, { slug, sessionId, pinned });
  }, [commit]);

  const discardDeletedSession = useCallback((slug: string, sessionId: string) => {
    const deletedId = pinId(slug, sessionId);
    reloadEpochRef.current += 1;
    resolveEpochRef.current += 1;
    resolveControllerRef.current?.abort();
    const nextPins = pinsRef.current.filter((pin) => pinId(pin.slug, pin.sessionId) !== deletedId);
    if (nextPins.length !== pinsRef.current.length) publishPins(nextPins);
    setResolvedSessions((current) => {
      if (!current.has(deletedId)) return current;
      const next = new Map(current);
      next.delete(deletedId);
      return next;
    });
  }, [publishPins]);

  const movePin = useCallback((pin: SessionPinRef, before: SessionPinRef | null) => {
    if (before && pinId(pin.slug, pin.sessionId) === pinId(before.slug, before.sessionId)) return;
    commit(reorder(pinsRef.current, pin, before), { slug: pin.slug, sessionId: pin.sessionId, before });
  }, [commit]);

  const pinnedIds = useMemo(() => new Set(pins.map((pin) => pinId(pin.slug, pin.sessionId))), [pins]);
  const isPinned = useCallback((slug: string, sessionId: string) => pinnedIds.has(pinId(slug, sessionId)), [pinnedIds]);

  return { pins, resolvedSessions, isPinned, setPinned, discardDeletedSession, movePin };
}

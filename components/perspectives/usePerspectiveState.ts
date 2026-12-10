'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import type { PerspectiveManifest, PerspectiveRef, PerspectiveSummary, YoutubeChannelScan, YoutubeSourceResolution } from '@/lib/perspectives/types';
import {
  movePinnedPerspective,
  pinnedPerspectives,
  readPinnedPerspectiveIds,
  readPerspectiveLibraryView,
  type PerspectiveLibraryView,
} from './preferences';
import type { PerspectiveTimelineEntry } from './avatarTimeline';
import { useBrainBuilds } from './useBrainBuilds';

export interface PerspectiveTarget {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

const JSON_HEADERS = { 'Content-Type': 'application/json', 'x-cortex-perspective': '1' };

async function json(response: Response) {
  return response.json().catch(() => ({}));
}

export function usePerspectiveState(target: PerspectiveTarget | null) {
  const refreshGeneration = useRef(0);
  const preferenceMutation = useRef(false);
  const [perspectives, setPerspectives] = useState<PerspectiveSummary[]>([]);
  const [active, setActive] = useState<PerspectiveManifest | null>(null);
  const [timeline, setTimeline] = useState<PerspectiveTimelineEntry[]>([]);
  const [loading, setLoading] = useState(!!target);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [libraryView, setLibraryViewState] = useState<PerspectiveLibraryView>('list');

  const sessionUrl = target
    ? `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}/perspective?provider=${encodeURIComponent(target.provider)}`
    : null;

  const sessionUrlRef = useRef(sessionUrl);
  sessionUrlRef.current = sessionUrl;

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!sessionUrl) {
      setPerspectives([]);
      setActive(null);
      setTimeline([]);
      setLoading(false);
      return;
    }
    const generation = ++refreshGeneration.current;
    const [libraryResponse, sessionResponse, preferencesResponse] = await Promise.all([
      fetch('/api/perspectives', { cache: 'no-store', signal }),
      fetch(sessionUrl, { cache: 'no-store', signal }),
      fetch('/api/perspectives/preferences', { cache: 'no-store', signal }),
    ]);
    const library = await json(libraryResponse);
    const session = await json(sessionResponse);
    if (!libraryResponse.ok) throw new Error(library.error || 'Could not load Brains.');
    if (!sessionResponse.ok) throw new Error(session.error || 'Could not load this conversation’s Brain.');
    if (!preferencesResponse.ok) throw new Error('Could not load Brain preferences.');
    let preferences = await json(preferencesResponse);
    if (!preferences.initialized) {
      const legacyIds = readPinnedPerspectiveIds();
      const migration = await fetch('/api/perspectives/preferences', {
        method: 'PUT', headers: JSON_HEADERS, signal,
        body: JSON.stringify({ migrateOnly: true, ...(legacyIds === null ? {} : { pinnedIds: legacyIds }), view: readPerspectiveLibraryView() }),
      });
      preferences = await json(migration);
      if (!migration.ok) throw new Error(preferences.error || 'Could not migrate Brain preferences.');
    }
    if (signal?.aborted || sessionUrlRef.current !== sessionUrl || preferenceMutation.current || generation !== refreshGeneration.current) return;
    setPinnedIds(preferences.pinnedIds);
    setLibraryViewState(preferences.view);
    setPerspectives(Array.isArray(library.perspectives) ? library.perspectives : []);
    setActive(session.perspective || null);
    setTimeline(Array.isArray(session.timeline) ? session.timeline : []);
  }, [sessionUrl]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(!!target);
    setSaving(preferenceMutation.current);
    setError(null);
    setActive(null);
    setTimeline([]);
    void refresh(controller.signal).catch((cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load Brains.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => { controller.abort(); ++refreshGeneration.current; };
  }, [refresh, sessionUrl]);

  // Read back MCP changes, including library and active-session selection.
  useEffect(() => {
    const controller = new AbortController();
    let refreshing = false;
    const timer = window.setInterval(() => {
      if (!refreshing && !saving && !preferenceMutation.current && document.visibilityState !== 'hidden') {
        refreshing = true;
        void refresh(controller.signal).catch((cause) => {
          if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not refresh Brains.');
        }).finally(() => { refreshing = false; });
      }
    }, 3000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [refresh, saving]);

  const beginPreferenceMutation = useCallback(() => {
    if (preferenceMutation.current) return false;
    preferenceMutation.current = true;
    ++refreshGeneration.current;
    setSaving(true);
    return true;
  }, []);
  const endPreferenceMutation = useCallback(() => {
    preferenceMutation.current = false;
    setSaving(false);
  }, []);

  const updatePreferences = useCallback(async (patch: { pinnedIds?: string[]; view?: PerspectiveLibraryView }, alreadyLocked = false) => {
    if (!alreadyLocked && !beginPreferenceMutation()) return;
    try {
      const response = await fetch('/api/perspectives/preferences', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(patch) });
      const preferences = await json(response);
      if (!response.ok) throw new Error(preferences.error || 'Could not save Brain preferences.');
      setPinnedIds(preferences.pinnedIds);
      setLibraryViewState(preferences.view);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save Brain preferences.');
      throw cause;
    } finally {
      if (!alreadyLocked) endPreferenceMutation();
    }
  }, [beginPreferenceMutation, endPreferenceMutation]);

  const setLibraryView = useCallback((view: PerspectiveLibraryView) => {
    void updatePreferences({ view }).catch(() => {});
  }, [updatePreferences]);

  const select = useCallback(async (ref: PerspectiveRef | null, alreadyLocked = false) => {
    if (!sessionUrl || (preferenceMutation.current && !alreadyLocked)) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(sessionUrl, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ ref }) });
      const body = await json(response);
      if (!response.ok) throw new Error(body.error || 'Could not select this Brain.');
      if (sessionUrlRef.current !== sessionUrl) return;
      setActive(body.perspective || null);
      setTimeline(Array.isArray(body.timeline) ? body.timeline : []);
      await refresh();
    } catch (cause) {
      if (sessionUrlRef.current === sessionUrl) setError(cause instanceof Error ? cause.message : 'Could not select this Brain.');
      throw cause;
    } finally {
      if (!alreadyLocked && sessionUrlRef.current === sessionUrl) setSaving(false);
    }
  }, [refresh, sessionUrl]);

  const scanYoutube = useCallback(async (channelUrl: string, signal?: AbortSignal): Promise<YoutubeChannelScan> => {
    const response = await fetch('/api/perspectives/youtube/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channelUrl }), signal });
    const body = await json(response);
    if (!response.ok) throw new Error(body.error || 'Could not scan this YouTube channel.');
    return body as YoutubeChannelScan;
  }, []);

  const resolveYoutube = useCallback(async (url: string, signal?: AbortSignal): Promise<YoutubeSourceResolution> => {
    const response = await fetch('/api/perspectives/youtube/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }), signal });
    const body = await json(response);
    if (!response.ok) throw new Error(body.error || 'Could not read this YouTube source.');
    return body as YoutubeSourceResolution;
  }, []);

  const onCreated = useCallback(async (perspective: PerspectiveManifest) => {
    await refresh();
    await select({ id: perspective.id, revision: perspective.revision });
  }, [refresh, select]);
  const builds = useBrainBuilds(sessionUrl ? `${sessionUrl.split('?')[0]}/builds?${sessionUrl.split('?')[1]}` : null, onCreated, saving || preferenceMutation.current);
  const build = useCallback(async (body: Record<string, unknown>) => {
    if (preferenceMutation.current) throw new Error('A Brain preference change is still saving.');
    return builds.start(body);
  }, [builds.start]);

  const rebuild = useCallback(async (id: string, revision: number, sourceIds: string[]) => {
    if (preferenceMutation.current) throw new Error('A Brain preference change is still saving.');
    return builds.start({ action: 'rebuild', id, revision, sourceIds }, false);
  }, [builds.start]);

  const remove = useCallback(async (id: string) => {
    if (preferenceMutation.current) return;
    setSaving(true);
    setError(null);
    try {
      if (active?.id === id) await select(null);
      const response = await fetch(`/api/perspectives/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'x-cortex-perspective': '1' } });
      const body = await json(response);
      if (!response.ok) throw new Error(body.error || 'Could not delete this Brain.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete this Brain.');
      throw cause;
    } finally {
      setSaving(false);
    }
  }, [active?.id, refresh, select]);

  const updateAvatar = useCallback(async (id: string, file: File) => {
    if (preferenceMutation.current) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/perspectives/${encodeURIComponent(id)}/avatar`, {
        method: 'PUT',
        headers: { 'Content-Type': file.type, 'x-cortex-perspective': '1' },
        body: file,
      });
      const body = await json(response);
      if (!response.ok) throw new Error(body.error || 'Could not update this avatar.');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this avatar.');
      throw cause;
    } finally {
      setSaving(false);
    }
  }, [refresh]);

  const togglePin = useCallback(async (id: string) => {
    if (!beginPreferenceMutation()) return;
    try {
      if (pinnedIds.includes(id)) {
        if (active?.id === id) await select(null, true);
        await updatePreferences({ pinnedIds: pinnedIds.filter((pinnedId) => pinnedId !== id) }, true);
      } else {
        await updatePreferences({ pinnedIds: [...pinnedIds, id] }, true);
      }
    } finally {
      endPreferenceMutation();
    }
  }, [active?.id, pinnedIds, select, updatePreferences, beginPreferenceMutation, endPreferenceMutation]);

  const reorderPinned = useCallback((sourceId: string, targetId: string) => {
    void updatePreferences({ pinnedIds: movePinnedPerspective(pinnedIds, sourceId, targetId) }).catch(() => {});
  }, [pinnedIds, updatePreferences]);

  const visiblePerspectives = useMemo(() => pinnedPerspectives(perspectives, pinnedIds), [perspectives, pinnedIds]);

  return { active, build, rebuild, buildOperations: builds.operations, buildStatusError: builds.statusError, cancelBuild: builds.cancel, buildPending: builds.pending, error: error || builds.error, libraryView, loading, perspectives, pinnedIds, pinnedPerspectives: visiblePerspectives, refresh, remove, reorderPinned, saving, scanYoutube, resolveYoutube, select, setLibraryView, timeline, togglePin, updateAvatar };
}

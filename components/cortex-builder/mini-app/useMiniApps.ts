'use client';

// Owns the Mini app studio's sources and the selected one. A
// source is a new mini app (template + description), a project Builder
// generated, or any app installed with "Install as app". Generating creates
// the project folder, then the studio hands its prompt to a Cortex chat, which
// writes the source.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMiniAppAgentChanges } from '../../installed-apps/miniAppAgentEvents';
import type { MiniAppTemplateId } from './miniAppModel';

const UI_HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };

export interface MiniAppSummary {
  key: string;
  kind: 'generated' | 'installed';
  name: string;
  path: string;
  entry: string | null;
  idea: string;
  installedAppId: string | null;
  updatedAt: string;
}

/** An existing Cortex chat for a source, opened with the cortex:open-session event. */
export interface MiniAppChat {
  provider: string;
  slug: string;
  sessionId: string;
  title: string;
}

/** 'new' starts a new mini app; anything else is a source key. */
export type MiniAppSource = 'new' | string;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: UI_HEADERS, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`);
  return body as T;
}

/** `enabled` is false while Builder is closed, so nothing is fetched then. */
export function useMiniApps(enabled = true) {
  const [apps, setApps] = useState<MiniAppSummary[]>([]);
  /** True once the list has been read at least once. */
  const [loaded, setLoaded] = useState(false);
  const [source, setSource] = useState<MiniAppSource>('new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appsRef = useRef(apps);
  appsRef.current = apps;

  const refresh = useCallback(async () => {
    try {
      const { sources: next } = await request<{ sources: MiniAppSummary[] }>('/api/builder/miniapps');
      const known = appsRef.current;
      setApps(next);
      setLoaded(true);
      setSource((current) => {
        if (current === 'new' || next.some((app) => app.key === current)) return current;
        // Installing or uninstalling an app renames its key; it stays selected by folder.
        const folder = known.find((app) => app.key === current)?.path;
        return next.find((app) => app.path === folder)?.key ?? 'new';
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  // The chat writes the source while Builder is closed, so re-read the list
  // whenever Cortex regains focus.
  useEffect(() => {
    // A list read before Builder closed may lack apps made since, so it must not
    // count as loaded when Builder opens on an app (the badge and project bar do).
    if (!enabled) { setLoaded(false); return; }
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [enabled, refresh]);

  useMiniAppAgentChanges(() => { void refresh(); }, enabled);

  const selected = apps.find((app) => app.key === source) ?? null;
  /** Creates the app's folder and returns the first message for its chat. */
  const create = useCallback(async (template: MiniAppTemplateId, idea: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ source: MiniAppSummary; prompt: string }>('/api/builder/miniapps', {
        method: 'POST',
        body: JSON.stringify({ template, idea }),
      });
      setApps((current) => [result.source, ...current]);
      setSource(result.source.key);
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  /** The chat to resume for a source, or null to start a new one in its folder. */
  const resolveChat = useCallback(async (key: string) => {
    setBusy(true);
    setError(null);
    try {
      const { chat } = await request<{ chat: MiniAppChat | null }>(`/api/builder/miniapps/chat?key=${encodeURIComponent(key)}`);
      return chat;
    } catch {
      return null; // resuming is a convenience; a new chat still works
    } finally {
      setBusy(false);
    }
  }, []);

  return { apps, loaded, source, setSource, selected, busy, error, refresh, create, resolveChat };
}

export type MiniAppsState = ReturnType<typeof useMiniApps>;

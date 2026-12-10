'use client';

// The live state of every mini app Builder lists, plus the clicks that start and
// stop them. Hosted preview windows are asked of the preview bridge, installed
// apps (windows, background page, native development process) of the installed
// apps bridge. The caller sets the pace: quick while the list is open,
// slow while only the toolbar's count shows.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { installedAppsBridge } from '../installed-apps/bridge';
import type { InstalledAppRunState } from '../installed-apps/types';
import type { MiniAppSummary } from '../cortex-builder/mini-app/useMiniApps';
import { isMiniAppActive, miniAppRunRows, type MiniAppRunRowModel } from './miniAppRunModel';

export type MiniAppRunAction = 'preview' | 'open' | 'startDev' | 'restartDev' | 'stop' | 'uninstall';

interface Live {
  installed: InstalledAppRunState[];
  previews: ReadonlySet<string>;
}

const NOTHING: Live = { installed: [], previews: new Set() };

async function readLive(apps: MiniAppSummary[]): Promise<Live> {
  const bridge = typeof window === 'undefined' ? undefined : window.claudeSessions;
  const [installed, previews] = await Promise.all([
    installedAppsBridge()?.runStates().then((result) => result.apps) ?? Promise.resolve([]),
    Promise.all(apps.map(async (app) => {
      if (!app.entry || !bridge?.htmlPreviewStatus) return null;
      // One unreadable entry must not hide the state of every other app.
      try { return (await bridge.htmlPreviewStatus(app.entry)).open ? app.key : null; } catch { return null; }
    })),
  ]);
  return { installed, previews: new Set(previews.filter((key): key is string => key !== null)) };
}

/** True once the click uninstalled the app. */
async function perform(row: MiniAppRunRowModel, action: MiniAppRunAction, locale: string): Promise<boolean> {
  const preview = window.claudeSessions;
  const bridge = installedAppsBridge();
  const { entry, installedAppId: id } = row.app;
  if (action === 'preview') { if (entry) await preview?.openHtmlPreview?.(entry); return false; }
  if (action === 'stop') {
    if (row.surfaces.includes('preview') && entry) await preview?.closeHtmlPreview?.(entry);
    if (id && bridge) await bridge.closeRuns(id);
    return false;
  }
  if (!id || !bridge) return false;
  // The desktop app asks before it removes anything.
  if (action === 'uninstall') return !(await bridge.uninstall({ id, keepAudit: true })).cancelled;
  if (action === 'open') await bridge.open(id);
  if (action === 'startDev') await bridge.startDev(id, { locale });
  if (action === 'restartDev') await bridge.restartDev(id, { locale });
  return false;
}

export function useMiniAppRuns(apps: MiniAppSummary[], pollMs: number, onUninstalled?: () => Promise<void>) {
  const locale = useLocale();
  const uninstalled = useRef(onUninstalled);
  uninstalled.current = onUninstalled;
  const [live, setLive] = useState<Live>(NOTHING);
  /** Keys of the apps whose click is still waiting for its answer. */
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  /** A failed status read; the next good read clears it. A refused click stays until the next click. */
  const [readError, setReadError] = useState<string | null>(null);
  const appsRef = useRef(apps);
  appsRef.current = apps;
  // Only the newest read may land, so a slow poll cannot undo a click's result.
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const next = await readLive(appsRef.current);
      if (generation.current === current) { setLive(next); setReadError(null); }
    } catch (cause) {
      if (generation.current === current) setReadError(ipcErrorMessage(cause, 'Mini app status could not be read.'));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, pollMs);
    return () => window.clearInterval(timer);
  }, [apps, pollMs, refresh]);

  const rows = useMemo(() => miniAppRunRows(apps, live.installed, live.previews), [apps, live]);

  const run = useCallback(async (targets: MiniAppRunRowModel[], action: MiniAppRunAction) => {
    const keys = targets.map((row) => row.app.key);
    setError(null);
    setPending((current) => new Set([...current, ...keys]));
    const results = await Promise.allSettled(targets.map((row) => perform(row, action, locale)));
    const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failed) setError(ipcErrorMessage(failed.reason, 'The app did not respond.'));
    if (results.some((result) => result.status === 'fulfilled' && result.value)) await uninstalled.current?.();
    await refresh();
    setPending((current) => new Set([...current].filter((key) => !keys.includes(key))));
  }, [locale, refresh]);

  const act = useCallback((row: MiniAppRunRowModel, action: MiniAppRunAction) => run([row], action), [run]);
  const stopAll = useCallback(() => run(rows.filter(isMiniAppActive), 'stop'), [rows, run]);

  return {
    rows,
    activeCount: rows.filter(isMiniAppActive).length,
    pending,
    error: error || readError,
    /** False outside the desktop app, where nothing can be read or controlled. */
    available: typeof window !== 'undefined' && installedAppsBridge() !== null,
    act,
    stopAll,
  };
}

export type MiniAppRunsState = ReturnType<typeof useMiniAppRuns>;

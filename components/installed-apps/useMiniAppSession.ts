'use client';

// Everything a mini app session shows about its project, in one place, so the
// project bar under the composer (MiniAppSessionBar) and the status line under
// the session name (MiniAppStatusLine) read the same state: which HTML entry
// the session built and its run controller (the native Electron or Tauri
// process once the app is installed and prepared, else the hosted preview window).

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChatMessage } from '@/lib/types';
import { miniAppSessionTranscriptRevision, sessionMiniAppHtmlCandidates } from '@/lib/installed-apps/session-artifact';
import type { MiniAppRuntimeKind } from '@/lib/installed-apps/miniapp-manifest';
import type { ProjectRunController } from '../session-workspace/project-bar/projectRun';
import { installedAppsBridge } from './bridge';
import type { InstalledAppInspection, InstalledAppSourceContextValue } from './types';
import { useHostedPreviewRun } from './useHostedPreviewRun';
import { useNativeMiniAppRun } from './useNativeMiniAppRun';
import { inspectMiniAppSessionCandidates } from './inspectSessionCandidates';
import { useMiniAppAgentChanges } from './miniAppAgentEvents';

/** Dispatched on `window` after a mini app was installed or deleted. */
export const MINI_APPS_CHANGED_EVENT = 'cortex:mini-apps-changed';

export interface MiniAppSession {
  path: string;
  source: InstalledAppSourceContextValue;
  inspection: InstalledAppInspection;
  appName: string;
  runtime: MiniAppRuntimeKind;
  /** The native app id once it can run as its own Electron process. */
  nativeAppId: string | null;
  run: ProjectRunController;
  nativeDebugOpen: boolean;
  closeNativeDebug: () => void;
  refresh: () => void;
}

/**
 * `projectOrigin` is the session that wrote the folder's app. A new chat in the
 * same folder mentions no HTML file and has no provider session id yet, so it
 * inspects the app through that session (Cortex still rereads the provenance
 * there); transcript nominations win.
 */
export function useMiniAppSession(
  sessionSource: InstalledAppSourceContextValue | null,
  cwd: string | undefined,
  messages: readonly ChatMessage[] | null | undefined,
  projectOrigin: { provider: string; slug: string; sessionId: string; path: string } | null = null,
): MiniAppSession | null {
  const transcriptRevision = useMemo(() => miniAppSessionTranscriptRevision(messages), [messages]);
  const transcriptCandidates = useMemo(
    () => (sessionSource ? sessionMiniAppHtmlCandidates(messages, cwd) : []),
    // The revision changes for both streaming tail updates and older-history
    // backfill, without making the array itself an unstable dependency.
    [cwd, transcriptRevision, !!sessionSource],
  );
  const originKey = projectOrigin ? `${projectOrigin.provider}\n${projectOrigin.slug}\n${projectOrigin.sessionId}\n${projectOrigin.path}` : '';
  const viaOrigin = transcriptCandidates.length === 0 ? projectOrigin : null;
  const pathCandidates = useMemo(
    () => (transcriptCandidates.length ? transcriptCandidates : projectOrigin ? [projectOrigin.path] : []),
    [transcriptCandidates, originKey],
  );
  const source: InstalledAppSourceContextValue | null = viaOrigin
    ? { provider: viaOrigin.provider as InstalledAppSourceContextValue['provider'], slug: viaOrigin.slug, sessionId: viaOrigin.sessionId }
    : sessionSource;
  const candidatesKey = pathCandidates.join('\n');
  const selectionKey = source && cwd ? `${source.provider}:${source.slug}:${source.sessionId}:${cwd}` : '';
  const [selection, setSelection] = useState<{ key: string; path: string; source: InstalledAppSourceContextValue; inspection: InstalledAppInspection } | null>(null);
  const [nativeDebugOpen, setNativeDebugOpen] = useState(false);
  const [inspectionEpoch, setInspectionEpoch] = useState(0);

  useEffect(() => {
    if (!source || !selectionKey) {
      setSelection(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const next = await inspectMiniAppSessionCandidates({
        source,
        paths: pathCandidates,
        getBridge: installedAppsBridge,
        cancelled: () => cancelled,
      });
      if (!cancelled) setSelection(next ? { key: selectionKey, ...next } : null);
    })();
    return () => { cancelled = true; };
    // keyed by the candidates' text, not the array
    // Expanding the same HTML entry changes native markers, not its path.
    // Re-inspect committed transcript revisions as well as candidate changes.
  }, [candidatesKey, transcriptRevision, inspectionEpoch, selectionKey, source?.provider, source?.sessionId, source?.slug]);

  // Keep the last verified bar mounted while the same session refreshes. A
  // different session never inherits that selection.
  const currentSelection = selection?.key === selectionKey ? selection : null;
  const inspection = currentSelection?.inspection ?? null;
  const runtime = inspection?.runtimeDecision.targetRuntime ?? 'hosted-web';
  const nativeAppId = (runtime === 'electron' || runtime === 'tauri') && inspection?.installedAppId
    && inspection.runtimeDependencies?.ready
    && (inspection.localArtifact?.ready || inspection.nativeRuntime?.kind === runtime)
    && inspection.nativeSource
    ? inspection.installedAppId : null;
  const openNativeDebug = useCallback(() => setNativeDebugOpen(true), []);
  const native = useNativeMiniAppRun(nativeAppId, inspection?.nativeSource?.sourceHash ?? null, openNativeDebug);
  const hosted = useHostedPreviewRun(currentSelection?.path ?? null, !nativeAppId);
  const closeNativeDebug = useCallback(() => setNativeDebugOpen(false), []);
  const refreshInspection = useCallback(() => setInspectionEpoch((value) => value + 1), []);
  // An app installed or deleted elsewhere in the window must show on this bar.
  useEffect(() => {
    window.addEventListener(MINI_APPS_CHANGED_EVENT, refreshInspection);
    return () => window.removeEventListener(MINI_APPS_CHANGED_EVENT, refreshInspection);
  }, [refreshInspection]);
  useMiniAppAgentChanges(refreshInspection, !!selectionKey);

  if (!currentSelection || !inspection) return null;
  // Name the app, not its folder: the installed name when it is installed, else
  // the HTML <title>.
  const installedTitle = inspection.relatedApps.find((app) => app.id === inspection.installedAppId)?.title;
  const appName = installedTitle?.trim() || inspection.title?.trim() || inspection.project.projectName;

  return {
    path: currentSelection.path,
    source: currentSelection.source,
    inspection,
    appName,
    runtime,
    nativeAppId,
    run: nativeAppId ? native : hosted,
    nativeDebugOpen: nativeDebugOpen && !!nativeAppId,
    closeNativeDebug,
    refresh: refreshInspection,
  };
}

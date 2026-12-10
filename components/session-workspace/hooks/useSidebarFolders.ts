'use client';

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useSidebarPlacementRows } from './useSidebarPlacementRows';
import type { Project } from '@/lib/types';
import type { EngineKind } from '@/lib/engines/types';
import { EMPTY_FOLDER_STATE, groupSidebarProjects, parseSidebarFolderStore, type SidebarFolderStore, type SidebarFolderState } from '../sidebarFolders';

const KEY = 'cortex.sidebar-folders';
const EMPTY: SidebarFolderStore = { version: 1, providers: {} };
let snapshot = EMPTY;
let serialized: string | null | undefined;
const listeners = new Set<() => void>();
function read() {
  let raw: string | null;
  try { raw = localStorage.getItem(KEY); } catch { return snapshot; }
  if (raw !== serialized) { serialized = raw; snapshot = parseSidebarFolderStore(raw); }
  return snapshot;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) listener(); };
  window.addEventListener('storage', changed);
  return () => { listeners.delete(listener); window.removeEventListener('storage', changed); };
}
function mutate(provider: EngineKind, update: (state: SidebarFolderState) => SidebarFolderState) {
  const current = read();
  const next: SidebarFolderStore = { ...current, providers: { ...current.providers, [provider]: update(current.providers[provider] || EMPTY_FOLDER_STATE) } };
  // Commit only after storage succeeds; failure leaves both UI and provider files intact.
  const raw = JSON.stringify(next);
  localStorage.setItem(KEY, raw);
  snapshot = next; serialized = raw;
  listeners.forEach(listener => listener());
}

export function registerSidebarFolder(provider: EngineKind, cwd: string, label?: string) {
  let id = '';
  mutate(provider, state => {
    const existing = state.folders.find(folder => folder.cwd === cwd);
    if (existing) { id = existing.id; return label ? { ...state, folders: state.folders.map(folder => folder.id === id ? { ...folder, label } : folder) } : state; }
    if (state.folders.length >= 500) throw new Error('The sidebar folder limit has been reached.');
    id = `sidebar-folder:${crypto.randomUUID()}`;
    return { ...state, folders: [...state.folders, { id, cwd, label: label || cwd.split(/[\\/]/).filter(Boolean).pop() || cwd }] };
  });
  return id;
}
export function renameSidebarFolder(provider: EngineKind, id: string, label: string) {
  mutate(provider, state => ({
    ...state,
    folders: state.folders.map(folder => folder.id === id ? { ...folder, label: label || folder.cwd.split(/[\\/]/).filter(Boolean).pop() || folder.cwd } : folder),
    placements: state.placements.map(item => item.folderId === id && item.folderCwd ? { ...item, folderLabel: label || item.folderCwd.split(/[\\/]/).filter(Boolean).pop() || item.folderCwd } : item),
  }));
}
export function removeSidebarFolder(provider: EngineKind, id: string) {
  mutate(provider, state => ({ ...state, folders: state.folders.filter(folder => folder.id !== id), placements: state.placements.filter(item => item.folderId !== id) }));
}
/** Hides a regular project from the sidebar only; provider data stays and a newer session brings it back. */
export function hideSidebarProject(provider: EngineKind, slug: string, seenMtime: number) {
  mutate(provider, state => ({ ...state, hiddenProjects: [...(state.hiddenProjects ?? []).filter(item => item.slug !== slug), { slug, seenMtime }] }));
}
/** Forgets a folder whose conversations were deleted, leaving only the rows it had moved out. */
export function removeDeletedSidebarFolder(provider: EngineKind, id: string, nativeSlug: string) {
  mutate(provider, state => ({
    ...state,
    folders: state.folders.filter(folder => folder.id !== id),
    placements: state.placements.filter(item => item.folderId !== id).map(item => item.slug === nativeSlug ? { ...item, sourceRetired: true as const } : item),
  }));
}
export function moveSidebarSession(provider: EngineKind, slug: string, sessionId: string, folderId: string) {
  mutate(provider, state => {
    if (state.placements.length >= 50_000 && !state.placements.some(item => item.slug === slug && item.sessionId === sessionId)) throw new Error('The sidebar placement limit has been reached.');
    const remembered = state.placements.find(item => item.folderId === folderId && item.folderCwd);
    const retired = state.placements.some(item => item.slug === slug && item.sessionId === sessionId && item.sourceRetired);
    return { ...state, placements: [
    ...state.placements.filter(item => item.slug !== slug || item.sessionId !== sessionId),
    ...(folderId === slug ? [] : [{ slug, sessionId, folderId, ...(remembered ? { folderLabel: remembered.folderLabel, folderCwd: remembered.folderCwd } : {}), ...(retired ? { sourceRetired: true as const } : {}) }]),
  ] }; });
}
export function removeSidebarSessionPlacement(provider: EngineKind, slug: string, sessionId: string) {
  const state = read().providers[provider];
  if (!state?.placements.some(item => item.slug === slug && item.sessionId === sessionId)) return;
  mutate(provider, current => ({
    ...current,
    placements: current.placements.filter(item => item.slug !== slug || item.sessionId !== sessionId),
  }));
}
/** Associates only a session created by New Folder, never pre-existing sessions. */
export function placeNewSidebarSession(provider: EngineKind, folderId: string, slug: string, sessionId: string, cwd?: string) {
  const folder = read().providers[provider]?.folders.find(candidate => candidate.id === folderId);
  if (folderId.startsWith('sidebar-folder:') && !folder) return;
  mutate(provider, state => ({
    folders: state.folders.map(candidate => candidate.id === folderId && candidate.cwd === cwd ? { ...candidate, nativeSlug: slug } : candidate),
    placements: [...state.placements.filter(item => item.slug !== slug || item.sessionId !== sessionId),
      ...(folderId === slug ? [] : [{ slug, sessionId, folderId }])],
  }));
}
/** Rows of a folder's native project that the user moved out, which deleting the folder must keep. */
export function sidebarSessionsMovedOut(provider: EngineKind, folderId: string, nativeSlug: string) {
  return (read().providers[provider]?.placements ?? [])
    .filter(item => item.slug === nativeSlug && item.folderId !== folderId && item.folderId !== nativeSlug)
    .map(item => item.sessionId);
}
/** Rows of a regular project that the user dragged into another group, which deleting the project must keep. */
export function sidebarSessionsMovedOutOfProject(provider: EngineKind, slug: string) {
  return (read().providers[provider]?.placements ?? [])
    .filter(item => item.slug === slug && item.folderId !== slug)
    .map(item => item.sessionId);
}
export function sidebarFolderForSession(provider: EngineKind, slug: string, sessionId: string) {
  return read().providers[provider]?.placements.find(item => item.slug === slug && item.sessionId === sessionId)?.folderId;
}
/** The name of the folder a session was moved into; undefined while it stays in its own project. */
export function sidebarFolderLabelForSession(provider: EngineKind, slug: string, sessionId: string) {
  const state = read().providers[provider];
  const placement = state?.placements.find(item => item.slug === slug && item.sessionId === sessionId);
  if (!placement) return undefined;
  return state?.folders.find(folder => folder.id === placement.folderId)?.label ?? placement.folderLabel;
}
function rememberSidebarPlacementTarget(provider: EngineKind, folderId: string, folderLabel: string, folderCwd: string) {
  mutate(provider, state => ({ ...state, placements: state.placements.map(item => item.folderId === folderId ? { ...item, folderLabel, folderCwd } : item) }));
}
/** Records each live native target's name and directory while they can still be read. */
function useRememberedPlacementTargets(provider: EngineKind, projects: Project[] | null, state: SidebarFolderState, enabled: boolean) {
  const targets = useMemo(() => {
    const live = new Map((enabled && projects ? projects : []).map(project => [project.slug, project.label]));
    const stale = new Map<string, { slug: string; label: string; cwd?: string }>();
    for (const item of state.placements) {
      const label = live.get(item.folderId);
      if (label && (!item.folderCwd || item.folderLabel !== label)) stale.set(item.folderId, { slug: item.folderId, label, cwd: item.folderCwd });
    }
    return [...stale.values()];
  }, [enabled, projects, state.placements]);
  const key = JSON.stringify(targets);
  useEffect(() => {
    if (!targets.length) return;
    const controller = new AbortController();
    void (async () => {
      for (const target of targets) {
        try {
          let cwd = target.cwd;
          if (!cwd) {
            const response = await fetch(`/api/projects/${encodeURIComponent(target.slug)}?provider=${provider}`, { signal: controller.signal });
            const data = await response.json();
            cwd = response.ok && typeof data.cwd === 'string' ? data.cwd : undefined;
          }
          if (cwd && !controller.signal.aborted) rememberSidebarPlacementTarget(provider, target.slug, target.label, cwd);
        } catch { /* Best effort: without a directory the row falls back to its original group. */ }
      }
    })();
    return () => controller.abort();
    // The serialized identity avoids restarting for unrelated catalog refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
export function useSidebarFolders(provider: EngineKind, projects: Project[] | null, enabled: boolean, refreshKey?: string | null, resolvedPins?: ReadonlyMap<string, unknown>) {
  const store = useSyncExternalStore(subscribe, read, () => EMPTY);
  const state = enabled ? (store.providers[provider] || EMPTY_FOLDER_STATE) : EMPTY_FOLDER_STATE;
  useRememberedPlacementTargets(provider, projects, state, enabled);
  const visible = useSidebarPlacementRows(provider, projects, state, enabled, refreshKey);
  const grouped = useMemo(() => visible ? groupSidebarProjects(visible, state) : null, [visible, state]);
  const move = useCallback((movingProvider: EngineKind, slug: string, sessionId: string, folderId: string) => {
    if (movingProvider !== provider) return;
    if (!visible?.some(project => project.slug === slug && project.sessions.some(session => session.sessionId === sessionId))
      && !resolvedPins?.has(`${slug}\0${sessionId}`)) return;
    const target = grouped?.find(project => project.slug === folderId);
    if (!target) return;
    if (target.sessions.some(session => session.sessionId === sessionId)) return;
    moveSidebarSession(provider, slug, sessionId, folderId);
  }, [provider, visible, grouped, resolvedPins]);
  const discardDeletedSession = useCallback((slug: string, sessionId: string) => {
    removeSidebarSessionPlacement(provider, slug, sessionId);
  }, [provider]);
  return { projects: grouped, move, discardDeletedSession };
}

'use client';

// Owns the release of the selected mini app: sync the source to GitHub, check a
// release, publish it and follow the build. The macOS DMG is built on this Mac;
// the Windows installer is built on GitHub Actions and joins the same release.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMiniAppAgentChanges } from '../../installed-apps/miniAppAgentEvents';
import type { BuilderCandidate, BuilderJob, BuilderMacArch, BuilderPreflight, BuilderWindowsBuild } from '../types';

const UI_HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };
const POLL_MS = 3_000;

export interface MiniAppSynced {
  repo: string;
  commit: string;
  changed: boolean;
  private: boolean;
  /** Where GitHub's previous history was kept when a push replaced it. */
  backupBranch?: string | null;
}

export interface MiniAppRepo {
  id: number;
  fullName: string;
  private: boolean;
}

export type MiniAppReleaseKind = 'patch' | 'minor' | 'major';

/** What a release builds; sent with the check and the publish. */
export interface MiniAppReleaseOptions {
  kind: MiniAppReleaseKind;
  buildWindows: boolean;
  signed: boolean;
  macArch: BuilderMacArch;
  /** Also publish the Cortex App Store package. */
  storePackage: boolean;
}

/** The server's job record: a mini app's Windows half is `miniappWindows`. */
interface ServerJob extends Omit<BuilderJob, 'windows' | 'publishRepo' | 'commit' | 'startedAt' | 'completedAt' | 'result' | 'buildDmg' | 'buildWindows'> {
  publishRepo?: string | null;
  commit: string;
  startedAt: number;
  completedAt: number | null;
  result: Record<string, unknown> | null;
  commands: BuilderJob['commands'];
  buildWindows?: boolean;
  miniappWindows?: BuilderWindowsBuild | null;
  miniappHostPlatform?: 'darwin' | 'win32';
}

interface ReleaseState {
  job: ServerJob | null;
  repo: string | null;
  synced: string | null;
  arch: string;
  platform?: string;
  runtime?: 'electron' | 'tauri';
  /** The app folder's own commit and uncommitted files. */
  head?: string | null;
  dirtyFiles?: number;
}

/** Cortex's release views read a BuilderJob: the macOS installer is `assets.dmg`
 *  and the Windows half is `windows`. A mini app's assets are keyed by file name. */
function toBuilderJob(job: ServerJob | null): BuilderJob | null {
  if (!job) return null;
  const assets = (job.result?.assets ?? {}) as Record<string, { name?: string }>;
  const dmg = Object.values(assets).find((asset) => asset?.name?.endsWith('.dmg'));
  const exe = job.miniappHostPlatform === 'win32' ? Object.values(assets).find((asset) => asset?.name?.endsWith('-win-x64.exe')) : null;
  return {
    ...job,
    publishRepo: job.publishRepo ?? job.repo,
    buildDmg: job.miniappHostPlatform !== 'win32',
    buildWindows: job.miniappHostPlatform === 'win32' || Boolean(job.miniappWindows),
    commands: job.commands ?? null,
    windows: job.miniappWindows ?? null,
    result: job.result ? { ...job.result, assets: dmg ? { ...assets, dmg } : exe ? { ...assets, exe } : assets } : null,
  };
}

const ACTIVE_CLOUD = ['dispatching', 'queued', 'running', 'publishing'];

export function miniAppJobActive(job: BuilderJob | ServerJob | null): boolean {
  const windows = job && ('miniappWindows' in job ? job.miniappWindows : (job as BuilderJob).windows);
  return Boolean(job && (job.state === 'running' || (windows && ACTIVE_CLOUD.includes(windows.state))));
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: UI_HEADERS, cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`), { code: typeof body?.code === 'string' ? body.code : null });
  return body as T;
}

export function useMiniAppRelease(sourceKey: string | null, enabled = true) {
  const [state, setState] = useState<ReleaseState>({ job: null, repo: null, synced: null, arch: '' });
  const [synced, setSynced] = useState<MiniAppSynced | null>(null);
  const [preflight, setPreflight] = useState<BuilderPreflight | null>(null);
  const [candidate, setCandidate] = useState<BuilderCandidate | null>(null);
  const [repos, setRepos] = useState<MiniAppRepo[] | null>(null);
  const [busy, setBusy] = useState<'sync' | 'preflight' | 'publish' | 'stop' | 'windows' | 'repos' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const keyRef = useRef(sourceKey);
  keyRef.current = sourceKey;

  const refresh = useCallback(async () => {
    const key = keyRef.current;
    if (!key) return;
    try {
      const next = await call<ReleaseState>(`/api/builder/miniapps/release?key=${encodeURIComponent(key)}`);
      if (keyRef.current === key) setState(next);
    } catch { /* the next poll tries again */ }
  }, []);

  useEffect(() => {
    setState({ job: null, repo: null, synced: null, arch: '' });
    setCandidate(null);
    setSynced(null);
    setPreflight(null);
    setError(null);
    if (enabled && sourceKey) void refresh();
  }, [enabled, sourceKey, refresh]);

  // A release or sync the chat agent started shows here, and is followed from then on.
  useMiniAppAgentChanges(() => { void refresh(); }, enabled && !!sourceKey);

  const job = toBuilderJob(state.job);
  const active = miniAppJobActive(state.job);
  useEffect(() => {
    if (!enabled || !sourceKey || !active) return;
    const timer = setInterval(() => { void refresh(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, sourceKey, active, refresh]);

  const act = useCallback(async <T,>(kind: NonNullable<typeof busy>, body: Record<string, unknown>): Promise<T | null> => {
    const key = keyRef.current;
    if (!key) return null;
    setBusy(kind);
    setError(null);
    setErrorCode(null);
    try {
      return await call<T>('/api/builder/miniapps/release', { method: 'POST', body: JSON.stringify({ key, ...body }) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setErrorCode((cause as { code?: string | null })?.code ?? null);
      return null;
    } finally {
      setBusy(null);
    }
  }, []);

  const sync = useCallback(async (overwriteRemote = false) => {
    const result = await act<MiniAppSynced>('sync', { action: 'sync', overwriteRemote });
    if (result) { setSynced(result); setPreflight(null); await refresh(); }
    return result;
  }, [act, refresh]);

  const loadRepos = useCallback(async () => {
    const result = await act<{ repositories: MiniAppRepo[] }>('repos', { action: 'repos' });
    if (result) setRepos(result.repositories);
  }, [act]);

  const selectRepo = useCallback(async (fullName: string | null) => {
    const result = await act<{ repo: string | null }>('repos', { action: 'select-repo', fullName });
    if (result) { setSynced(null); setPreflight(null); await refresh(); }
    return result;
  }, [act, refresh]);

  const loadCandidate = useCallback(async (kind: MiniAppReleaseKind) => {
    const key = keyRef.current;
    if (!key) return;
    try {
      const result = await call<{ candidate: BuilderCandidate | null }>('/api/builder/miniapps/release', { method: 'POST', body: JSON.stringify({ key, action: 'candidate', kind }) });
      if (keyRef.current === key) setCandidate(result.candidate);
    } catch { setCandidate(null); }
  }, []);

  const check = useCallback(async (options: MiniAppReleaseOptions) => {
    const result = await act<BuilderPreflight>('preflight', { action: 'preflight', ...options });
    if (result) setPreflight(result);
    return result;
  }, [act]);

  const publish = useCallback(async (options: MiniAppReleaseOptions) => {
    const result = await act<{ job: ServerJob }>('publish', { action: 'publish', ...options });
    if (result) setState((current) => ({ ...current, job: result.job }));
    return result;
  }, [act]);

  const stop = useCallback(async () => {
    await act('stop', { action: 'stop' });
    await refresh();
  }, [act, refresh]);

  const retryWindows = useCallback(async () => {
    await act('windows', { action: 'retry-windows' });
    await refresh();
  }, [act, refresh]);

  return {
    job, repo: state.repo, arch: state.arch, platform: state.platform ?? null, runtime: state.runtime ?? null, syncedCommit: state.synced, head: state.head ?? null, dirtyFiles: state.dirtyFiles ?? 0, syncResult: synced, preflight, candidate,
    repos, loadRepos, selectRepo, busy, error, errorCode, active, sync, check, publish, stop, retryWindows, loadCandidate, refresh,
  };
}

export type MiniAppReleaseHook = ReturnType<typeof useMiniAppRelease>;

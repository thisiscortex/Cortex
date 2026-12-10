import fs from 'node:fs';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import { sessionCatalogAntigravityImportedHomes, sessionCatalogProviderHome } from './provider-home';

export const SESSION_CATALOG_PERIODIC_FALLBACK_MS = 60_000;

interface CatalogWatchState {
  readonly provider: EngineKind;
  readonly stateRoot: string;
  readonly sourceRoots: readonly string[];
  sourceSignature: string;
  dirtyVersion: number;
  refreshedVersion: number;
  lastRefreshAt: number;
  watchers: fs.FSWatcher[];
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionCatalogWatches: Map<string, CatalogWatchState> | undefined;
}

const watches = globalThis.__cortexSessionCatalogWatches ??= new Map<string, CatalogWatchState>();

function watchKey(provider: EngineKind, stateRoot: string): string {
  return `${path.resolve(stateRoot)}\0${provider}\0${sourceRoots(provider).join('\0')}`;
}

function sourceRoots(provider: EngineKind): string[] {
  const roots = [sessionCatalogProviderHome(provider)];
  if (provider === 'antigravity') {
    const imported = sessionCatalogAntigravityImportedHomes();
    roots.push(imported.agentSessionsDir, imported.agentBrainDir, imported.ideSessionsDir, imported.ideBrainDir);
  }
  return [...new Set(roots.map((root) => path.resolve(root)))];
}

function ensureWatch(provider: EngineKind, stateRoot: string): CatalogWatchState {
  const key = watchKey(provider, stateRoot);
  const existing = watches.get(key);
  const roots = sourceRoots(provider);
  const sourceSignature = JSON.stringify(roots.map(root => {
    try {
      const stat = fs.lstatSync(root, { bigint: true });
      return stat.isDirectory() && !stat.isSymbolicLink() ? [stat.dev.toString(), stat.ino.toString()] : null;
    } catch { return null; }
  }));
  if (existing && existing.sourceSignature === sourceSignature) return existing;
  if (existing) for (const watcher of existing.watchers) watcher.close();
  const state: CatalogWatchState = {
    provider,
    stateRoot: path.resolve(stateRoot),
    sourceRoots: roots,
    // A process that successfully loaded a durable snapshot must be able to
    // page it before any provider rescan competes for the server event loop.
    // Watchers are installed now, so future mutations increment dirtyVersion;
    // the periodic fallback covers changes that happened while Cortex was off.
    sourceSignature,
    dirtyVersion: existing ? existing.dirtyVersion + 1 : 0,
    refreshedVersion: existing?.refreshedVersion ?? 0,
    lastRefreshAt: existing?.lastRefreshAt ?? Date.now(),
    watchers: [],
  };
  watches.set(key, state);
  for (const sourceRoot of roots) {
    try {
      const leaf = fs.lstatSync(sourceRoot);
      if (!leaf.isDirectory() || leaf.isSymbolicLink()) continue;
      let watcher: fs.FSWatcher;
      try {
        watcher = fs.watch(sourceRoot, { recursive: true }, () => { state.dirtyVersion += 1; });
      } catch {
        watcher = fs.watch(sourceRoot, () => { state.dirtyVersion += 1; });
      }
      state.watchers.push(watcher);
      watcher.on('error', () => {
        state.dirtyVersion += 1;
        watcher.close();
        state.watchers = state.watchers.filter((candidate) => candidate !== watcher);
      });
      watcher.unref?.();
    } catch {
      // A missing provider root is discovered by the periodic fallback.
    }
  }
  return state;
}

export function sessionCatalogNeedsRefresh(provider: EngineKind, stateRoot: string, now = Date.now()): boolean {
  const state = ensureWatch(provider, stateRoot);
  return state.dirtyVersion > state.refreshedVersion
    || state.lastRefreshAt === 0
    || now - state.lastRefreshAt >= SESSION_CATALOG_PERIODIC_FALLBACK_MS;
}

export function beginSessionCatalogRefresh(provider: EngineKind, stateRoot: string): number {
  return ensureWatch(provider, stateRoot).dirtyVersion;
}

export function completeSessionCatalogRefresh(provider: EngineKind, stateRoot: string, observedVersion: number, now = Date.now()): void {
  const state = ensureWatch(provider, stateRoot);
  state.refreshedVersion = Math.max(state.refreshedVersion, observedVersion);
  state.lastRefreshAt = now;
}

/** Test-only event seam for the race where a source mutates during a scan. */
export function markSessionCatalogDirtyForTest(provider: EngineKind, stateRoot: string): void {
  ensureWatch(provider, stateRoot).dirtyVersion += 1;
}

export function resetSessionCatalogWatchesForTest(): void {
  for (const state of watches.values()) for (const watcher of state.watchers) watcher.close();
  watches.clear();
}

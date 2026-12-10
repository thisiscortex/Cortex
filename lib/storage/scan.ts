import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { codexSessionSlugFromRolloutFile, codexSubagentSessionInfoFromRolloutFile } from '@/lib/engines/codex';
import { CODEX_HOME_DIR, CODEX_SESSIONS_DIR, PROJECTS_DIR, SESSION_METADATA_DIR, STATE_DIR } from '@/lib/paths';
import { getEngine } from '@/lib/engines';
import { providerHomes } from './provider-homes';
import { listCodexSessionFiles } from './codex-sessions';
import { listClaudeSessionFiles } from './claude-sessions';
import { readAppInstallState } from '@/lib/appstore/state';
import { buildModelInventory } from '@/lib/models/inventory';
import { buildPlan, claudeVersionsDir, summarize, type PlanRoots } from './plan';
import { measureTempFiles } from './temp-files';
import type { StorageProvider, StorageUsage, TempUsage } from './types';
import { measureDirectory, type DirUsage } from './walker';

export const USAGE_CACHE_MS = 60_000;
export const SCAN_TIMEOUT_MS = 240_000;

export interface ScanDeps {
  roots: PlanRoots;
  now: () => number;
  measure: (dir: string, signal: AbortSignal, seen: Set<string>) => Promise<DirUsage>;
  listSessions: (projectsDir: string) => Promise<unknown[]>;
  /** Codex threads below its sessions folder; omitted when Codex is not part of the scan. */
  listCodexSessions?: (sessionsDir: string) => Promise<unknown[]>;
  countVersions: (dir: string) => Promise<number>;
  /** Sessions a provider lists; null when it cannot be read. Omitted when other providers are not part of the scan. */
  countProviderSessions?: (provider: StorageProvider) => Promise<number | null>;
  /** Ids of App Store apps that can be uninstalled; omitted when the list is not part of the scan. */
  installedApps?: (appstoreDir: string) => Promise<string[]>;
  /** The shared model stores; omitted when models are not part of the scan. A failure only hides the group. */
  models?: () => Promise<{ modelCount: number; stores: Array<{ store: string; exists: boolean; totalBytes: number }> }>;
  /** Cortex's leftovers in the system temp folders; omitted when they are not part of the scan. A failure only hides the group. */
  temp?: () => Promise<TempUsage | null>;
}

interface ScanState {
  cached?: { at: number; generation: number; usage: StorageUsage };
  inflight?: { generation: number; promise: Promise<StorageUsage>; abort: AbortController };
  generation: number;
}
// One copy per process: Next bundles each route separately, so module state would be duplicated.
const g = globalThis as typeof globalThis & { __cortexStorageScan?: ScanState };
const state = (): ScanState => (g.__cortexStorageScan ??= { generation: 0 });

export function defaultRoots(env: NodeJS.ProcessEnv = process.env): PlanRoots {
  return {
    home: os.homedir(),
    stateDir: STATE_DIR,
    claudeProjectsDir: PROJECTS_DIR,
    sessionMetadataDir: SESSION_METADATA_DIR,
    // Electron passes these; a plain web run has no userData, so the app group is hidden.
    userDataDir: env.CORTEX_USER_DATA_DIR || undefined,
    logsDir: env.CORTEX_LOGS_DIR || undefined,
    crashDumpsDir: env.CORTEX_CRASH_DUMPS_DIR || undefined,
    // Set only by the desktop app, whose state folder is Cortex's own.
    stateIsDedicated: Boolean(env.CORTEX_PROJECT_DIR),
    codexHomeDir: fs.existsSync(CODEX_HOME_DIR) ? CODEX_HOME_DIR : undefined,
    codexSessionsDir: CODEX_SESSIONS_DIR,
    providers: providerHomes(),
  };
}

async function countEntries(dir: string): Promise<number> {
  try { return (await fs.promises.readdir(dir)).length; } catch { return 0; }
}

const APP_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;

/** Apps whose install state says an uninstall means something: installed, or failed part-way. */
async function listUninstallableApps(appstoreDir: string): Promise<string[]> {
  const names = await fs.promises.readdir(appstoreDir).catch(() => [] as string[]);
  return names.filter((name) => {
    if (!APP_ID.test(name)) return false;
    try {
      const status = readAppInstallState(name).status;
      return status === 'installed' || status === 'error';
    } catch { return false; }
  });
}

function defaultDeps(): ScanDeps {
  return {
    roots: defaultRoots(),
    now: Date.now,
    measure: (dir, signal, seen) => measureDirectory(dir, { signal, seenLinks: seen }),
    listSessions: listClaudeSessionFiles,
    listCodexSessions: (dir) => listCodexSessionFiles(dir, {
      slug: codexSessionSlugFromRolloutFile,
      isSubagent: (file) => codexSubagentSessionInfoFromRolloutFile(file) !== null,
    }),
    countVersions: countEntries,
    countProviderSessions: async (provider) => {
      try { return getEngine(provider).listProjects().reduce((total, project) => total + project.sessions.length, 0); } catch { return null; }
    },
    installedApps: listUninstallableApps,
    models: async () => {
      const inventory = await buildModelInventory();
      return { modelCount: inventory.models.length, stores: inventory.stores };
    },
    temp: () => measureTempFiles(),
  };
}

export async function runScan(deps: ScanDeps, signal: AbortSignal): Promise<StorageUsage> {
  const plan = buildPlan(deps.roots);
  const seen = new Set<string>();
  const measured = new Map<string, DirUsage>();
  // Sequential on purpose: each folder already fans out, and one walk at a time keeps disk pressure low.
  for (const entry of plan) measured.set(entry.id, await deps.measure(entry.dir, signal, seen));
  const sessions = await deps.listSessions(deps.roots.claudeProjectsDir);
  const codexSessions = deps.roots.codexHomeDir && deps.listCodexSessions
    ? await deps.listCodexSessions(deps.roots.codexSessionsDir ?? '')
    : null;
  let models = null;
  try { models = deps.models ? await deps.models() : null; } catch { /* the group is hidden, the rest still counts */ }
  let temp: TempUsage | null = null;
  try { temp = deps.temp ? await deps.temp() : null; } catch { /* the group is hidden, the rest still counts */ }
  const providerSessionCounts: Partial<Record<StorageProvider, number>> = {};
  if (deps.countProviderSessions) {
    for (const home of deps.roots.providers ?? []) {
      const count = await deps.countProviderSessions(home.provider).catch(() => null);
      if (count !== null) providerSessionCounts[home.provider] = count;
    }
  }
  let uninstallable: Set<string> | undefined;
  try {
    if (deps.installedApps) uninstallable = new Set(await deps.installedApps(path.join(deps.roots.stateDir, 'appstore')));
  } catch { /* the list is hidden, the total still counts */ }
  return summarize({
    measured,
    uninstallableApps: uninstallable,
    sessionCount: sessions.length,
    codexSessionCount: codexSessions ? codexSessions.length : null,
    providerSessionCounts: deps.countProviderSessions ? providerSessionCounts : undefined,
    claudeVersionCount: await deps.countVersions(claudeVersionsDir(deps.roots.home)),
    hasAppFolders: deps.roots.userDataDir !== undefined,
    models,
    temp,
    now: deps.now(),
  });
}

/**
 * Cached for a minute; a scan already running is joined, never duplicated.
 * `refresh` skips the cache but still joins a scan that has not been invalidated.
 */
export async function getStorageUsage(options: { refresh?: boolean; deps?: ScanDeps } = {}): Promise<StorageUsage> {
  const s = state();
  const deps = options.deps ?? defaultDeps();
  if (!options.refresh && s.cached && s.cached.generation === s.generation && deps.now() - s.cached.at < USAGE_CACHE_MS) {
    return s.cached.usage;
  }
  if (s.inflight && s.inflight.generation === s.generation) return s.inflight.promise;

  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), SCAN_TIMEOUT_MS);
  timeout.unref();
  const generation = s.generation;
  const promise = runScan(deps, abort.signal).then((usage) => {
    if (generation === s.generation) s.cached = { at: deps.now(), generation, usage };
    return usage;
  }).finally(() => {
    clearTimeout(timeout);
    if (s.inflight?.promise === promise) s.inflight = undefined;
  });
  s.inflight = { generation, promise, abort };
  return promise;
}

/** Called after a cleanup so the next read measures again; a stale in-flight scan is aborted. */
export function invalidateStorageUsage(): void {
  const s = state();
  s.generation += 1;
  s.cached = undefined;
  s.inflight?.abort.abort();
  s.inflight = undefined;
}

export function resetStorageScanForTest(): void { g.__cortexStorageScan = undefined; }

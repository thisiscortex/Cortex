import fs from 'node:fs';
import path from 'node:path';
import type { ProviderUsage, StorageProvider, StorageUsage, TempUsage } from './types';
import type { DirUsage } from './walker';

/**
 * What the Storage panel measures, as one id -> folder registry (the same
 * shape as Claude's scan plan). Nothing here is deletable: removal is a
 * separate, narrower path (see claude-cleanup.ts) so a measured folder can
 * never become a delete target by being listed.
 */
export const TARGET = {
  transcripts: 'code:transcripts',
  records: 'code:records',
  claudeCode: 'runtime:claude-code',
  apps: 'runtime:apps:',
  /** One installed App Store app: `runtime:apps:appstore/<app id>`; counted inside the apps total. */
  appstoreApp: 'runtime:apps:appstore/',
  voice: 'runtime:voice:',
  webCache: 'app:web:',
  panes: 'app:partitions',
  logs: 'app:logs',
  crash: 'app:crash',
  otherCache: 'app:other:',
  stateOther: 'runtime:state:',
  codexSessions: 'codex:sessions',
  codexArchived: 'codex:archived',
  codexOther: 'codex:other:',
  /** `provider:<kind>:s:<n>` a session folder, `provider:<kind>:o:<n>:<name>` anything else the provider keeps. */
  provider: 'provider:',
} as const;

/** More than this and the list is not a useful panel; the total still counts every app. */
export const MAX_STORE_APPS = 100;

const APP_FOLDERS = ['appstore', 'apps', 'openmontage', 'builder', 'addons'] as const;
const WEB_CACHE_FOLDERS = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GraphiteDawnCache'] as const;
const OTHER_CACHE_FOLDERS = ['Extensions Update Cache', 'dxt-staging', 'uv-runtime', 'marketplace-plugin-assets', 'fcache', 'sentry'] as const;

export interface PlanRoots {
  home: string;
  stateDir: string;
  claudeProjectsDir: string;
  sessionMetadataDir: string;
  /** Electron userData; undefined outside the desktop app. */
  userDataDir?: string;
  logsDir?: string;
  crashDumpsDir?: string;
  /**
   * True only when the state folder belongs to Cortex alone (the desktop app sets
   * it), so every folder in it is Cortex's. In a plain dev run it is the working
   * directory, and its other folders must not be counted.
   */
  stateIsDedicated?: boolean;
  /** Codex's home folder; absent when there is none. */
  codexHomeDir?: string;
  codexSessionsDir?: string;
  /** The other providers' folders; omitted when they are not part of the scan. */
  providers?: ProviderHome[];
}

/**
 * One provider's own folders. `sessionDirs` hold the conversations; everything
 * directly inside an `otherParents` dir (minus `skip`) is the rest of what the
 * provider keeps. Together they cover the provider's folders exactly once.
 */
export interface ProviderHome {
  provider: StorageProvider;
  sessionDirs: string[];
  otherParents: Array<{ dir: string; skip?: string[] }>;
}

export interface PlanEntry { id: string; dir: string }

/** The Claude Code CLI keeps one binary per installed version under this folder. */
export function claudeVersionsDir(home: string): string {
  return path.join(home, '.local', 'share', 'claude', 'versions');
}

function topLevelNames(dir: string): string[] {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/** Top-level folders of the state dir that a provider group already counts, so they are not counted twice. */
function providerStateFolders(roots: PlanRoots): string[] {
  const names = new Set<string>();
  for (const home of roots.providers ?? []) {
    for (const dir of [...home.sessionDirs, ...home.otherParents.map((p) => p.dir)]) {
      const relative = path.relative(roots.stateDir, dir);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      names.add(relative.split(path.sep)[0]);
    }
  }
  return [...names];
}

export function buildPlan(roots: PlanRoots): PlanEntry[] {
  const entries: PlanEntry[] = [
    { id: TARGET.transcripts, dir: roots.claudeProjectsDir },
    { id: TARGET.records, dir: roots.sessionMetadataDir },
    { id: TARGET.claudeCode, dir: path.join(roots.home, '.local', 'share', 'claude') },
  ];
  for (const name of APP_FOLDERS) {
    const dir = path.join(roots.stateDir, name);
    // The App Store folder is measured one app at a time so the panel can show what each costs.
    const apps = name === 'appstore' ? topLevelNames(dir) : [];
    if (apps.length === 0) entries.push({ id: TARGET.apps + name, dir });
    else for (const app of apps) entries.push({ id: TARGET.appstoreApp + app, dir: path.join(dir, app) });
  }
  entries.push({ id: TARGET.voice + 'tts', dir: path.join(roots.stateDir, 'voice-tts') });
  if (roots.userDataDir) {
    entries.push({ id: TARGET.voice + 'stt', dir: path.join(roots.userDataDir, 'voice-stt') });
    for (const name of WEB_CACHE_FOLDERS) entries.push({ id: TARGET.webCache + name, dir: path.join(roots.userDataDir, name) });
    entries.push({ id: TARGET.panes, dir: path.join(roots.userDataDir, 'Partitions') });
    for (const name of OTHER_CACHE_FOLDERS) entries.push({ id: TARGET.otherCache + name, dir: path.join(roots.userDataDir, name) });
  }
  if (roots.stateIsDedicated) {
    const known = new Set<string>([...APP_FOLDERS, 'voice-tts', path.basename(roots.sessionMetadataDir), ...providerStateFolders(roots)]);
    for (const name of topLevelNames(roots.stateDir)) {
      if (!known.has(name)) entries.push({ id: TARGET.stateOther + name, dir: path.join(roots.stateDir, name) });
    }
  }
  if (roots.userDataDir) {
    // Whatever Electron keeps beside the named caches (databases, local storage, browser profile).
    const known = new Set<string>(['voice-stt', 'Partitions', ...WEB_CACHE_FOLDERS, ...OTHER_CACHE_FOLDERS]);
    const skip = [roots.logsDir, roots.crashDumpsDir].filter((d): d is string => !!d).map((d) => path.resolve(d));
    for (const name of topLevelNames(roots.userDataDir)) {
      const dir = path.join(roots.userDataDir, name);
      if (known.has(name) || skip.includes(path.resolve(dir))) continue;
      entries.push({ id: TARGET.otherCache + name, dir });
    }
  }
  if (roots.logsDir) entries.push({ id: TARGET.logs, dir: roots.logsDir });
  if (roots.crashDumpsDir) entries.push({ id: TARGET.crash, dir: roots.crashDumpsDir });
  if (roots.codexHomeDir) {
    const sessions = roots.codexSessionsDir ?? path.join(roots.codexHomeDir, 'sessions');
    entries.push({ id: TARGET.codexSessions, dir: sessions });
    entries.push({ id: TARGET.codexArchived, dir: path.join(roots.codexHomeDir, 'archived_sessions') });
    const skip = new Set([path.resolve(sessions), path.resolve(roots.codexHomeDir, 'archived_sessions')]);
    for (const name of topLevelNames(roots.codexHomeDir)) {
      const dir = path.join(roots.codexHomeDir, name);
      if (!skip.has(path.resolve(dir))) entries.push({ id: TARGET.codexOther + name, dir });
    }
  }
  for (const home of roots.providers ?? []) {
    const prefix = `${TARGET.provider}${home.provider}:`;
    home.sessionDirs.forEach((dir, index) => entries.push({ id: `${prefix}s:${index}`, dir }));
    home.otherParents.forEach(({ dir, skip = [] }, parent) => {
      for (const name of topLevelNames(dir)) {
        if (!skip.includes(name)) entries.push({ id: `${prefix}o:${parent}:${name}`, dir: path.join(dir, name) });
      }
    });
  }
  return entries;
}

export interface SummarizeInput {
  measured: ReadonlyMap<string, DirUsage>;
  sessionCount: number | null;
  codexSessionCount?: number | null;
  /** Session counts of the other providers; a provider missing here (or with no folder) is hidden. */
  providerSessionCounts?: Partial<Record<StorageProvider, number>>;
  claudeVersionCount: number;
  hasAppFolders: boolean;
  /** App Store apps that are installed (or failed mid-install) and so can be uninstalled; others are only counted. */
  uninstallableApps?: ReadonlySet<string>;
  /** Shared model stores, already measured by lib/models; null when they could not be read. */
  models?: ModelStoreTotals | null;
  /** Cortex's leftovers in the system temp folders, already measured by temp-files.ts; null hides the group. */
  temp?: TempUsage | null;
  now: number;
}

export interface ModelStoreTotals {
  modelCount: number;
  stores: ReadonlyArray<{ store: string; exists: boolean; totalBytes: number }>;
}

/** Folds the per-folder measurements into the typed summary the panel renders. */
export function summarize({ measured, sessionCount, codexSessionCount = null, providerSessionCounts, claudeVersionCount, hasAppFolders, uninstallableApps, models = null, temp = null, now }: SummarizeInput): StorageUsage {
  const bytes = (id: string) => measured.get(id)?.bytes ?? 0;
  const sum = (prefix: string) => [...measured].reduce((total, [id, usage]) => (id.startsWith(prefix) ? total + usage.bytes : total), 0);
  const incomplete = [...measured.values()].some((usage) => usage.errorCount > 0);
  const transcripts = measured.get(TARGET.transcripts);

  return {
    computedAt: now,
    code: sessionCount === null || !transcripts || transcripts.missing ? undefined : {
      sessionCount,
      transcriptsBytes: bytes(TARGET.transcripts),
      recordsBytes: bytes(TARGET.records),
    },
    codex: codexSessionCount === null || measured.get(TARGET.codexSessions)?.missing !== false ? undefined : {
      sessionCount: codexSessionCount,
      sessionsBytes: bytes(TARGET.codexSessions) + bytes(TARGET.codexArchived),
      otherBytes: sum(TARGET.codexOther),
    },
    models: summarizeModels(models),
    temp: temp && temp.entryCount > 0 ? temp : undefined,
    providers: providerSessionCounts ? summarizeProviders(measured, providerSessionCounts) : undefined,
    runtime: {
      claudeCodeVersionCount: claudeVersionCount,
      claudeCodeBytes: bytes(TARGET.claudeCode),
      appsBytes: sum(TARGET.apps),
      apps: uninstallableApps ? storeApps(measured, uninstallableApps) : undefined,
      voiceBytes: sum(TARGET.voice),
      otherBytes: sum(TARGET.stateOther),
    },
    app: hasAppFolders ? {
      webCacheBytes: sum(TARGET.webCache),
      browserPanesBytes: bytes(TARGET.panes),
      logsBytes: bytes(TARGET.logs) + bytes(TARGET.crash),
      otherCachesBytes: sum(TARGET.otherCache),
    } : undefined,
    incomplete,
  };
}

function summarizeProviders(measured: ReadonlyMap<string, DirUsage>, counts: Partial<Record<StorageProvider, number>>): ProviderUsage[] | undefined {
  const out: ProviderUsage[] = [];
  for (const provider of Object.keys(counts) as StorageProvider[]) {
    const count = counts[provider];
    const prefix = `${TARGET.provider}${provider}:`;
    const entries = [...measured].filter(([id]) => id.startsWith(prefix));
    // No folder at all: the provider was never used on this computer.
    if (count === undefined || entries.length === 0 || entries.every(([, usage]) => usage.missing)) continue;
    const sum = (kind: 's' | 'o') => entries.reduce((total, [id, usage]) => (id.startsWith(`${prefix}${kind}:`) ? total + usage.bytes : total), 0);
    out.push({ provider, sessionCount: count, sessionsBytes: sum('s'), otherBytes: sum('o') });
  }
  return out.length > 0 ? out : undefined;
}

function storeApps(measured: ReadonlyMap<string, DirUsage>, installed: ReadonlySet<string>): Array<{ id: string; bytes: number }> {
  const apps: Array<{ id: string; bytes: number }> = [];
  for (const [target, usage] of measured) {
    if (!target.startsWith(TARGET.appstoreApp)) continue;
    const id = target.slice(TARGET.appstoreApp.length);
    if (installed.has(id)) apps.push({ id, bytes: usage.bytes });
  }
  return apps.sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id)).slice(0, MAX_STORE_APPS);
}

function summarizeModels(models: ModelStoreTotals | null): StorageUsage['models'] {
  if (!models) return undefined;
  const present = models.stores.filter((store) => store.exists || store.totalBytes > 0);
  if (present.length === 0) return undefined;
  const bytes = (kind: string) => present.filter((store) => store.store === kind).reduce((total, store) => total + store.totalBytes, 0);
  const hfBytes = bytes('hf');
  const ollamaBytes = bytes('ollama');
  const all = present.reduce((total, store) => total + store.totalBytes, 0);
  return { modelCount: models.modelCount, hfBytes, ollamaBytes, otherBytes: all - hfBytes - ollamaBytes };
}

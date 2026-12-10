import fs from 'node:fs';
import path from 'node:path';
import { CORTEX_DATA_DIR, CUA_DRIVER_DOWNLOADS_DIR } from '../paths';
import { ARCHIVE_LEASE_MARKER_PREFIXES, foreignLiveLeases, withExclusiveDir } from './archive-lease';
import { APPS_ROOT } from './paths';
import { cacheRoot } from './registry-primitives';

/**
 * Removes completed download archives that an install no longer needs.
 *
 * Installers delete their own archive the moment the install succeeds; this is
 * the safety net for what older builds left behind and for archives orphaned by
 * a crash. It is deliberately narrow:
 *
 *   - only regular files whose names are content-addressed
 *     (`<id>-<sha256>.tar.gz` in the registry cache, `<id>-<20 hex>.<ext>` in a
 *     downloads directory); anything else in those directories is never touched;
 *   - only inside the managed roots, and a symlinked root, app directory or file
 *     is skipped (nothing is ever followed);
 *   - only files older than `minAgeMs` (default 24 h), so the resumable archive
 *     of a failed install survives long enough to be retried;
 *   - never inside `<data>/shared-libs` (the content-addressed lib store and the shared
 *     `uv-cache`): those are not download archives and are not on any sweep root;
 *   - never in a directory that a live installer holds a lease on, and never
 *     while another sweeper is deleting there (see `archive-lease.ts`).
 */

export interface SweepRemoval { path: string; bytes: number; kind: 'archive' | 'partial' | 'staging' }
export interface SweepSkip { path: string; reason: string }
export interface SweepResult {
  dryRun: boolean;
  removedFiles: number;
  bytesFreed: number;
  removed: SweepRemoval[];
  skipped: SweepSkip[];
}
export interface SweepOptions {
  dryRun?: boolean;
  minAgeMs?: number;
  now?: number;
  /** `<root>/*` that hold `downloads/` and `staging/` (legacy `apps/` and the manifest `appstore/` root). */
  appsRoots?: string[];
  /** Individual download directories outside the two layouts above. */
  downloadDirs?: string[];
  /** The signed-registry cache (`archives/`, `staging/`). */
  registryRoot?: string;
}

export const DEFAULT_MIN_AGE_MS = 24 * 60 * 60_000;
const REGISTRY_ARCHIVE = /^[a-z0-9][a-z0-9._-]{0,127}-[0-9a-f]{64}\.tar\.gz$/;
const DOWNLOAD_ARCHIVE = /^[a-z0-9][a-z0-9._-]{0,127}-[0-9a-f]{20}\.(?:tar\.gz|artifact|tar|zip)$/;
/** `.<archive name>.<pid>.<uuid>.part` as written by the downloaders. */
const PARTIAL = /^\.[a-z0-9][a-z0-9._-]*\.\d+\.[0-9a-f-]{36}\.part$/;
const REGISTRY_STAGING = /^[a-z0-9][a-z0-9._-]{0,127}-(\d+)-[0-9a-f-]{36}$/;
const UUID_STAGING = /^[0-9a-f-]{36}$/;

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function realDirectory(dir: string): boolean {
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function treeBytes(dir: string): number {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) stack.push(full);
        else total += fs.lstatSync(full).size;
      } catch { /* vanished */ }
    }
  }
  return total;
}

interface Target { dir: string; kind: 'registry' | 'download' }

function applicable(options: SweepOptions): { targets: Target[]; stagingDirs: Array<{ staging: string; lease: string; registry: boolean }> } {
  const targets: Target[] = [];
  const stagingDirs: Array<{ staging: string; lease: string; registry: boolean }> = [];
  const seen = new Set<string>();
  const add = (dir: string, kind: Target['kind']): void => {
    const key = path.resolve(dir);
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ dir: key, kind });
  };
  const registryRoot = path.resolve(options.registryRoot ?? cacheRoot());
  if (realDirectory(registryRoot)) {
    add(path.join(registryRoot, 'archives'), 'registry');
    stagingDirs.push({ staging: path.join(registryRoot, 'staging'), lease: path.join(registryRoot, 'archives'), registry: true });
  }
  const appsRoots = options.appsRoots ?? [path.join(CORTEX_DATA_DIR, 'apps'), APPS_ROOT];
  for (const appsRoot of appsRoots) {
    if (!realDirectory(appsRoot)) continue;
    let apps: fs.Dirent[] = [];
    try { apps = fs.readdirSync(appsRoot, { withFileTypes: true }); } catch { /* unreadable */ }
    for (const app of apps) {
      if (!app.isDirectory() || app.isSymbolicLink()) continue;
      const appDir = path.join(appsRoot, app.name);
      add(path.join(appDir, 'downloads'), 'download');
      stagingDirs.push({ staging: path.join(appDir, 'staging'), lease: path.join(appDir, 'downloads'), registry: false });
    }
  }
  for (const dir of options.downloadDirs ?? [CUA_DRIVER_DOWNLOADS_DIR]) add(dir, 'download');
  return { targets, stagingDirs };
}

export function sweepArchives(options: SweepOptions = {}): SweepResult {
  const dryRun = options.dryRun === true;
  const now = options.now ?? Date.now();
  const minAgeMs = options.minAgeMs ?? DEFAULT_MIN_AGE_MS;
  const result: SweepResult = { dryRun, removedFiles: 0, bytesFreed: 0, removed: [], skipped: [] };
  const record = (entry: SweepRemoval): void => {
    result.removed.push(entry);
    result.removedFiles += 1;
    result.bytesFreed += entry.bytes;
  };
  const { targets, stagingDirs } = applicable(options);

  for (const target of targets) {
    if (!realDirectory(target.dir)) continue;
    const pattern = target.kind === 'registry' ? REGISTRY_ARCHIVE : DOWNLOAD_ARCHIVE;
    const collect = (): SweepRemoval[] => {
      const found: SweepRemoval[] = [];
      let names: string[] = [];
      try { names = fs.readdirSync(target.dir); } catch { return found; }
      for (const name of names) {
        if (ARCHIVE_LEASE_MARKER_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
        const kind = pattern.test(name) ? 'archive' : PARTIAL.test(name) ? 'partial' : null;
        if (!kind) continue;
        const full = path.join(target.dir, name);
        try {
          const stat = fs.lstatSync(full);
          if (!stat.isFile() || stat.isSymbolicLink()) { result.skipped.push({ path: full, reason: 'not a regular file' }); continue; }
          if (now - stat.mtimeMs < minAgeMs) { result.skipped.push({ path: full, reason: 'too recent' }); continue; }
          found.push({ path: full, bytes: stat.size, kind });
        } catch { /* vanished */ }
      }
      return found;
    };
    if (dryRun) {
      if (foreignLiveLeases(target.dir).length > 0) { result.skipped.push({ path: target.dir, reason: 'install in progress' }); continue; }
      for (const entry of collect()) record(entry);
      continue;
    }
    const ran = withExclusiveDir(target.dir, () => {
      for (const entry of collect()) {
        try { fs.unlinkSync(entry.path); record(entry); } catch { /* vanished or busy */ }
      }
    });
    if (!ran) result.skipped.push({ path: target.dir, reason: 'install in progress' });
  }

  for (const { staging, lease, registry } of stagingDirs) {
    if (!realDirectory(staging)) continue;
    const stale = (): SweepRemoval[] => {
      const found: SweepRemoval[] = [];
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(staging, { withFileTypes: true }); } catch { return found; }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const full = path.join(staging, entry.name);
        const match = registry ? REGISTRY_STAGING.exec(entry.name) : UUID_STAGING.test(entry.name) ? [] : null;
        if (!match) continue;
        try {
          const stat = fs.lstatSync(full);
          const ownerGone = registry && match[1] !== undefined && !pidAlive(Number(match[1]));
          if (!ownerGone && now - stat.mtimeMs < Math.max(minAgeMs, DEFAULT_MIN_AGE_MS)) continue;
          found.push({ path: full, bytes: treeBytes(full), kind: 'staging' });
        } catch { /* vanished */ }
      }
      return found;
    };
    const removeAll = (): void => {
      for (const entry of stale()) {
        if (dryRun) { record(entry); continue; }
        try { fs.rmSync(entry.path, { recursive: true, force: true }); record(entry); } catch { /* busy */ }
      }
    };
    if (dryRun || !realDirectory(lease)) {
      // No lease directory means no installer protocol applies; age (or a dead
      // owner pid for the registry) is the only signal.
      if (!dryRun || foreignLiveLeases(lease).length === 0) removeAll();
      else result.skipped.push({ path: staging, reason: 'install in progress' });
    } else if (!withExclusiveDir(lease, removeAll)) {
      result.skipped.push({ path: staging, reason: 'install in progress' });
    }
  }
  return result;
}

const SWEPT = Symbol.for('cortex.appstore.archiveSweep');

/**
 * Run the sweep once per process, off the hot path: scheduled shortly after the
 * first App Store install starts, so startup never pays for it. Errors are
 * swallowed - the sweep is housekeeping, not part of any install's outcome.
 */
export function scheduleArchiveSweepOnce(delayMs = 10_000): void {
  if (process.env.CORTEX_ARCHIVE_SWEEP === '0') return;
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[SWEPT]) return;
  g[SWEPT] = true;
  const timer = setTimeout(() => { try { sweepArchives(); } catch { /* housekeeping only */ } }, delayMs);
  timer.unref?.();
}

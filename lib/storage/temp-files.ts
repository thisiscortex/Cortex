import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODEX_HOME_DIR, PROJECTS_DIR, STATE_DIR } from '@/lib/paths';
import { CleanupBusyError, CleanupPreviewExpiredError } from './session-cleanup';
import { invalidateStorageUsage } from './scan';
import { measureDirectory } from './walker';
import { isTempCleanupWindow, type CleanupPreview, type CleanupResult, type TempCleanupWindowDays, type TempUsage } from './types';

/**
 * The system temp folders (`/tmp` and `os.tmpdir()`), measured and cleaned for
 * Cortex's own leftovers only. Scratch folders here are written by Cortex, by
 * the agent CLIs it runs and by their uploads/transcodes; a crash or a killed
 * process leaves them behind, so the folder grows until something removes them.
 *
 * Two rules keep this safe, because the folder is shared with the whole system:
 * only a top-level entry whose name starts with one of TEMP_NAME_PREFIXES is
 * ever looked at, and only one the current user owns, that is no symlink and
 * that has not changed inside the chosen window. Nothing takes a path from the
 * request: the candidate list is built here and a token redeems exactly it.
 */

/**
 * Names Cortex, its agent CLIs and their helpers create in a temp folder.
 * Everything else in there belongs to another program and is never touched.
 */
export const TEMP_NAME_PREFIXES = [
  // Cortex itself: council workspaces, verifier and builder scratch, app staging.
  'cortex-',
  'cortex.',
  'w3i-',
  // Claude: the CLI's per-user scratch root (claude-<uid>), uploads, the MCP browser bridge.
  'claude-',
  'cc-socks',
  'ccd-ssh.',
  // Codex: app tools, browser use, uploads and transcodes.
  'codex-',
  // Local speech: whisper transcodes.
  'local-whisper-',
  // Computer use driver scratch.
  'cua-',
] as const;

/**
 * Folders that are only a holder: every agent session of this user shares them, so
 * deleting one would take live scratch with it. The unit is the folder one level
 * further in (`claude-<uid>/s/<session>`), which carries that session's own mtime.
 */
export function isTempContainer(name: string, depth: number): boolean {
  if (depth === 0) return /^claude-\d+$/.test(name);
  if (depth === 1) return name === 's';
  return false;
}

const MAX_CONTAINER_DEPTH = 2;
const DAY_MS = 86_400_000;
const PREVIEW_TTL_MS = 10 * 60_000;
const EXAMPLE_COUNT = 5;
/** A shared temp folder can hold thousands of entries; measuring every match is enough work already. */
export const MAX_TEMP_ENTRIES = 500;

export interface TempEntry {
  /**
   * The entry's name relative to its temp root (`cortex-council-ab`, or
   * `claude-501/s/<session>` inside a container). The panel never sees the full path.
   */
  name: string;
  /** Resolved absolute path, used here only. */
  dir: string;
  bytes: number;
  mtimeMs: number;
}

export interface TempDeps {
  now: () => number;
  /**
   * Folders that must survive even when they sit in a temp root and match the
   * allow-list: Cortex's own state and data dirs and the provider homes. A user
   * can point `CORTEX_PROJECT_DIR` into `/tmp`, and an app that has been closed
   * for a day would otherwise look exactly like a leftover.
   */
  inUse: () => string[];
  /** The temp folders to look at, already deduplicated. */
  roots: () => string[];
  /** Entries of one folder; a folder that cannot be read contributes nothing. */
  readdir: (dir: string) => Promise<string[]>;
  lstat: (target: string) => Promise<fs.Stats>;
  /** Size of one matched entry. */
  measure: (dir: string) => Promise<number>;
  /** Owner the entry must have; a file of another user is left alone. */
  uid: () => number;
  remove: (dir: string) => Promise<void>;
}

/** `/tmp` plus `os.tmpdir()` (the same folder on Linux, a per-user one on macOS), each once. */
export function tempRoots(): string[] {
  const candidates = [os.tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])];
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const candidate of candidates) {
    let resolved = path.resolve(candidate);
    try { resolved = fs.realpathSync(resolved); } catch { continue; }
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    roots.push(resolved);
  }
  return roots;
}

export function isCortexTempName(name: string): boolean {
  return TEMP_NAME_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export function defaultTempDeps(): TempDeps {
  return {
    now: Date.now,
    inUse: () => [STATE_DIR, PROJECTS_DIR, CODEX_HOME_DIR, os.homedir()],
    roots: tempRoots,
    readdir: (dir) => fs.promises.readdir(dir),
    lstat: (target) => fs.promises.lstat(target),
    measure: async (dir) => (await measureDirectory(dir)).bytes,
    uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
    remove: (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 2 }),
  };
}

/**
 * The leftovers of Cortex and its agents in the temp folders, oldest first.
 * A symlink, another user's entry and anything outside the name allow-list are
 * skipped; a shared holder is replaced by its per-session children.
 */
export async function listTempEntries(deps: TempDeps = defaultTempDeps()): Promise<TempEntry[]> {
  const uid = deps.uid();
  const protect = resolveAll(deps.inUse());
  const entries: TempEntry[] = [];

  const walk = async (root: string, relative: string, depth: number): Promise<void> => {
    const dir = relative ? path.join(root, relative) : root;
    const names = (await deps.readdir(dir).catch(() => [] as string[]))
      .filter((name) => name !== '.' && name !== '..' && !name.includes(path.sep))
      .filter((name) => depth > 0 || isCortexTempName(name))
      .sort();
    for (const name of names) {
      if (entries.length >= MAX_TEMP_ENTRIES) return;
      const child = path.join(dir, name);
      const childRelative = relative ? path.join(relative, name) : name;
      let stat: fs.Stats;
      try { stat = await deps.lstat(child); } catch { continue; }
      if (stat.isSymbolicLink() || (uid >= 0 && stat.uid !== uid)) continue;
      if (stat.isDirectory() && depth < MAX_CONTAINER_DEPTH && isTempContainer(name, depth)) {
        await walk(root, childRelative, depth + 1);
        continue;
      }
      // A folder Cortex or a provider is living in only looks like a leftover.
      if (holdsInUse(child, protect)) continue;
      const bytes = await deps.measure(child).catch(() => 0);
      entries.push({ name: childRelative, dir: child, bytes, mtimeMs: stat.mtimeMs });
    }
  };

  for (const root of deps.roots()) {
    if (entries.length >= MAX_TEMP_ENTRIES) break;
    await walk(root, '', 0);
  }
  return entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
}

/** What the Storage panel shows for the group; undefined when there is nothing of ours in there. */
export async function measureTempFiles(deps: TempDeps = defaultTempDeps()): Promise<TempUsage | null> {
  const entries = await listTempEntries(deps);
  if (entries.length === 0) return null;
  return { entryCount: entries.length, bytes: entries.reduce((total, entry) => total + entry.bytes, 0) };
}

interface Pending { at: number; days: TempCleanupWindowDays; entries: TempEntry[] }
const g = globalThis as typeof globalThis & { __cortexStorageTempCleanup?: { previews: Map<string, Pending>; running: boolean } };
const store = () => (g.__cortexStorageTempCleanup ??= { previews: new Map(), running: false });

const eligible = (entry: TempEntry, cutoff: number) => entry.mtimeMs <= cutoff;

/**
 * `/var` and `/private/var` name the same folder on macOS, so compare resolved
 * paths. A folder that does not exist yet still resolves: its deepest existing
 * ancestor is resolved and the rest appended.
 */
function real(dir: string): string {
  let absolute = path.resolve(dir);
  const rest: string[] = [];
  for (;;) {
    try { return path.join(fs.realpathSync(absolute), ...rest); } catch { /* try the parent */ }
    const parent = path.dirname(absolute);
    if (parent === absolute) return path.resolve(dir);
    rest.unshift(path.basename(absolute));
    absolute = parent;
  }
}

function resolveAll(dirs: string[]): string[] {
  return dirs.filter(Boolean).map(real);
}

const within = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** True when `dir` is one of the in-use folders, holds one, or lives inside one. */
function holdsInUse(dir: string, protect: string[]): boolean {
  const target = real(dir);
  return protect.some((used) => used === target || within(target, used) || within(used, target));
}

/** Belt and braces before a delete: the target must still sit below a temp root, never be one. */
function insideTempRoot(dir: string, roots: string[]): boolean {
  const target = real(dir);
  return roots.some((root) => within(real(root), target));
}

/** Lists what a cleanup would remove. Nothing is deleted; the token redeems exactly this list. */
export async function previewTempCleanup(days: TempCleanupWindowDays, deps: TempDeps = defaultTempDeps()): Promise<CleanupPreview> {
  if (!isTempCleanupWindow(days)) throw new Error('unsupported temp cleanup window');
  const now = deps.now();
  const cutoff = now - days * DAY_MS;
  const candidates = (await listTempEntries(deps)).filter((entry) => eligible(entry, cutoff));

  const s = store();
  for (const [token, pending] of s.previews) if (now - pending.at > PREVIEW_TTL_MS) s.previews.delete(token);
  while (s.previews.size >= 4) {
    const oldest = s.previews.keys().next().value;
    if (oldest === undefined) break;
    s.previews.delete(oldest);
  }
  const token = randomBytes(12).toString('base64url');
  s.previews.set(token, { at: now, days, entries: candidates });

  // The largest leftovers are the most useful examples of what goes.
  const examples = [...candidates]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, EXAMPLE_COUNT)
    .map((entry) => ({ title: entry.name, bytes: entry.bytes }));
  return {
    token,
    olderThanDays: days,
    count: candidates.length,
    bytes: candidates.reduce((total, entry) => total + entry.bytes, 0),
    examples,
  };
}

/**
 * Removes the previewed leftovers that are still untouched. Each one is re-checked
 * at delete time: a folder a running process has written to since the preview is
 * skipped, and so is anything that stopped matching the allow-list.
 */
export async function runTempCleanup(token: string, deps: TempDeps = defaultTempDeps()): Promise<CleanupResult> {
  const s = store();
  const pending = s.previews.get(token);
  if (!pending || deps.now() - pending.at > PREVIEW_TTL_MS) {
    s.previews.delete(token);
    throw new CleanupPreviewExpiredError('This cleanup preview has expired. Review it again.');
  }
  if (s.running) throw new CleanupBusyError('Another temporary-file cleanup is already running.');
  s.running = true;
  s.previews.delete(token);

  const uid = deps.uid();
  const result: CleanupResult = { removedCount: 0, skippedCount: 0, failedCount: 0, freedBytes: 0 };
  try {
    const cutoff = deps.now() - pending.days * DAY_MS;
    for (const entry of pending.entries) {
      let current: fs.Stats;
      try { current = await deps.lstat(entry.dir); } catch { result.skippedCount += 1; continue; }
      const stillOurs = isCortexTempName(entry.name.split(path.sep)[0])
        && insideTempRoot(entry.dir, deps.roots())
        && !holdsInUse(entry.dir, resolveAll(deps.inUse()))
        && !current.isSymbolicLink()
        && (uid < 0 || current.uid === uid);
      if (!stillOurs || !eligible({ ...entry, mtimeMs: current.mtimeMs }, cutoff)) { result.skippedCount += 1; continue; }
      try {
        const bytes = await deps.measure(entry.dir).catch(() => entry.bytes);
        await deps.remove(entry.dir);
        result.removedCount += 1;
        result.freedBytes += bytes;
      } catch { result.failedCount += 1; }
    }
    return result;
  } finally {
    s.running = false;
    if (result.removedCount > 0 || result.failedCount > 0) invalidateStorageUsage();
  }
}

export function resetTempCleanupForTest(): void { g.__cortexStorageTempCleanup = undefined; }

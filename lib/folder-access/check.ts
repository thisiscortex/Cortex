import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { protectedFolderArea, type ProtectedFolderArea } from './area';

/**
 * Whether this app can read a session folder before a CLI is started in it.
 *
 * macOS checks Desktop/Documents/Downloads/iCloud/volume access against the
 * responsible app (Cortex or W3I), and the Next server and every CLI it spawns
 * inherit that app's grants. So a read from this process predicts what Codex or
 * Claude will hit. Without the grant the CLI fails late with a bare
 * "Operation not permitted (os error 1)".
 *
 * - Only folders in a protected area are probed; everything else is `ok`
 *   without touching the disk.
 * - The first probe of an undecided area makes macOS show its own permission
 *   prompt, and the read blocks until the user answers. The probe is async (the
 *   event loop never waits on it) and concurrent checks of one folder share a
 *   single probe, so the small libuv pool is not filled with blocked reads.
 *  - Nothing is cached: a granted read costs well under a millisecond, and a
 *   cached answer would miss a grant or revocation made since. Nothing is
 *   persisted either: another app's grant must never count for this one.
 */
export type FolderAccessStatus = 'ok' | 'denied' | 'missing' | 'pending' | 'unknown';

export interface FolderAccessResult {
  status: FolderAccessStatus;
  /** Null when macOS does not gate the folder (or not on macOS). */
  area: ProtectedFolderArea | null;
  path: string;
}

export interface FolderAccessDeps {
  platform: NodeJS.Platform;
  home: string;
  realpath: (target: string) => Promise<string>;
  /** Opens the folder and reads one entry; rejects with the fs error. */
  probe: (target: string) => Promise<void>;
}

/** How long a send waits for the user to answer a macOS prompt. */
export const SEND_PROBE_TIMEOUT_MS = 60_000;
/** A passive check (session opened) must not hold the UI on a prompt. */
export const PASSIVE_PROBE_TIMEOUT_MS = 1_500;
interface FolderAccessRegistry {
  inflight: Map<string, Promise<FolderAccessStatus>>;
}

// Module state is duplicated per Next route bundle; one process-wide registry
// keeps both send routes and the passive endpoint on one in-flight probe per folder.
const globalState = globalThis as typeof globalThis & { __cortexFolderAccess?: FolderAccessRegistry };
function registry(): FolderAccessRegistry {
  globalState.__cortexFolderAccess ??= { inflight: new Map() };
  return globalState.__cortexFolderAccess;
}

/**
 * Dev/verifier only, ignored in production builds: a file listing folder
 * prefixes (one per line) to report as denied, so the blocked flow can be
 * exercised without changing real macOS grants. Re-read on every probe, so
 * editing the file simulates granting access.
 */
export const FOLDER_ACCESS_DENY_OVERRIDE_ENV = 'CORTEX_FOLDER_ACCESS_DENY_FILE';

export function overrideDeniesFolder(target: string, env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === 'production') return false;
  const file = env[FOLDER_ACCESS_DENY_OVERRIDE_ENV]?.trim();
  if (!file) return false;
  let lines: string[];
  try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch { return false; }
  return lines.map((line) => line.trim().replace(/\/+$/, '')).filter(Boolean)
    .some((prefix) => target === prefix || target.startsWith(`${prefix}/`));
}

const defaultDeps: FolderAccessDeps = {
  platform: process.platform,
  home: os.homedir(),
  realpath: (target) => fs.promises.realpath(target),
  probe: async (target) => {
    if (overrideDeniesFolder(target)) {
      throw Object.assign(new Error(`EPERM: operation not permitted (dev override), opendir '${target}'`), { code: 'EPERM' });
    }
    const dir = await fs.promises.opendir(target);
    try {
      await dir.read();
    } finally {
      await dir.close().catch(() => undefined);
    }
  },
};

function statusForError(error: unknown): FolderAccessStatus {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'EPERM' || code === 'EACCES') return 'denied';
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
  return 'unknown';
}

async function resolveTarget(cwd: string, deps: FolderAccessDeps): Promise<string> {
  const resolved = path.resolve(cwd);
  // A symlink elsewhere can point into a protected area; classify the target.
  try {
    return await deps.realpath(resolved);
  } catch {
    return resolved;
  }
}

function sharedProbe(target: string, deps: FolderAccessDeps): Promise<FolderAccessStatus> {
  const state = registry();
  const existing = state.inflight.get(target);
  if (existing) return existing;
  const probe = deps.probe(target)
    .then((): FolderAccessStatus => 'ok', statusForError)
    .finally(() => { state.inflight.delete(target); });
  state.inflight.set(target, probe);
  return probe;
}

export async function checkFolderAccess(
  cwd: string | null | undefined,
  options: { timeoutMs?: number; deps?: Partial<FolderAccessDeps> } = {},
): Promise<FolderAccessResult> {
  const deps: FolderAccessDeps = { ...defaultDeps, ...options.deps };
  const raw = typeof cwd === 'string' ? cwd.trim() : '';
  if (!raw || deps.platform !== 'darwin') return { status: 'ok', area: null, path: raw };
  const target = await resolveTarget(raw, deps);
  const area = protectedFolderArea(target, deps.home) ?? protectedFolderArea(path.resolve(raw), deps.home);
  if (!area) return { status: 'ok', area: null, path: target };

  const timeoutMs = options.timeoutMs ?? SEND_PROBE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<FolderAccessStatus>((resolve) => {
    timer = setTimeout(() => resolve('pending'), timeoutMs);
  });
  try {
    const status = await Promise.race([sharedProbe(target, deps), timeout]);
    return { status, area, path: target };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Test-only: forget in-flight probes. */
export function resetFolderAccessState(): void {
  registry().inflight.clear();
}

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { invalidateStorageUsage } from './scan';
import { CLEANUP_WINDOWS_DAYS, type CleanupPreview, type CleanupProvider, type CleanupResult, type CleanupWindowDays } from './types';

/**
 * Shared preview -> token -> run flow for inactive-session cleanup. It only
 * knows the providers named in CleanupProvider; each one supplies its own
 * listing, liveness check and delete (claude-cleanup.ts, codex-cleanup.ts).
 * The request carries no path: candidates are listed by the provider's deps,
 * and a token only redeems the list previewed for the same provider.
 */
const DAY_MS = 86_400_000;
const PREVIEW_TTL_MS = 10 * 60_000;
const MAX_PREVIEWS = 4;
const EXAMPLE_COUNT = 5;

export interface CleanupSession {
  slug: string;
  sessionId: string;
  /** The session's live transcript file; its mtime is the last activity. */
  file: string;
  mtimeMs: number;
  /** Size of the transcript alone; artifacts are measured by `sessionBytes`. */
  fileBytes: number;
}

export interface CleanupDeps {
  provider: CleanupProvider;
  now: () => number;
  projectsDir: string;
  liveDir: string;
  list: (projectsDir: string) => Promise<CleanupSession[]>;
  live: (liveDir: string) => Set<string>;
  hasActiveTurn: (sessionId: string) => boolean;
  sessionBytes: (session: CleanupSession) => Promise<number>;
  title: (session: CleanupSession) => string;
  remove: (session: CleanupSession) => Promise<void>;
}

interface Pending { at: number; provider: CleanupProvider; days: CleanupWindowDays; sessions: CleanupSession[] }
const g = globalThis as typeof globalThis & { __cortexStorageCleanup?: { previews: Map<string, Pending>; running: boolean } };
const store = () => (g.__cortexStorageCleanup ??= { previews: new Map(), running: false });

export function isCleanupWindow(value: unknown): value is CleanupWindowDays {
  return (CLEANUP_WINDOWS_DAYS as readonly unknown[]).includes(value);
}

function eligible(session: CleanupSession, cutoff: number, deps: CleanupDeps, live: Set<string>): boolean {
  return session.mtimeMs <= cutoff && !live.has(session.sessionId) && !deps.hasActiveTurn(session.sessionId);
}

/** Lists what a cleanup would remove. Nothing is deleted; the token redeems exactly this list. */
export async function previewCleanup(days: CleanupWindowDays, deps: CleanupDeps): Promise<CleanupPreview> {
  const now = deps.now();
  const live = deps.live(deps.liveDir);
  const cutoff = now - days * DAY_MS;
  const candidates = (await deps.list(deps.projectsDir)).filter((s) => eligible(s, cutoff, deps, live))
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  let bytes = 0;
  const sizes: number[] = [];
  for (const session of candidates) {
    const size = await deps.sessionBytes(session);
    sizes.push(size);
    bytes += size;
  }

  const s = store();
  for (const [token, pending] of s.previews) if (now - pending.at > PREVIEW_TTL_MS) s.previews.delete(token);
  while (s.previews.size >= MAX_PREVIEWS) {
    const oldest = s.previews.keys().next().value;
    if (oldest === undefined) break;
    s.previews.delete(oldest);
  }
  const token = randomBytes(12).toString('base64url');
  s.previews.set(token, { at: now, provider: deps.provider, days, sessions: candidates });

  // The largest sessions are the most useful examples of what goes.
  const examples = candidates
    .map((session, index) => ({ session, bytes: sizes[index] }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, EXAMPLE_COUNT)
    .map(({ session, bytes: size }) => ({ title: deps.title(session), bytes: size }));

  return { token, olderThanDays: days, count: candidates.length, bytes, examples };
}

export class CleanupBusyError extends Error {}
export class CleanupPreviewExpiredError extends Error {}

/** Removes the previewed sessions that are still inactive. A session that woke up since the preview is skipped. */
export async function runCleanup(token: string, deps: CleanupDeps, signal?: AbortSignal): Promise<CleanupResult> {
  const s = store();
  const pending = s.previews.get(token);
  if (!pending || pending.provider !== deps.provider || deps.now() - pending.at > PREVIEW_TTL_MS) {
    // A token minted for another provider stays valid for that provider.
    if (!pending || pending.provider === deps.provider) s.previews.delete(token);
    throw new CleanupPreviewExpiredError('This cleanup preview has expired. Review it again.');
  }
  if (s.running) throw new CleanupBusyError('Another storage cleanup is already running.');
  s.running = true;
  s.previews.delete(token);

  const result: CleanupResult = { removedCount: 0, skippedCount: 0, failedCount: 0, freedBytes: 0 };
  try {
    const cutoff = deps.now() - pending.days * DAY_MS;
    for (const session of pending.sessions) {
      if (signal?.aborted) { result.skippedCount += 1; continue; }
      const live = deps.live(deps.liveDir);
      let current: fs.Stats;
      try { current = await fs.promises.lstat(session.file); } catch { result.skippedCount += 1; continue; }
      // Re-check at delete time: the preview may be minutes old.
      if (!current.isFile() || !eligible({ ...session, mtimeMs: current.mtimeMs }, cutoff, deps, live)) {
        result.skippedCount += 1;
        continue;
      }
      try {
        const size = await deps.sessionBytes(session);
        await deps.remove(session);
        result.removedCount += 1;
        result.freedBytes += size;
      } catch {
        result.failedCount += 1;
      }
    }
    return result;
  } finally {
    s.running = false;
    if (result.removedCount > 0 || result.failedCount > 0) invalidateStorageUsage();
  }
}

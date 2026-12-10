// Which of the two source flows a Builder target's Develop checkout follows.
//
// "private" — the upstream repository is private. The install clones it with
// a thisiscortex-minted read token, squashes the history into one Builder
// commit and the user pushes it to a private repository of their own. Upstream
// changes arrive through Builder's own three-way merge (see upstream.ts).
//
// "fork" — the upstream repository is public. The install clones it
// anonymously and keeps upstream history; the user's GitHub repository is a
// fork of the official one (and Builder stars the official repository), so
// upstream merges are ordinary merges with shared history.
//
// A checkout keeps the mode it was created in (recorded in its `.git`, never
// pushed): a squashed private checkout cannot become a fork later, so making
// the official repository public only changes the flow of new installs and of
// an explicit source clean. Only targets that opt in (`source.forkWhenPublic`)
// ever use the fork flow.
//
// Dependency-free apart from node and the target type, so
// lib/cortex-develop-source.ts can import it without a cycle.

import fs from 'fs';
import path from 'path';
import type { BuilderTarget } from './target-types';

export type SourceMode = 'fork' | 'private';

/** Where Builder remembers the upstream commit a checkout was cut from and the
 *  mode it was created in. Lives inside `.git`, so it is never pushed. */
export const UPSTREAM_STATE_FILE = 'cortex-builder-upstream.json';

/** Testing/rollout override: `fork` or `private` forces the flow for new
 *  installs; anything else (or unset) means "probe GitHub". */
export const SOURCE_MODE_ENV = 'CORTEX_BUILDER_SOURCE_MODE';

const REPOSITORY_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;

function officialOverride(target: BuilderTarget): string | null {
  const name = target.source.officialRepoEnvVar ? process.env[target.source.officialRepoEnvVar]?.trim() : '';
  return name && REPOSITORY_NAME.test(name) && !name.split('/')[1].startsWith('.') ? name : null;
}

/** owner/repo the target's source is cut from: what a fork forks, what
 *  Builder stars and what upstream merges come from. */
export function officialRepository(target: BuilderTarget): string {
  return officialOverride(target) || target.source.officialRepo;
}

/** Clone URL of officialRepository(). */
export function officialCloneUrl(target: BuilderTarget): string {
  const explicit = target.source.repositoryUrlEnvVar ? process.env[target.source.repositoryUrlEnvVar]?.trim() : '';
  if (explicit) return explicit;
  const override = officialOverride(target);
  return override ? `https://github.com/${override}.git` : target.source.repositoryUrl;
}

const PROBE_TTL_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 8_000;
const probeCache = new Map<string, { mode: SourceMode; at: number }>();

function forcedMode(): SourceMode | null {
  const value = process.env[SOURCE_MODE_ENV]?.trim().toLowerCase();
  return value === 'fork' || value === 'private' ? value : null;
}

/** Anonymous GET of the official repository: GitHub answers 200 with
 *  `private: false` only for a public repository, and 404 for a private one.
 *  Any other outcome (offline, rate limited) falls back to the private flow,
 *  which is the one that works without the repository being public. */
async function probeOfficialVisibility(officialRepo: string): Promise<SourceMode> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.github.com/repos/${officialRepo}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Cortex-Builder',
      },
      signal: controller.signal,
    });
    if (response.status !== 200) return 'private';
    const body = await response.json().catch(() => null) as { private?: unknown; full_name?: unknown } | null;
    const sameRepo = typeof body?.full_name === 'string' && body.full_name.toLowerCase() === officialRepo.toLowerCase();
    return sameRepo && body?.private === false ? 'fork' : 'private';
  } catch {
    return 'private';
  } finally {
    clearTimeout(timer);
  }
}

/** The flow a NEW checkout of this target should use right now. */
export async function resolveSourceMode(target: BuilderTarget): Promise<SourceMode> {
  if (!target.source.forkWhenPublic) return 'private';
  const forced = forcedMode();
  if (forced) return forced;
  const official = officialRepository(target);
  const cached = probeCache.get(official);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.mode;
  const mode = await probeOfficialVisibility(official);
  probeCache.set(official, { mode, at: Date.now() });
  return mode;
}

/** Non-blocking variant for status polling: the forced or cached mode, else
 *  null while a probe runs in the background. */
export function peekSourceMode(target: BuilderTarget): SourceMode | null {
  if (!target.source.forkWhenPublic) return 'private';
  const forced = forcedMode();
  if (forced) return forced;
  const cached = probeCache.get(officialRepository(target));
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.mode;
  void resolveSourceMode(target);
  return cached?.mode ?? null;
}

/** Test hook: forget probe results. */
export function clearSourceModeCache(): void {
  probeCache.clear();
}

function stateFilePath(workspace: string): string {
  return path.join(workspace, '.git', UPSTREAM_STATE_FILE);
}

/** The mode an existing checkout was created in. Checkouts made before the
 *  fork flow existed have no `mode` and are private by construction. */
export function workspaceSourceMode(workspace: string): SourceMode {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFilePath(workspace), 'utf8')) as { mode?: unknown };
    return parsed.mode === 'fork' ? 'fork' : 'private';
  } catch {
    return 'private';
  }
}

/** Writes the initial upstream state of a freshly prepared checkout. */
export function writeInitialUpstreamState(workspace: string, base: string, branch: string, mode: SourceMode): void {
  if (!/^[a-f0-9]{40}$/i.test(base)) return;
  fs.writeFileSync(
    stateFilePath(workspace),
    `${JSON.stringify({ base, branch, pending: null, mode })}\n`,
    { mode: 0o600 },
  );
}

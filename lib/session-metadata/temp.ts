import fs from 'node:fs';
import type { EngineKind } from '@/lib/engines/types';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import type { Project } from '@/lib/types';
import { locateMetadataSessionCwd } from './resolve';
import { isTemporaryDirectory, temporaryRootSlugs } from './temp-roots';

export { isTemporaryDirectory } from './temp-roots';

/** Cheap prefilter on the cwd-derived slug; only these projects pay for resolution. */
function looksTemporary(slug: string): boolean {
  const value = process.platform === 'win32' ? slug.toLowerCase() : slug;
  return temporaryRootSlugs().some((rootSlug) => {
    const prefix = process.platform === 'win32' ? rootSlug.toLowerCase() : rootSlug;
    return value === prefix || value.startsWith(`${prefix}-`);
  });
}

/** The dead temp directories that make a project stale, or null when it is live. */
function staleTemporaryPaths(provider: EngineKind, project: Project): string[] | null {
  if (!looksTemporary(project.slug)) return null;
  const missing = new Set<string>();
  for (const session of project.sessions) {
    const located = locateMetadataSessionCwd(provider, project.slug, session.sessionId);
    if (located.cwd) return null;
    if (located.missing && !isTemporaryDirectory(located.missing)) return null;
    if (located.missing) missing.add(located.missing);
  }
  return [...missing];
}

/**
 * A project left behind in a temp folder that no longer exists (voice relays,
 * scratch checks, test runs) is noise in the sidebar. One that still exists is
 * live work and stays; a slug that only resembles a temp path stays too.
 */
export function isStaleTemporaryProject(provider: EngineKind, project: Project): boolean {
  return staleTemporaryPaths(provider, project) !== null;
}

interface StaleVerdict {
  readonly signature: string;
  readonly missing: readonly string[];
  readonly checkedAt: number;
}

// A relocated folder has no path to stat, so a remembered verdict still expires.
const STALE_VERDICT_TTL_MS = 5 * 60_000;
const staleVerdicts = new Map<string, Map<string, StaleVerdict>>();

/**
 * Catalog rescans repeat this for every dead project, and each one walks all of
 * its sessions through the full resolver. Only stale verdicts are remembered:
 * a live project already stops at its first session. A verdict lasts until a
 * session changes or one of its dead directories comes back.
 */
export function withoutStaleTemporaryProjects<T extends Project>(provider: EngineKind, projects: T[]): T[] {
  const scope = `${provider}\0${sessionCatalogProviderHome(provider)}`;
  const previous = staleVerdicts.get(scope);
  const next = new Map<string, StaleVerdict>();
  const now = Date.now();
  const kept = projects.filter((project) => {
    if (!looksTemporary(project.slug)) return true;
    const signature = project.sessions.map((session) => `${session.sessionId}:${session.mtime}`).join('\0');
    const verdict = previous?.get(project.slug);
    if (verdict && verdict.signature === signature && now - verdict.checkedAt < STALE_VERDICT_TTL_MS
      && !verdict.missing.some((directory) => fs.existsSync(directory))) {
      next.set(project.slug, verdict);
      return false;
    }
    const missing = staleTemporaryPaths(provider, project);
    if (!missing) return true;
    next.set(project.slug, { signature, missing, checkedAt: now });
    return false;
  });
  staleVerdicts.set(scope, next);
  return kept;
}

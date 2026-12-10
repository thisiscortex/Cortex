/**
 * Shared, environment-agnostic release-tag helpers (no Node built-ins), so
 * both the server-side updater (lib/app-updater.ts) and the client-side
 * update UI (components/SessionsApp.tsx) format tags identically.
 */

// Strip any word-prefix like "cortex-v" or just "v" before the version number,
// so a raw GitHub tag becomes a bare dotted version ("cortex-v1.0.19" -> "1.0.19").
export function normalizeTag(tag: string): string {
  return tag.trim().replace(/^[a-z]+-/i, '').replace(/^v/i, '');
}

/**
 * Extract the tag from GitHub's successful `/releases/latest` redirect.
 *
 * Repositories with no stable release redirect `/releases/latest` back to
 * `/releases` (for example when they contain prereleases only). Treat that as
 * "no latest release" instead of accidentally using the word `releases` as a
 * version tag. The repository is checked as well so an unexpected cross-repo
 * redirect cannot switch update channels.
 */
export function latestReleaseTagFromRedirect(location: string, publicRepo: string): string | null {
  try {
    const url = new URL(location, 'https://github.com');
    if (url.origin !== 'https://github.com') return null;

    const repoParts = publicRepo.split('/');
    const pathParts = url.pathname.split('/').filter(Boolean);
    if (
      repoParts.length !== 2
      || pathParts.length !== 5
      || pathParts[0].toLowerCase() !== repoParts[0].toLowerCase()
      || pathParts[1].toLowerCase() !== repoParts[1].toLowerCase()
      || pathParts[2] !== 'releases'
      || pathParts[3] !== 'tag'
    ) {
      return null;
    }

    const tag = decodeURIComponent(pathParts[4]).trim();
    return tag && !tag.includes('/') ? tag : null;
  } catch {
    return null;
  }
}

/** Compare dotted numeric release tags, failing closed on malformed input. */
export function isNewerReleaseTag(current: string, latest: string): boolean {
  const a = normalizeTag(current);
  const b = normalizeTag(latest);
  const dottedNumeric = /^\d+(?:\.\d+)*$/;
  if (!dottedNumeric.test(a) || !dottedNumeric.test(b)) return false;

  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (y > x) return true;
    if (y < x) return false;
  }
  return false;
}

// Format a raw tag for display, e.g. "cortex-v1.0.19" -> "v1.0.19". Returns an
// empty string for an empty/missing tag so callers can fall back cleanly.
export function displayTag(tag: string | null | undefined): string {
  if (!tag) return '';
  const normalized = normalizeTag(tag);
  return normalized ? `v${normalized}` : '';
}

import { sharedUvCacheDir } from './paths';

/**
 * Environment that makes every uv Cortex launches share ONE wheel cache and
 * hardlink from it, so two venvs that need the same torch hold one copy on disk.
 *
 * A value already present in `base` (the user's own `UV_CACHE_DIR`, or an app's
 * own choice) wins: Cortex never overrides a runtime's explicit cache policy.
 * Hardlinks need the cache and the venv on the same volume; uv falls back to a
 * copy by itself otherwise (and warns), which `dedupeRoots` can fix later.
 */
export function sharedLibsEnvironment(base: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  if (!base.UV_CACHE_DIR) env.UV_CACHE_DIR = sharedUvCacheDir();
  if (!base.UV_LINK_MODE) env.UV_LINK_MODE = 'hardlink';
  return env;
}

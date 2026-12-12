import type { CortexAppManifest } from '../manifest';
import { appPaths } from '../paths';
import { readJsonFile } from '../fs';
import { ensureAppSecrets } from './secrets';
import { portEnvironment } from './supervisor';
import { sharedModelEnvironment } from '../../models/stores';
import { sharedLibsEnvironment } from '../../shared-libs/environment';
import { ollamaBaseUrl } from '../../models/ollama-client';

/** Build the stable app-owned environment shared by install and restarts. */
export function stackEnvironment(
  manifest: CortexAppManifest,
  ports: Record<string, number>,
): Record<string, string> {
  const paths = appPaths(manifest.id);
  const sourceEnv: Record<string, string> = {};
  for (const source of manifest.install.sources) {
    const prefix = `CORTEX_SOURCE_${source.id.replace(/-/g, '_').toUpperCase()}_COMMIT`;
    sourceEnv[prefix] = source.commit;
    sourceEnv[`${prefix}_SHORT`] = source.commit.slice(0, 12);
  }
  const stored = readJsonFile<Record<string, unknown>>(paths.settingsFile) ?? {};
  const settingsEnv: Record<string, string> = {};
  for (const [name, key] of Object.entries(manifest.install.compose?.settingsEnv ?? {})) {
    const value = stored[key];
    settingsEnv[name] = value === undefined || value === null ? '' : String(value);
  }
  return {
    CORTEX_APP_ID: manifest.id,
    CORTEX_APP_CURRENT_DIR: paths.current,
    CORTEX_APP_DATA_DIR: paths.data,
    CORTEX_APP_RUNTIME_DIR: paths.runtime,
    ...sharedModelEnvironment(ollamaBaseUrl()),
    // One uv cache + hardlink mode for every app; an explicit UV_* in Cortex's own env wins, and so do the settings below.
    ...sharedLibsEnvironment(),
    ...sourceEnv,
    ...settingsEnv,
    ...ensureAppSecrets(manifest.id, manifest.install.secrets),
    ...portEnvironment(manifest.run.managed?.services ?? [], ports),
  };
}

/**
 * Git's command-scoped config environment belongs to the process that created
 * it. Desktop hosts such as Codex use these variables for their own credential
 * helpers; forwarding a partial set to an App Store child can both leak host
 * policy and make Git fail (empty values are dropped by Windows process envs).
 */
const TRANSIENT_GIT_CONFIG =
  /^(?:GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CONFIG_(?:KEY|VALUE)_\d+)$/i;

export function withoutTransientGitConfigEnvironment<
  T extends Record<string, string | undefined>,
>(env: T): T {
  const result = { ...env };
  for (const key of Object.keys(result)) {
    if (TRANSIENT_GIT_CONFIG.test(key)) delete result[key];
  }
  return result;
}

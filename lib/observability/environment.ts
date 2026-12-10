/** Host reporting grants and build credentials never belong to provider/app
 * children. Mutates only the caller's already-owned environment copy. */
export function scrubReportingEnvironment<T extends Record<string, string | undefined>>(env: T): T {
  for (const key of Object.keys(env)) if (/^(?:ELECTRON_OBSERVABILITY_|CORTEX_SENTRY_)/i.test(key)
    || key.toUpperCase() === 'SENTRY_AUTH_TOKEN') delete env[key];
  return env;
}

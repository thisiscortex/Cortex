/** Grace after a provider-reported reset before re-reading, so the provider has rolled the window. */
export const QUOTA_RESET_GRACE_MS = 1_000;
/**
 * A pushed observation comes from the headers of a request made at the start of a model
 * call, so it does not yet count that call's own usage. Serve it only briefly: while a turn
 * runs, further pushes keep it current; once the turn ends the next read fetches the final value.
 */
export const QUOTA_INGEST_TTL_MS = 5_000;

export interface QuotaLoaderOptions<T> {
  /** Provider-reported reset times (epoch seconds) in a value; the cache expires at the earliest future one. */
  resetTimes?: (value: T) => number[];
  /** Combine an ingested observation with the last known value (e.g. a single-window event). */
  merge?: (previous: T | null, next: T) => T;
}

/** Earliest future reset (ms) among epoch-second reset times, or null when none is ahead. */
export function earliestFutureResetMs(resetTimes: number[], now = Date.now()): number | null {
  const future = resetTimes.filter((seconds) => Number.isFinite(seconds) && seconds > 0 && seconds * 1000 > now);
  return future.length ? Math.min(...future) * 1000 : null;
}

/**
 * Coalesce concurrent reads and briefly cache failures too (including explicit refresh polling).
 * A cached value never outlives the earliest window reset it reports, and observations pushed by
 * running turns (`ingest`) replace the cache without a provider request.
 */
export function createQuotaLoader<T>(
  load: () => Promise<T | null>,
  ttlMs = 30_000,
  label = 'quota',
  options: QuotaLoaderOptions<T> = {},
) {
  let cached: { value: T | null; expiresAt: number } | undefined;
  let pending: Promise<T | null> | undefined;
  let lastKnown: T | null = null;
  let lastError: unknown = null;
  /** Bumped per ingest; a request started before a bump must not overwrite the pushed value. */
  let ingestSeq = 0;

  const expiryFor = (value: T | null, now: number, ttl = ttlMs): number => {
    const ttlExpiry = now + ttl;
    if (!value || !options.resetTimes) return ttlExpiry;
    const reset = earliestFutureResetMs(options.resetTimes(value), now);
    return reset == null ? ttlExpiry : Math.min(ttlExpiry, reset + QUOTA_RESET_GRACE_MS);
  };

  const read = (readOptions: { refresh?: boolean } = {}): Promise<T | null> => {
    if (pending) return pending;
    if (!readOptions.refresh && cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.value);
    const startedSeq = ingestSeq;
    pending = load().then((value) => {
      lastError = null;
      if (!value && ingestSeq === startedSeq) lastKnown = null;
      return value;
    }).catch((error) => {
      lastError = error;
      console.warn(`[usage] live ${label} read failed:`, error instanceof Error ? error.message : String(error));
      return null;
    }).then((value) => {
      // A turn pushed an observation while this request was in flight: keep whichever is newer.
      const pushedDuringRead = ingestSeq !== startedSeq && !!lastKnown;
      if (pushedDuringRead) value = value && options.merge ? options.merge(lastKnown, value) : lastKnown;
      cached = { value, expiresAt: expiryFor(value, Date.now(), pushedDuringRead ? Math.min(ttlMs, QUOTA_INGEST_TTL_MS) : ttlMs) };
      if (value) { lastKnown = value; lastError = null; }
      return value;
    }).finally(() => { pending = undefined; });
    return pending;
  };

  /** Accept a provider-reported observation from a running turn as the current value. */
  const ingest = (next: T): void => {
    const now = Date.now();
    const value = options.merge ? options.merge(lastKnown, next) : next;
    lastKnown = value;
    lastError = null;
    ingestSeq++;
    cached = { value, expiresAt: expiryFor(value, now, Math.min(ttlMs, QUOTA_INGEST_TTL_MS)) };
  };

  /** Last successful value, keeping its own timestamp so callers can show it as stale. */
  return Object.assign(read, { lastKnown: () => lastKnown, lastError: () => lastError, ingest });
}

// Short-TTL cache for slow, system-global computer-use reads.
// Measured at the driver layer (EmbeddedCuaDriverHost, production launch
// path): `list_apps` costs ~1s on EVERY call, cold or warm -- the driver
// re-enumerates -- while `list_windows` answers in ~30ms. The app list only
// changes when the user launches or quits an app, so a 15s TTL removes the
// repeated 1s tax inside a Dive turn without risking a meaningfully stale
// target: a miss only costs one fresh enumeration, and pid/window targeting
// always re-verifies against live state before any mutation.

export const LIST_APPS_TTL_MS = 15_000;

const cache = new Map();

export function readCacheKey(action, args) {
  return `${action}:${JSON.stringify(args ?? {})}`;
}

export function readCacheGet(action, args, now = Date.now()) {
  const entry = cache.get(readCacheKey(action, args));
  if (!entry) return null;
  if (now - entry.at > entry.ttlMs) {
    cache.delete(readCacheKey(action, args));
    return null;
  }
  return entry.value;
}

export function readCacheSet(action, args, value, ttlMs = LIST_APPS_TTL_MS, now = Date.now()) {
  cache.set(readCacheKey(action, args), { value, at: now, ttlMs });
}

export function readCacheClear() {
  cache.clear();
}

// Cache application discovery for one short burst of requests. The first
// enumeration is faster on 0.76.8, but a hit still avoids an MCP round trip.
// Window discovery and action targeting must always use live state.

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

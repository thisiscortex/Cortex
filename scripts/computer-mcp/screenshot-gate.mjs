import { createHash } from 'node:crypto';

// Change-gated screenshots for the computer MCP server (PLAN.md step 2).
// Screenshots dominate computer-use token cost, yet consecutive captures are
// usually pixel-identical. The gate remembers one hash per capture key
// (display + region) and reports whether fresh bytes differ, so the server
// can answer repeats with a short marker instead of the full image.

const DEFAULT_MAX_ENTRIES = 8;

function hashBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function screenshotKey({ display, region } = {}) {
  const displayPart = display === undefined || display === null ? 'main' : String(display);
  const regionPart = region === undefined || region === null ? 'full' : String(region);
  return `${displayPart}:${regionPart}`;
}

export function createScreenshotGate({ maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const seen = new Map();
  return {
    get size() {
      return seen.size;
    },
    check(key, bytes) {
      const digest = hashBytes(bytes);
      const previous = seen.get(key);
      if (previous === digest) return { changed: false, digest };
      if (!seen.has(key) && seen.size >= maxEntries) {
        const oldest = seen.keys().next();
        if (!oldest.done) seen.delete(oldest.value);
      }
      seen.set(key, digest);
      return { changed: true, digest };
    },
    reset() {
      seen.clear();
    },
  };
}

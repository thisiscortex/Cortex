'use strict';

const DEFAULT_TTL_MS = 120_000;
const MAX_TTL_MS = 300_000;

// Per-renderer, short-lived permission to use the camera. A feature takes a lease while it is
// scanning and releases it afterwards; the media permission policy refuses video without one.
function createCameraCaptureLease({ now = Date.now } = {}) {
  const leases = new Map();

  const purge = () => {
    const at = now();
    for (const [id, expiresAt] of leases) {
      if (expiresAt <= at) leases.delete(id);
    }
  };

  return Object.freeze({
    begin(webContentsId, ttlMs = DEFAULT_TTL_MS) {
      if (!Number.isInteger(webContentsId)) throw new TypeError('webContentsId must be an integer');
      const ttl = Number.isFinite(ttlMs) ? Math.min(Math.max(ttlMs, 1), MAX_TTL_MS) : DEFAULT_TTL_MS;
      purge();
      leases.set(webContentsId, now() + ttl);
    },
    end(webContentsId) {
      leases.delete(webContentsId);
    },
    allows(webContents) {
      purge();
      try {
        return !!webContents && leases.has(webContents.id);
      } catch {
        return false;
      }
    },
  });
}

module.exports = { createCameraCaptureLease };

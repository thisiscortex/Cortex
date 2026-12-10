import { createHash } from 'crypto';
import path from 'path';

/**
 * AF_UNIX paths are limited (104 bytes on macOS, 108 on Linux, NUL included).
 * An app data dir under a deep user-chosen location makes the natural
 * `<root>/runtime/host.sock` overflow, and `listen` then fails with an opaque
 * `EINVAL`. Above this many bytes we derive a short, stable path instead.
 */
export const MAX_UNIX_SOCKET_BYTES = 100;

export class HostSocketPathError extends Error {
  readonly code = 'socket_path_too_long';
  constructor(message: string) {
    super(message);
    this.name = 'HostSocketPathError';
  }
}

/** Stable per (app, natural path): re-binding after a restart hits the same file. */
export function shortHostSocketPath(appId: string, naturalPath: string, tmpDir: string): string {
  const hash = createHash('sha1').update(`${appId}\0${naturalPath}`).digest('hex').slice(0, 8);
  return path.join(tmpDir, `cx-${hash}.sock`);
}

/**
 * The natural path when it fits; otherwise `<tmp>/cx-<hash8>.sock`. Falls back
 * to `/tmp` when the temp dir itself is too deep, and fails with a clear
 * `socket_path_too_long` error instead of `listen EINVAL` when nothing fits.
 */
export function resolveHostSocketPath(
  appId: string,
  naturalPath: string,
  tmpDir: string,
  maxBytes: number = MAX_UNIX_SOCKET_BYTES,
): string {
  if (Buffer.byteLength(naturalPath) <= maxBytes) return naturalPath;
  for (const dir of [tmpDir, '/tmp']) {
    const candidate = shortHostSocketPath(appId, naturalPath, dir);
    if (Buffer.byteLength(candidate) <= maxBytes) return candidate;
  }
  throw new HostSocketPathError(
    `The host-bridge socket path for "${appId}" exceeds ${maxBytes} bytes and no short temp directory is available.`,
  );
}

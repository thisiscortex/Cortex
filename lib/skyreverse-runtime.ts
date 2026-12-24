import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isSkyreverseEntitled, isSkyreverseUnavailable, skyreversePlanAccess } from './skydive-reverse-entitlement';
import type { ComputerBackend } from './computer-backend';

// Server-only. Both the voice relay and Codex MCP handoffs must use the same
// endpoint so a second worker cannot independently drive the same desktop.
const host = globalThis as typeof globalThis & { cortexSkyreversePipe?: string };

export function windowsSkyreverseBinary(): string | undefined {
  if (process.platform !== 'win32' || process.arch !== 'x64') return;
  const root = process.cwd();
  const file = process.env.SKYREVERSE_BIN?.trim() || (path.basename(root) === 'standalone'
    ? path.resolve(root, '..', 'skyreverse', 'skyreverse.exe')
    : path.join(root, 'native', 'skyreverse', 'target', 'release', 'skyreverse.exe'));
  if (!path.isAbsolute(file) || !/\.exe$/i.test(file)) return;
  try { if (fs.statSync(file).isFile()) return file; } catch { /* not installed */ }
}

// An account plan alone is not consent to start a newly installed Windows
// screen driver. Explicit session picks remain authoritative.
export function prefersSkyreverse(): boolean {
  return process.platform === 'darwin' && isSkyreverseEntitled();
}

// A known ineligible plan or a recorded provider failure switches even an
// explicit pick to CUA.
export function availableBackend(backend: ComputerBackend): ComputerBackend {
  if (backend !== 'skydive-reverse') return backend;
  if (skyreversePlanAccess().eligible === false || isSkyreverseUnavailable()) return 'cua';
  if (process.platform === 'darwin') return backend;
  return windowsSkyreverseBinary() ? backend : 'cua';
}

export function skyreverseEnvironment(): Record<string, string> {
  if (process.platform !== 'win32') {
    return process.env.SKYREVERSE_BIN ? { SKYREVERSE_BIN: process.env.SKYREVERSE_BIN } : {};
  }
  const bin = windowsSkyreverseBinary();
  if (!bin) throw new Error('Skyreverse is unavailable on this Windows host.');
  host.cortexSkyreversePipe ??= String.raw`\\.\pipe\cortex-skyreverse-${randomBytes(24).toString('hex')}`;
  return { SKYREVERSE_BIN: bin, SKYREVERSE_SOCKET: host.cortexSkyreversePipe };
}

import fs from 'fs';
import path from 'path';
import { CRUCIX_ENV_FILE, CRUCIX_REPO_DIR } from './paths';
import { CRUCIX_PRODUCT_ID } from './appstore';
import { managedAppServicePorts } from './appstore/port-leases';

// Read/write access to the one file Cortex writes inside the Crucix checkout.
// Upstream gitignores `.env`, so writing it keeps the working tree clean and the
// arm's-length AGPL boundary verifiable. Shared by the installer (which needs a
// port before any config UI exists) and lib/crucix-config.ts (which owns the
// field table and the redacted view).

/** Product-owned default. Crucix binds this unless its managed `.env` overrides it. */
export const DEFAULT_CRUCIX_PORT = managedAppServicePorts(CRUCIX_PRODUCT_ID, ['app']).app;

/** Upstream's default sweep interval, in minutes. */
export const DEFAULT_CRUCIX_REFRESH_MINUTES = 15;

// Upstream's .env.example warns that Docker's env_file treats an inline `#` as
// part of the value, so it forbids trailing comments. We never emit them, and we
// only parse `KEY=value` — a line whose value contains `#` is preserved verbatim.
const ENV_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/** Parse the managed `.env` into a key→value map. Missing file → empty map. */
export function readCrucixEnv(): Record<string, string> {
  let raw: string;
  try {
    raw = fs.readFileSync(CRUCIX_ENV_FILE, 'utf8');
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.trimStart().startsWith('#')) continue;
    const match = line.match(ENV_LINE);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

/**
 * Write the managed `.env` owner-only via tmp+rename, so a crashed write can
 * never leave a half-file that Crucix would boot against.
 */
export function writeCrucixEnv(values: Record<string, string>): void {
  fs.mkdirSync(CRUCIX_REPO_DIR, { recursive: true });
  const lines = [
    '# Managed by Cortex. Holds Crucix API keys — never commit or share this file.',
    '# Upstream parses KEY=value only; do not add trailing comments on a value line.',
    '',
    ...Object.entries(values)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => `${key}=${value}`),
  ];
  const tmp = `${CRUCIX_ENV_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${lines.join('\n')}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, CRUCIX_ENV_FILE);
}

function coercePort(value: unknown): number | null {
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port >= 65536) return null;
  return port;
}

/** The port Crucix will actually bind, honoring a saved `.env` override. */
export function configuredCrucixPort(): number {
  return coercePort(readCrucixEnv().PORT) ?? DEFAULT_CRUCIX_PORT;
}

/** Base URL of the local Crucix server. Loopback only — never exposed. */
export function crucixBaseUrl(): string {
  return `http://127.0.0.1:${configuredCrucixPort()}`;
}

/** Resolve a Crucix API path against the configured port. */
export function crucixUrl(pathname: string): string {
  return new URL(pathname, `${crucixBaseUrl()}/`).toString();
}

/** Where the checkout lives, for install-record and readiness checks. */
export function crucixRepoPath(...segments: string[]): string {
  return path.join(CRUCIX_REPO_DIR, ...segments);
}

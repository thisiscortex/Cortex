import { randomBytes, timingSafeEqual } from 'crypto';
import os from 'os';
import path from 'path';
import type { AppPermission } from '../manifest';
import { appPaths } from '../paths';
import { assertSafeAppId } from '../fs';
import { resolveHostSocketPath } from './socket-path';

/**
 * Per-install capability tokens for the host bridge.
 *
 * The pattern is the one already shipping in `lib/ai-trader-internal-auth.ts`
 * and `lib/cortex-mcp.ts`: mint a random token at spawn time, hand it to the
 * child through the environment, and compare with `timingSafeEqual`. What is
 * new here is that the token also carries a permission SET, so the same check
 * that proves "this is our child" also decides what that child may ask for.
 *
 * Tokens live in memory only. They are never written to disk: a token on disk
 * outlives the process it was minted for, and the app already receives it
 * through an environment it alone can read.
 */

export const HOST_TOKEN_HEADER = 'x-cortex-host-token';
const TOKEN_BYTES = 32;

export interface HostGrant {
  appId: string;
  token: string;
  permissions: readonly AppPermission[];
  endpoint: string;
}

/**
 * appId → grant. One live grant per app; minting again revokes the old one.
 *
 * Kept on `globalThis`: Next can load this module more than once in one server
 * process (one copy per route bundle, and again on hot reload). A per-copy map
 * let the session route see no grant while another route's bridge was live, so
 * it minted a second grant, revoked the first, and a running app lost its
 * token mid-flight.
 */
const GRANTS_KEY = Symbol.for('cortex.appstore.hostGrants');
const grants: Map<string, HostGrant> = (() => {
  const root = globalThis as typeof globalThis & { [GRANTS_KEY]?: Map<string, HostGrant> };
  root[GRANTS_KEY] ||= new Map();
  return root[GRANTS_KEY]!;
})();

/**
 * Where the bridge listens. A Unix domain socket (named pipe on Windows) rather
 * than a loopback TCP port: there is no port to pick or collide with, and the
 * filesystem permissions on the socket already restrict who may connect, which
 * a loopback port cannot do.
 */
export function hostEndpointFor(appId: string): string {
  assertSafeAppId(appId);
  if (process.platform === 'win32') return path.join('\\\\.\\pipe', `cortex-app-${appId}`);
  return resolveHostSocketPath(appId, appPaths(appId).hostSocket, os.tmpdir());
}

/** Mint a grant for one app, replacing any previous one. */
export function mintHostGrant(appId: string, permissions: readonly AppPermission[]): HostGrant {
  assertSafeAppId(appId);
  const grant: HostGrant = {
    appId,
    token: randomBytes(TOKEN_BYTES).toString('hex'),
    permissions: [...permissions],
    endpoint: hostEndpointFor(appId),
  };
  grants.set(appId, grant);
  return grant;
}

export function revokeHostGrant(appId: string): void {
  grants.delete(appId);
}

export function currentHostGrant(appId: string): HostGrant | null {
  return grants.get(appId) ?? null;
}

/**
 * Constant-time token comparison. Length is compared first because
 * `timingSafeEqual` throws on a length mismatch — and a supplied token of the
 * wrong length is simply wrong.
 */
export function tokenMatches(expected: string, supplied: string): boolean {
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(supplied, 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

/** Environment handed to a spawned app. Nothing else about the host leaks in. */
export function hostBridgeEnv(grant: HostGrant): Record<string, string> {
  return {
    CORTEX_HOST_ENDPOINT: process.platform === 'win32'
      ? `npipe:${grant.endpoint}`
      : `unix:${grant.endpoint}`,
    CORTEX_HOST_TOKEN: grant.token,
    CORTEX_APP_ID: grant.appId,
  };
}

/** The socket directory must exist and be owner-only before the server binds. */
export function socketDirectoryFor(appId: string): string {
  return process.platform === 'win32' ? os.tmpdir() : path.dirname(hostEndpointFor(appId));
}

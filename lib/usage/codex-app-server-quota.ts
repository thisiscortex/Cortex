import os from 'node:os';
import { AppServerClient, initializeClient } from '../engines/codex-app-server';
import { findCodexBin } from '../paths';
import { parseCodexAppServerRateLimits } from './quota-windows';
import type { UsageQuotaSnapshot } from './types';

/**
 * Reads Codex subscription limits through `codex app-server`
 * (`account/rateLimits/read`), the path the Codex desktop app uses. Unlike reading
 * `~/.codex/auth.json` and calling the usage endpoint directly, the CLI refreshes an
 * expired ChatGPT login itself, so an old access token never forces a fallback to
 * transcript snapshots. One idle-closed process is shared by every route bundle.
 */
const READ_TIMEOUT_MS = 8_000;
const IDLE_CLOSE_MS = 2 * 60 * 1000;

interface HeldQuotaClient {
  client?: AppServerClient;
  ready?: Promise<AppServerClient>;
  idleTimer?: ReturnType<typeof setTimeout>;
}

const held = (globalThis as typeof globalThis & { __cortexCodexQuotaAppServer?: HeldQuotaClient })
  .__cortexCodexQuotaAppServer ??= {};

function closeHeldClient(): void {
  clearTimeout(held.idleTimer);
  held.idleTimer = undefined;
  const client = held.client;
  held.client = undefined;
  held.ready = undefined;
  try { client?.close(); } catch { /* already gone */ }
}

function heldClient(): Promise<AppServerClient> {
  if (held.client?.isAlive() && held.ready) return held.ready;
  closeHeldClient();
  // No turn ever runs here: no MCP servers, approvals or dynamic tools are attached.
  const client = new AppServerClient(findCodexBin(), os.tmpdir(), undefined, { provider: 'codex' });
  held.client = client;
  held.ready = initializeClient(client).then(() => client);
  held.ready.catch(() => { if (held.client === client) closeHeldClient(); });
  return held.ready;
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export async function readCodexAppServerQuota(): Promise<UsageQuotaSnapshot | null> {
  clearTimeout(held.idleTimer);
  try {
    const result = await withTimeout(
      heldClient().then((client) => client.request('account/rateLimits/read', undefined)),
      READ_TIMEOUT_MS,
      'Codex app-server rate-limit read timed out',
    );
    return parseCodexAppServerRateLimits(result);
  } catch (error) {
    // A wedged or failed process must not serve the next read.
    closeHeldClient();
    throw error;
  } finally {
    if (held.client) {
      held.idleTimer = setTimeout(closeHeldClient, IDLE_CLOSE_MS);
      held.idleTimer.unref?.();
    }
  }
}

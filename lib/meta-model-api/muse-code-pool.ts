import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnMspConnection } from '@muse-code/sdk';
import { scrubMetaApiSecrets } from './config';
import { scrubReportingEnvironment } from '@/lib/observability/environment';
import { withoutAppApprovalEnvironment } from '../appstore/host-bridge/private-env';

type SpawnedHost = Awaited<ReturnType<ReturnType<typeof spawnMspConnection>['initialize']>>;
type Notification = Parameters<Parameters<SpawnedHost['connection']['onNotification']>[0]>[0];
type ServerRequest = Parameters<Parameters<SpawnedHost['connection']['onServerRequest']>[0]>[0];

const HANDSHAKE_TIMEOUT_MS = 15_000;
const CATALOG_BOOTSTRAP_MODEL = 'muse-spark-1.3';
/** An idle host holds its sessions' locks, so Muse's own CLI can reopen them after this. */
const IDLE_CLOSE_MS = 5 * 60 * 1000;

export interface MuseSessionListener {
  onNotification(notification: Notification): void;
  onServerRequest(request: ServerRequest): Promise<Record<string, unknown>>;
}

export interface MuseHostLease {
  readonly connection: SpawnedHost['connection'];
  readonly exited: Promise<unknown>;
  /** Keep this exact host alive while an uncertain turn drains in the background. */
  retainUntil(settled: Promise<unknown>): void;
  /** Route one session's notifications and server requests to a single turn. */
  listen(sessionId: string, listener: MuseSessionListener): () => void;
}

interface PooledHost {
  key: string;
  mcpFingerprint: string;
  spawned: SpawnedHost;
  listeners: Map<string, MuseSessionListener>;
  leases: number;
  activeLeases: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  dead: boolean;
  retiring: boolean;
  profile: MuseHostProfile;
}

export type MuseHostProfile = 'interactive' | 'messenger-contact' | 'messenger-company';

// Survives Next dev module reloads so a reload cannot orphan a live host.
const pool: Map<string, Promise<PooledHost>> = ((globalThis as any).__cortexMuseHostPool ??= new Map());
const catalogRefreshes: Map<string, Promise<void>> = ((globalThis as any).__cortexMuseCatalogRefreshes ??= new Map());

/**
 * Lease a long-lived `muse serve` host shared by all workspaces. Session roots
 * are passed to session/start, never inherited from the host's temporary cwd.
 * Status/model probes therefore pre-warm the same host used by the first turn.
 * The host stays warm for IDLE_CLOSE_MS after its last lease is released.
 */
export async function withMuseHostLease<T>(bin: string, cwd: string, run: (lease: MuseHostLease) => Promise<T>, profile: MuseHostProfile = 'interactive'): Promise<T> {
  const key = `${canonical(bin)}\0${profile}`;
  let pending = pool.get(key);
  if (!pending) {
    pending = spawnPooledHost(key, bin, profile);
    pool.set(key, pending);
    pending.catch(() => { if (pool.get(key) === pending) pool.delete(key); });
  }
  const host = await pending;
  if (!host.dead && !host.retiring && host.mcpFingerprint !== museMcpFingerprint(profile)) {
    if (pool.get(key) === pending) pool.delete(key);
    await retire(host);
    return withMuseHostLease(bin, cwd, run, profile);
  }
  if (host.dead || host.retiring) {
    if (pool.get(key) === pending) pool.delete(key);
    return withMuseHostLease(bin, cwd, run, profile);
  }
  return leaseHost(host, run, true);
}

/** Account polling must neither spawn a host nor keep idle session locks alive. */
export async function withWarmMuseHostLease<T>(bin: string, run: (lease: MuseHostLease) => Promise<T>): Promise<T | null> {
  const pending = pool.get(`${canonical(bin)}\0interactive`);
  if (!pending) return null;
  const host = await pending;
  if (host.dead || host.retiring || pool.get(host.key) !== pending) return null;
  return leaseHost(host, run, false);
}

async function leaseHost<T>(host: PooledHost, run: (lease: MuseHostLease) => Promise<T>, active: boolean): Promise<T> {
  host.leases += 1;
  if (active) {
    host.activeLeases += 1;
    if (host.idleTimer) { clearTimeout(host.idleTimer); host.idleTimer = undefined; }
  }
  try {
    return await run({
      connection: host.spawned.connection,
      exited: host.spawned.exited,
      retainUntil(settled) {
        void leaseHost(host, async () => { await settled; }, true).catch(() => undefined);
      },
      listen(sessionId, listener) {
        if (host.listeners.has(sessionId)) {
          throw Object.assign(new Error('This Muse Code session is already running a turn.'), { status: 409, code: 'muse_session_busy' });
        }
        host.listeners.set(sessionId, listener);
        return () => { if (host.listeners.get(sessionId) === listener) host.listeners.delete(sessionId); };
      },
    });
  } finally {
    host.leases -= 1;
    if (active) host.activeLeases -= 1;
    if (host.leases === 0 && host.retiring) void retire(host);
    else if (host.activeLeases === 0 && !host.dead && !host.retiring && !host.idleTimer) {
      host.idleTimer = setTimeout(() => void retire(host), IDLE_CLOSE_MS);
      host.idleTimer.unref?.();
    }
  }
}

/** Close every pooled host: after sign-in/out, mode changes, and in verifiers. */
export async function closeMuseCodeHosts(): Promise<void> {
  const hosts = [...pool.values()];
  pool.clear();
  await Promise.allSettled(hosts.map(async (pending) => retire(await pending)));
}

/** Refresh Muse's credential-bound model catalog without a model turn or durable session. */
export async function refreshMuseModelCatalog(bin: string): Promise<void> {
  const key = canonical(bin);
  const existing = catalogRefreshes.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const env = scrubReportingEnvironment(withoutAppApprovalEnvironment(scrubMetaApiSecrets({ ...process.env })));
    const handshake = spawnMspConnection({
      command: bin,
      args: ['serve', '--no-session-log', '--trust-workspace', '--provider', 'meta', '--model', CATALOG_BOOTSTRAP_MODEL],
      cwd: os.tmpdir(), env, shutdownTimeoutMs: 5_000,
    });
    let spawned: SpawnedHost | undefined;
    try {
      spawned = await withDeadline(handshake.initialize({
        clientInfo: { name: 'cortex', version: '1.0.0' },
        capabilities: { userInputDialogs: false, requestedCapabilities: ['sessionMcp'] },
      }), HANDSHAKE_TIMEOUT_MS);
      const stamp = Date.now().toString(16).padStart(12, '0');
      const random = randomUUID().replaceAll('-', '');
      const sessionId = `${stamp.slice(0,8)}-${stamp.slice(8)}-7${random.slice(13,16)}-a${random.slice(17,20)}-${random.slice(20)}`;
      await withDeadline(spawned.connection.command('session/start', {
        workspaceRoot: os.tmpdir(), sessionId, providerId: 'meta', modelId: CATALOG_BOOTSTRAP_MODEL,
        approvalMode: 'denyUnmatched',
      }, { maxAttempts: 1 }), HANDSHAKE_TIMEOUT_MS);
      const catalog = await withDeadline(spawned.connection.request('model/list', {}), HANDSHAKE_TIMEOUT_MS);
      if (!Array.isArray(catalog.models) || !catalog.models.some((model) => model?.modelId === CATALOG_BOOTSTRAP_MODEL)) {
        throw new Error('Muse Code did not refresh its model catalog.');
      }
    } finally {
      if (spawned) await spawned.close().catch(() => undefined);
      else await handshake.close().catch(() => undefined);
    }
  })();
  catalogRefreshes.set(key, pending);
  try { await pending; } finally { if (catalogRefreshes.get(key) === pending) catalogRefreshes.delete(key); }
}

async function spawnPooledHost(key: string, bin: string, profile: MuseHostProfile): Promise<PooledHost> {
  const mcpFingerprint = museMcpFingerprint(profile);
  const env = scrubReportingEnvironment(withoutAppApprovalEnvironment(scrubMetaApiSecrets({ ...process.env })));
  const args = profile === 'interactive'
    ? ['serve', '--trust-workspace']
    : [
      'serve',
      '--permission-profile', profile === 'messenger-contact' ? ':read-only' : ':ask-me',
      '--approval-mode', profile === 'messenger-contact' ? 'never' : 'on-request',
      '--disable-web-tools', '--disable-reminders', '--disable-request-user-input',
      '--no-foreign-personal-context', '--disable-shell', '--sandbox-network', 'restricted',
      ...(profile === 'messenger-contact' ? ['--disable-write'] : []),
    ];
  const handshake = spawnMspConnection({ command: bin, args, cwd: os.tmpdir(), env, shutdownTimeoutMs: 5_000 });
  let spawned: SpawnedHost;
  try {
    spawned = await withDeadline(handshake.initialize({
      clientInfo: { name: 'cortex', version: '1.0.0' },
      // Cortex's approval callback has no structured answer channel for Muse
      // userInput dialogs. Do not advertise a dialog we cannot complete.
      capabilities: { userInputDialogs: false, requestedCapabilities: ['sessionMcp'] },
    }), HANDSHAKE_TIMEOUT_MS);
  } catch (error) {
    await handshake.close().catch(() => undefined);
    throw Object.assign(new Error('Muse Code could not start. Check its installation and sign-in.'), { status: 503, code: 'muse_host_unavailable', cause: error });
  }
  const host: PooledHost = { key, mcpFingerprint, spawned, listeners: new Map(), leases: 0, activeLeases: 0, dead: false, retiring: false, profile };
  spawned.connection.onNotification((notification) => {
    const sessionId = (notification.params as { sessionId?: unknown } | undefined)?.sessionId;
    if (typeof sessionId === 'string') host.listeners.get(sessionId)?.onNotification(notification);
  });
  spawned.connection.onServerRequest(async (request) => {
    const sessionId = (request.params as { sessionId?: unknown } | undefined)?.sessionId;
    const listener = typeof sessionId === 'string' ? host.listeners.get(sessionId) : undefined;
    if (!listener) throw new Error(`Unsupported Muse Code request: ${request.method}`);
    return listener.onServerRequest(request);
  });
  void spawned.exited.then(() => markDead(host), () => markDead(host));
  return host;
}

function markDead(host: PooledHost) {
  host.dead = true;
  if (host.idleTimer) clearTimeout(host.idleTimer);
  void pool.get(host.key)?.then((current) => { if (current === host) pool.delete(host.key); }, () => undefined);
}

async function retire(host: PooledHost) {
  host.retiring = true;
  // A running turn keeps its host; the last lease release finishes retirement.
  if (host.leases > 0 && !host.dead) return;
  markDead(host);
  await host.spawned.close().catch(() => undefined);
}

function canonical(cwd: string): string {
  try { return fs.realpathSync(cwd); } catch { return path.resolve(cwd); }
}

// Muse reads user MCP settings when its host starts. A new foreground lease
// must see newly registered servers; existing turns drain on their exact host.
function museMcpFingerprint(profile: MuseHostProfile): string {
  if (profile !== 'interactive') return profile;
  const root = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(root, 'muse', 'settings.json'), 'utf8'));
    return createHash('sha256').update(JSON.stringify(settings.mcpServers ?? {})).digest('hex');
  } catch { return 'unavailable'; }
}

export async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Muse Code timed out.')), ms); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

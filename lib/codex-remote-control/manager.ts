import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { findCodexBin } from '../paths';
import { DaemonRpc, daemonCall, defaultDaemonSocketPath } from './daemon-socket';
import type {
  CodexRemoteControlClient,
  CodexRemoteControlConnection,
  CodexRemoteControlErrorCode,
  CodexRemoteControlPairing,
  CodexRemoteControlStatus,
} from './types';

/**
 * Codex Remote Control, run by the Codex CLI's own daemon.
 *
 * Cortex persists nothing of its own: the switch is the daemon's
 * `remoteControlEnabled` setting, written by `codex remote-control start` and
 * `codex app-server daemon disable-remote-control`, so the CLI, the ChatGPT
 * desktop app and Cortex all agree on it. Status, pairing and paired devices
 * are read over the daemon's control socket.
 */

const COMMAND_TIMEOUT_MS = 90_000;
const VERSION_CACHE_MS = 30_000;

interface VersionInfo {
  status: string | null;
  socketPath: string;
  cliVersion: string | null;
  daemonVersion: string | null;
}

interface ManagerState {
  version: { at: number; info: VersionInfo } | null;
  /** The pairing code is a credential kept in memory only, to poll whether it was claimed. */
  pairing: { pairingCode: string; manualPairingCode: string | null; expiresAt: number } | null;
  /** Serializes enable/disable so two clicks cannot race two CLI invocations. */
  busy: Promise<unknown> | null;
  lastCommandError: { code: CodexRemoteControlErrorCode; message: string } | null;
}

declare global {
  var __cortexCodexRemoteControl: ManagerState | undefined;
}

function state(): ManagerState {
  global.__cortexCodexRemoteControl ??= { version: null, pairing: null, busy: null, lastCommandError: null };
  return global.__cortexCodexRemoteControl;
}

function codexHome(): string {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

/** The daemon's persisted remote-control intent; absent settings mean off. */
export function readRemoteControlEnabled(file = path.join(codexHome(), 'app-server-daemon', 'settings.json')): boolean {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))?.remoteControlEnabled === true;
  } catch {
    return false;
  }
}

/** Runs the Codex CLI and returns the last JSON object it printed on stdout. */
function runCodexJson(args: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    execFile(findCodexBin(), args, { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const json = String(stdout).split(/\r?\n/).reverse().find((line) => line.trim().startsWith('{'));
      if (json) {
        try { resolve(JSON.parse(json)); return; } catch { /* fall through to the error below */ }
      }
      const code = (error as NodeJS.ErrnoException | null)?.code;
      const detail = String(stderr).trim().split(/\r?\n/).filter(Boolean).pop() || error?.message || 'no output';
      reject(Object.assign(new Error(`codex ${args.join(' ')}: ${detail}`), { notInstalled: code === 'ENOENT' }));
    });
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

async function versionInfo(force = false): Promise<VersionInfo> {
  const cached = state().version;
  if (!force && cached && Date.now() - cached.at < VERSION_CACHE_MS) return cached.info;
  const raw = await runCodexJson(['app-server', 'daemon', 'version']);
  const info: VersionInfo = {
    status: stringOrNull(raw.status),
    socketPath: stringOrNull(raw.socketPath) ?? defaultDaemonSocketPath(),
    cliVersion: stringOrNull(raw.cliVersion),
    daemonVersion: stringOrNull(raw.appServerVersion),
  };
  state().version = { at: Date.now(), info };
  return info;
}

/** The socket path the daemon reported, or the documented default before it has reported one. */
export function daemonSocketPath(): string {
  return state().version?.info.socketPath ?? defaultDaemonSocketPath();
}

function normalizeClient(value: any): CodexRemoteControlClient | null {
  if (!value || typeof value.clientId !== 'string') return null;
  return {
    clientId: value.clientId,
    displayName: stringOrNull(value.displayName),
    deviceType: stringOrNull(value.deviceType),
    platform: stringOrNull(value.platform),
    appVersion: stringOrNull(value.appVersion),
    lastSeenAt: typeof value.lastSeenAt === 'number' ? value.lastSeenAt : null,
  };
}

function isConnection(value: unknown): value is CodexRemoteControlConnection {
  return value === 'disabled' || value === 'connecting' || value === 'connected' || value === 'errored';
}

export async function getCodexRemoteControlStatus(): Promise<CodexRemoteControlStatus> {
  const enabled = readRemoteControlEnabled();
  const status: CodexRemoteControlStatus = {
    phase: enabled ? 'connecting' : 'off',
    enabled,
    daemonRunning: false,
    connection: null,
    serverName: null,
    environmentId: null,
    cliVersion: null,
    daemonVersion: null,
    clients: [],
    errorCode: null,
    error: null,
  };
  const fail = (code: CodexRemoteControlErrorCode, message: string) => {
    status.phase = 'error';
    status.errorCode = code;
    status.error = message;
    return status;
  };

  let info: VersionInfo;
  try {
    info = await versionInfo();
  } catch (error) {
    if ((error as { notInstalled?: boolean }).notInstalled) return fail('codex_not_installed', 'Codex CLI is not installed.');
    return enabled ? fail('command_failed', error instanceof Error ? error.message : String(error)) : status;
  }
  status.cliVersion = info.cliVersion;
  status.daemonVersion = info.daemonVersion;

  let rpc: DaemonRpc;
  try {
    rpc = await DaemonRpc.connect(info.socketPath);
  } catch (error) {
    // Off with no daemon is the normal resting state, not an error.
    if (!enabled) return status;
    if (info.status === 'running') return fail('socket_unavailable', error instanceof Error ? error.message : String(error));
    const last = state().lastCommandError;
    return last ? fail(last.code, last.message) : status;
  }
  try {
    status.daemonRunning = true;
    const remote = await rpc.call<Record<string, unknown>>('remoteControl/status/read');
    status.connection = isConnection(remote.status) ? remote.status : null;
    status.serverName = stringOrNull(remote.serverName);
    status.environmentId = stringOrNull(remote.environmentId);
    if (status.environmentId) {
      const listed = await rpc.call<{ data?: unknown[] }>('remoteControl/client/list', { environmentId: status.environmentId, order: 'desc' });
      status.clients = (listed.data ?? []).map(normalizeClient).filter((client): client is CodexRemoteControlClient => !!client);
    }
  } catch (error) {
    return enabled ? fail('socket_unavailable', error instanceof Error ? error.message : String(error)) : status;
  } finally {
    rpc.close();
  }

  if (!enabled) return status;
  if (status.connection === 'connected') status.phase = 'connected';
  else if (status.connection === 'errored') return fail('remote_errored', 'The Codex daemon could not reach ChatGPT.');
  else status.phase = 'connecting';
  return status;
}

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const s = state();
  const run = (s.busy ?? Promise.resolve()).catch(() => {}).then(task);
  s.busy = run.finally(() => { if (s.busy === run) s.busy = null; });
  return run;
}

/**
 * On: `codex remote-control start` saves the setting and starts or bootstraps
 * the daemon. Off: `disable-remote-control` saves the setting and restarts a
 * running daemon without it, so it stays available to other local clients.
 */
export function setCodexRemoteControlEnabled(enabled: boolean): Promise<CodexRemoteControlStatus> {
  return serialized(async () => {
    const s = state();
    s.lastCommandError = null;
    try {
      await runCodexJson(enabled ? ['remote-control', 'start', '--json'] : ['app-server', 'daemon', 'disable-remote-control']);
    } catch (error) {
      s.lastCommandError = (error as { notInstalled?: boolean }).notInstalled
        ? { code: 'codex_not_installed', message: 'Codex CLI is not installed.' }
        : { code: 'command_failed', message: error instanceof Error ? error.message : String(error) };
    }
    if (!enabled) s.pairing = null;
    // The daemon may have been bootstrapped or restarted onto a new version.
    await versionInfo(true).catch(() => {});
    return getCodexRemoteControlStatus();
  });
}

export async function startCodexRemoteControlPairing(): Promise<CodexRemoteControlPairing> {
  const raw = await daemonCall<Record<string, unknown>>(daemonSocketPath(), 'remoteControl/pairing/start', { manualCode: true });
  const pairingCode = stringOrNull(raw.pairingCode);
  const expiresAt = typeof raw.expiresAt === 'number' ? raw.expiresAt : 0;
  if (!pairingCode || !expiresAt) throw new Error('The Codex daemon returned no pairing code.');
  state().pairing = { pairingCode, manualPairingCode: stringOrNull(raw.manualPairingCode), expiresAt };
  return { manualPairingCode: state().pairing!.manualPairingCode, expiresAt, claimed: false };
}

/** The open pairing offer, if any, refreshed with whether a device has claimed it. */
export async function readCodexRemoteControlPairing(): Promise<CodexRemoteControlPairing | null> {
  const pairing = state().pairing;
  if (!pairing) return null;
  const expired = pairing.expiresAt * 1000 <= Date.now();
  let claimed = false;
  try {
    const raw = await daemonCall<{ claimed?: boolean }>(daemonSocketPath(), 'remoteControl/pairing/status', { pairingCode: pairing.pairingCode });
    claimed = raw.claimed === true;
  } catch {
    if (expired) claimed = false;
  }
  // A claimed or expired code is finished: drop the credential.
  if (claimed || expired) state().pairing = null;
  return { manualPairingCode: claimed || expired ? null : pairing.manualPairingCode, expiresAt: pairing.expiresAt, claimed };
}

export function cancelCodexRemoteControlPairing(): void {
  state().pairing = null;
}

export async function revokeCodexRemoteControlClient(environmentId: string, clientId: string): Promise<void> {
  await daemonCall(daemonSocketPath(), 'remoteControl/client/revoke', { environmentId, clientId });
}

/**
 * True when Remote Control is on and the daemon currently has this thread
 * loaded. Such a thread holds the daemon's rollout writer (the ChatGPT app
 * loads every thread it opens and keeps it loaded), so a separately spawned
 * app-server can no longer resume it: the turn must go through the daemon.
 * Any failure reads as false and the caller keeps its normal path.
 */
export async function daemonOwnsCodexThread(threadId: string): Promise<boolean> {
  if (!threadId || !readRemoteControlEnabled()) return false;
  try {
    let cursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const raw: { data?: unknown[]; nextCursor?: string | null } = await daemonCall(daemonSocketPath(), 'thread/loaded/list', cursor ? { cursor } : {});
      if ((raw.data ?? []).includes(threadId)) return true;
      cursor = raw.nextCursor ?? null;
      if (!cursor) return false;
    }
    return false;
  } catch {
    return false;
  }
}

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import {
  COMPUTER_CONTROL_LOG_DIR,
  COMPUTER_CONTROL_RECORDINGS_DIR,
  COMPUTER_CONTROL_STOP_FILE,
  SCRIPTS_DIR,
  CUA_DRIVER_ROOT,
  CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE,
  CUA_DRIVER_BUNDLED_SOURCE_DIR,
  findNodeBin,
} from './paths';
import { mintCuaSessionKey, type CuaSessionIdentity } from './cua/mcp-authorization';
import { isCuaDriverInstalled } from './cua-driver/doctor';
import { validateCuaDriverRuntimeDescriptor } from './cua-driver/runtime-manifest';
import { actionLogEnv } from './action-log';

export interface ComputerControlSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export interface ComputerControlSessionMcpSpec {
  nodeBin: string;
  args: string[];
  env: Record<string, string>;
  handoffPath: string;
}

const COMPUTER_CONTROL_HANDOFF_TTL_MS = 60_000;

function createComputerControlHandoff(env: Record<string, string>, worker: 'server' | 'cua-server'): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-control-mcp-handoff-'));
  fs.chmodSync(directory, 0o700);
  const file = path.join(directory, 'capability.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    expiresAt: Date.now() + COMPUTER_CONTROL_HANDOFF_TTL_MS,
    worker,
    env,
  }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  const cleanup = setTimeout(() => {
    try { fs.unlinkSync(file); } catch { /* The launcher normally consumes it first. */ }
    try { fs.rmdirSync(directory); } catch { /* Best-effort crash cleanup. */ }
  }, COMPUTER_CONTROL_HANDOFF_TTL_MS);
  cleanup.unref?.();
  return file;
}

/**
 * Resolve the exact stop sentinel owned by one provider session. The opaque
 * suffix avoids putting provider-controlled session ids into a filesystem path
 * while ensuring that stopping session A cannot block session B.
 */
export function computerControlStopFileForSession(
  sessionId?: string,
  baseFile = COMPUTER_CONTROL_STOP_FILE,
): string {
  const scope = createHash('sha256')
    .update(sessionId || 'unscoped')
    .digest('hex')
    .slice(0, 24);
  return `${baseFile}.${scope}`;
}

export function writeComputerControlStopFile(
  sessionId: string,
  reason: string,
  baseFile = COMPUTER_CONTROL_STOP_FILE,
): void {
  const stopFile = computerControlStopFileForSession(sessionId, baseFile);
  try {
    fs.mkdirSync(path.dirname(stopFile), { recursive: true });
    fs.writeFileSync(stopFile, JSON.stringify({
      ts: new Date().toISOString(),
      session: sessionId,
      reason,
    }, null, 2));
  } catch {
    // The persisted setting still matters; failure to write the immediate stop
    // sentinel should not make the settings endpoint unusable.
  }
}

export function clearComputerControlStopFile(
  sessionId: string,
  baseFile = COMPUTER_CONTROL_STOP_FILE,
): void {
  try {
    fs.unlinkSync(computerControlStopFileForSession(sessionId, baseFile));
  } catch {
    // Missing sentinel is fine.
  }
}

export function isComputerControlAvailable(): boolean {
  const spec = computerControlSpawnSpec('availability-check');
  if (!spec) return false;
  try {
    execFileSync(spec.nodeBin, ['--version'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

function cuaEnabled(): boolean {
  try {
    const descriptor = validateCuaDriverRuntimeDescriptor(JSON.parse(fs.readFileSync(path.join(CUA_DRIVER_BUNDLED_SOURCE_DIR, 'runtime-descriptor.json'), 'utf8')));
    return isCuaDriverInstalled(descriptor);
  } catch { return false; }
}

export function computerControlSpawnSpec(
  sessionId?: string,
  identity?: CuaSessionIdentity,
  { enableCuaMutation = false }: { enableCuaMutation?: boolean } = {},
): ComputerControlSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'computer-mcp', 'server.mjs');
  // A HUD computer turn is deliberately CUA-only. The legacy server imports
  // Nut.js at module load, which keeps its native input addon inside an
  // Electron-as-Node process even when the model only calls computer_use.
  // Keeping that addon out of the HUD process prevents a legacy input crash
  // from taking down the desktop app and makes the advertised tool surface
  // match the CUA-only HUD instruction.
  const cuaOnly = !!identity && enableCuaMutation;
  const resolvedServerPath = cuaOnly
    ? path.join(SCRIPTS_DIR, 'computer-mcp', 'cua-server.mjs')
    : serverPath;
  if (!fs.existsSync(resolvedServerPath)) return null;

  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }

  const actionProxyUrl = process.env.CC_ACTION_PROXY_URL ||
    process.env.ELECTRON_COMPUTER_CONTROL_URL ||
    (process.env.PORT ? `http://127.0.0.1:${process.env.PORT}/api/computer-control` : '');

  return {
    nodeBin,
    serverPath: resolvedServerPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CC_SESSION_ID: sessionId || 'unscoped',
      CC_LOG_DIR: COMPUTER_CONTROL_LOG_DIR,
      // This is an exact per-session path, not a shared stop registry. MCP
      // children can therefore keep the simple fail-safe mtime check without
      // one conversation stopping another.
      CC_STOP_FILE: computerControlStopFileForSession(sessionId),
      CC_RECORDINGS_DIR: COMPUTER_CONTROL_RECORDINGS_DIR,
      CC_CUA_ENABLED: identity && cuaEnabled() ? '1' : '0',
      // HUD entry is the explicit per-session Computer opt-in. Only those
      // turns advertise CuaDriver mutation actions; all other Computer turns
      // retain the read-only CUA surface plus classic-tool fallback.
      CC_CUA_MUTATION_ENABLED: identity && enableCuaMutation ? '1' : '0',
      CORTEX_CUA_DRIVER_ROOT: CUA_DRIVER_ROOT,
      CORTEX_CUA_DRIVER_RECEIPT_KEY_FILE: CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE,
      CORTEX_CUA_DRIVER_DESCRIPTOR_FILE: path.join(CUA_DRIVER_BUNDLED_SOURCE_DIR, 'runtime-descriptor.json'),
      CC_IMAGE_POLICY: identity?.provider === 'claude' || identity?.provider === 'codex' ? 'images' : 'ax-only',
      ...(identity ? {
        CC_PROVIDER: identity.provider,
        CC_SLUG: identity.slug,
        CC_SESSION_KEY: mintCuaSessionKey(identity),
        CC_ACTION_TOKEN: randomActionToken(),
      } : {}),
      ...(actionProxyUrl ? { CC_ACTION_PROXY_URL: actionProxyUrl } : {}),
      // The authenticated /cua/* paths on the Electron loopback bridge
      // (electron/computer-control-main.js) require this bearer token; the
      // legacy generic proxy path does not. Only forward it when there is an
      // identity to scope a cua-driver call to in the first place.
      ...(identity && process.env.ELECTRON_COMPUTER_CONTROL_TOKEN
        ? { CC_CUA_BRIDGE_TOKEN: process.env.ELECTRON_COMPUTER_CONTROL_TOKEN }
        : {}),
    },
  };
}

/**
 * Session-MCP transports such as Muse may persist their construction config.
 * Keep scoped CUA credentials out of that config and hand them once to a fixed
 * local launcher that consumes and deletes the private file before serving MCP.
 */
export function computerControlSessionMcpSpec(
  sessionId?: string,
  identity?: CuaSessionIdentity,
  options: { enableCuaMutation?: boolean } = {},
): ComputerControlSessionMcpSpec | null {
  const direct = computerControlSpawnSpec(sessionId, identity, options);
  const launcherPath = path.join(SCRIPTS_DIR, 'computer-mcp', 'launcher.mjs');
  if (!direct || !fs.existsSync(launcherPath)) return null;
  const worker = path.basename(direct.serverPath, '.mjs');
  if (worker !== 'server' && worker !== 'cua-server') return null;
  const handoffPath = createComputerControlHandoff(direct.env, worker);
  return {
    nodeBin: direct.nodeBin,
    args: [launcherPath, handoffPath],
    env: { ELECTRON_RUN_AS_NODE: '1' },
    handoffPath,
  };
}

function randomActionToken(): string { return randomBytes(24).toString('base64url'); }

/**
 * Best-effort release of exactly this identity's cua-driver session on the
 * Electron loopback bridge (Stage C "release on toggle-off"). A stop file
 * cannot release an in-memory client map -- Electron owns that map, not this
 * process -- so this is the one direct call across that boundary. Never
 * throws in a way that should block the caller's own state update; the
 * session-manager idle TTL is the backstop if this fails or times out.
 */
export async function releaseCuaDriverSession(identity: CuaSessionIdentity): Promise<void> {
  const bridgeUrl = process.env.ELECTRON_COMPUTER_CONTROL_URL;
  const token = process.env.ELECTRON_COMPUTER_CONTROL_TOKEN;
  if (!bridgeUrl || !token) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    await fetch(`${bridgeUrl}/cua/release`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ sessionKey: mintCuaSessionKey(identity) }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function codexComputerControlArgs(spec: ComputerControlSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.computer_control.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.computer_control.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.computer_control.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

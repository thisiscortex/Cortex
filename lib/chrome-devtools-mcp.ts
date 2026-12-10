import { createHash, randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  CHROME_DEVTOOLS_MCP_ACTIVE_FILE,
  CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR,
  CHROME_DEVTOOLS_MCP_VERSIONS_DIR,
  findNodeBin,
} from './paths';
export {
  CHROME_DEVTOOLS_TARGETS,
  chromeDevToolsTargetSystemPrompt,
  normalizeChromeDevToolsTarget,
  type ChromeDevToolsTarget,
} from './chrome-devtools-target';
import type { ChromeDevToolsTarget } from './chrome-devtools-target';

export const CHROME_DEVTOOLS_MCP_SERVER_NAME = 'chrome_devtools';
export const CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION = '1.8.0';
const ACTIVE_VERSION = 1;
const MAX_LEASE_AGE_MS = 24 * 60 * 60 * 1000;

export interface ChromeDevToolsMcpActiveRuntime {
  version: typeof ACTIVE_VERSION;
  upstreamVersion: typeof CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION;
  lockDigest: string;
  runtimeDir: string;
  activatedAt: string;
}

export interface ChromeDevToolsMcpSpawnSpec {
  name: typeof CHROME_DEVTOOLS_MCP_SERVER_NAME;
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export interface ChromeDevToolsMcpRuntimeStatus {
  installed: boolean;
  runtimeDir: string | null;
  upstreamVersion: string | null;
  leaseCount: number;
  cleanupPending: boolean;
  error?: string;
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function realpathInside(root: string, candidate: string): string | null {
  try {
    const realRoot = fs.realpathSync.native(root);
    const realCandidate = fs.realpathSync.native(candidate);
    return realCandidate === realRoot || realCandidate.startsWith(`${realRoot}${path.sep}`)
      ? realCandidate
      : null;
  } catch {
    return null;
  }
}

function readActiveRuntime(): ChromeDevToolsMcpActiveRuntime | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(CHROME_DEVTOOLS_MCP_ACTIVE_FILE, 'utf8')) as Partial<ChromeDevToolsMcpActiveRuntime>;
    if (
      parsed.version !== ACTIVE_VERSION
      || parsed.upstreamVersion !== CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION
      || typeof parsed.lockDigest !== 'string'
      || !/^[a-f0-9]{64}$/.test(parsed.lockDigest)
      || typeof parsed.runtimeDir !== 'string'
      || !path.isAbsolute(parsed.runtimeDir)
      || typeof parsed.activatedAt !== 'string'
    ) return null;
    const runtimeDir = realpathInside(CHROME_DEVTOOLS_MCP_VERSIONS_DIR, parsed.runtimeDir);
    if (!runtimeDir) return null;
    return {
      version: ACTIVE_VERSION,
      upstreamVersion: CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION,
      lockDigest: parsed.lockDigest,
      runtimeDir,
      activatedAt: parsed.activatedAt,
    };
  } catch {
    return null;
  }
}

export function chromeDevToolsMcpRuntimeStatus(): ChromeDevToolsMcpRuntimeStatus {
  const active = readActiveRuntime();
  if (!active) return { installed: false, runtimeDir: null, upstreamVersion: null, leaseCount: 0, cleanupPending: cleanupRetiredChromeDevToolsMcpRuntimes(null) };
  const packagePath = path.join(active.runtimeDir, 'node_modules', 'chrome-devtools-mcp', 'package.json');
  const serverPath = path.join(active.runtimeDir, 'server.mjs');
  const lockPath = path.join(active.runtimeDir, 'package-lock.json');
  try {
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as { version?: unknown };
    if (pkg.version !== CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION || sha256File(lockPath) !== active.lockDigest || !fs.existsSync(serverPath)) {
      return { installed: false, runtimeDir: active.runtimeDir, upstreamVersion: null, leaseCount: 0, cleanupPending: false, error: 'Active Chrome DevTools runtime is incomplete.' };
    }
  } catch {
    return { installed: false, runtimeDir: active.runtimeDir, upstreamVersion: null, leaseCount: 0, cleanupPending: false, error: 'Active Chrome DevTools runtime is unreadable.' };
  }
  const leaseCount = pruneRuntimeLeases(active.runtimeDir);
  return {
    installed: true,
    runtimeDir: active.runtimeDir,
    upstreamVersion: CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION,
    leaseCount,
    cleanupPending: cleanupRetiredChromeDevToolsMcpRuntimes(active.runtimeDir),
  };
}

function pidIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code === 'EPERM';
  }
}

export function pruneRuntimeLeases(runtimeDir: string): number {
  const leasesDir = path.join(runtimeDir, 'leases');
  let files: string[];
  try { files = fs.readdirSync(leasesDir); } catch { return 0; }
  let retained = 0;
  for (const file of files) {
    const leasePath = path.join(leasesDir, file);
    try {
      const lease = JSON.parse(fs.readFileSync(leasePath, 'utf8')) as { pid?: unknown; startedAt?: unknown };
      const startedAt = Date.parse(typeof lease.startedAt === 'string' ? lease.startedAt : '');
      if (Number.isFinite(startedAt) && Date.now() - startedAt <= MAX_LEASE_AGE_MS && pidIsAlive(Number(lease.pid))) {
        retained += 1;
      } else {
        fs.rmSync(leasePath, { force: true });
      }
    } catch {
      try { fs.rmSync(leasePath, { force: true }); } catch { /* stale lease cleanup is best effort */ }
    }
  }
  return retained;
}

export function cleanupRetiredChromeDevToolsMcpRuntimes(activeRuntimeDir: string | null): boolean {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(CHROME_DEVTOOLS_MCP_VERSIONS_DIR, { withFileTypes: true }); } catch { return false; }
  let pending = false;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const runtimeDir = path.join(CHROME_DEVTOOLS_MCP_VERSIONS_DIR, entry.name);
    if (activeRuntimeDir && path.resolve(runtimeDir) === path.resolve(activeRuntimeDir)) continue;
    if (pruneRuntimeLeases(runtimeDir) > 0) {
      pending = true;
      continue;
    }
    try { fs.rmSync(runtimeDir, { recursive: true, force: true }); } catch { pending = true; }
  }
  return pending;
}

export function chromeDevToolsMcpRuntimeId(lockDigest: string): string {
  return `${CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION}-${lockDigest.slice(0, 16)}`;
}

export function chromeDevToolsMcpLockDigest(sourceDir = CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR): string {
  return sha256File(path.join(sourceDir, 'package-lock.json'));
}

export function createChromeDevToolsLeaseToken(stableProcessSeed?: string): string {
  return stableProcessSeed
    ? createHash('sha256').update(`cortex.chrome-devtools-lease\0${stableProcessSeed}`).digest('base64url').slice(0, 24)
    : randomBytes(18).toString('base64url');
}

/**
 * Resolve the locked App Store add-on only after npm installation has produced
 * the exact reviewed upstream package. The wrapper owns the privacy flags and
 * launches a separate temporary Chrome profile lazily on the first tool call.
 */
export function chromeDevToolsMcpSpawnSpec(stableProcessSeed?: string): ChromeDevToolsMcpSpawnSpec | null {
  const active = readActiveRuntime();
  if (!active) return null;
  const status = chromeDevToolsMcpRuntimeStatus();
  if (!status.installed || !status.runtimeDir) return null;
  const serverPath = path.join(status.runtimeDir, 'server.mjs');
  const upstreamRoot = path.join(
    status.runtimeDir,
    'node_modules',
    'chrome-devtools-mcp',
  );
  const upstreamServerPath = path.join(upstreamRoot, 'build', 'src', 'bin', 'chrome-devtools-mcp.js');
  const upstreamPackagePath = path.join(upstreamRoot, 'package.json');
  if (!fs.existsSync(serverPath) || !fs.existsSync(upstreamServerPath)) return null;

  try {
    const installed = JSON.parse(fs.readFileSync(upstreamPackagePath, 'utf8')) as { version?: unknown };
    if (installed.version !== CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION) return null;
  } catch {
    return null;
  }

  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }

  return {
    name: CHROME_DEVTOOLS_MCP_SERVER_NAME,
    nodeBin,
    serverPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1',
      CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
      CORTEX_CHROME_DEVTOOLS_LEASE_DIR: path.join(status.runtimeDir, 'leases'),
      CORTEX_CHROME_DEVTOOLS_LEASE_TOKEN: createChromeDevToolsLeaseToken(stableProcessSeed),
    },
  };
}

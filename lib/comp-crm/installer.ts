import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { appendInstallLog } from '@/lib/install-log';
import { appStoreNodeEnvironment } from '@/lib/appstore/node-runtime';
import { COMP_CRM_PRODUCT_ID } from '@/lib/appstore';
import {
  COMP_CRM_INSTALL_RECEIPT_FILE,
  COMP_CRM_OVERLAY_DIR,
  COMP_CRM_OVERLAY_MANIFEST,
  COMP_CRM_POSTGRES_ASSET_DIR,
  COMP_CRM_POSTGRES_DATA_DIR,
  COMP_CRM_POSTGRES_RUNTIME_DIR,
  COMP_CRM_ROOT,
  COMP_CRM_SOURCE_DIR,
  CORTEX_DATA_DIR,
} from '@/lib/paths';
import { loadSettings, saveSettings } from '@/lib/settings';
import {
  COMP_CRM_PURGE_CONFIRMATION,
  COMP_CRM_UPSTREAM_COMMIT,
  COMP_CRM_UPSTREAM_REPOSITORY,
  isTcpPortAvailable,
  loadCompCrmConfig,
} from './config';
import { writeCompCrmManagedFiles } from './environment';
import { ensureCompCrmPostgres, stopCompCrmRuntime } from './runtime';
import { verifyCompCrmInstallation } from './install-receipt';

const MAX_LOG_LINES = 240;

export type CompCrmOp = 'install' | 'uninstall' | 'purge';
export type CompCrmOpState = 'idle' | 'running' | 'success' | 'error';

interface CompCrmOpStore {
  op: CompCrmOp | null;
  state: CompCrmOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

export interface CompCrmOpStatus extends CompCrmOpStore {}

export interface CompCrmOverlayManifest {
  version: 1;
  upstreamCommit: string;
  files: Array<{
    path: string;
    baseSha256: string | null;
    overlaySha256: string;
    outputSha256?: string;
    patch?: boolean;
    overlayPath?: string;
    mode?: number;
  }>;
}

declare global {
  // eslint-disable-next-line no-var
  var __compCrmOp: CompCrmOpStore | undefined;
  // The App Store POST returns immediately and the renderer polls status, but
  // native lifecycle barriers must remain held until the background mutation
  // reaches a terminal state.
  var __compCrmOpPromise: Promise<CompCrmOpStatus> | undefined;
}

function store(): CompCrmOpStore {
  if (!global.__compCrmOp) {
    global.__compCrmOp = {
      op: null,
      state: 'idle',
      progress: 0,
      phase: 'Idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
    };
  }
  return global.__compCrmOp;
}

function log(line: string): void {
  const current = store();
  const clean = line.trimEnd();
  if (!clean) return;
  current.log.push(clean);
  if (current.log.length > MAX_LOG_LINES) current.log.splice(0, current.log.length - MAX_LOG_LINES);
  appendInstallLog(COMP_CRM_PRODUCT_ID, current.op || 'install', clean);
}

function phase(progress: number, label: string): void {
  const current = store();
  current.progress = progress;
  current.phase = label;
  log(`[Cortex] ${label}`);
}

function setInstalledFlag(installed: boolean): void {
  const current = loadSettings();
  const installedProducts = { ...current.installedProducts };
  if (installed) installedProducts[COMP_CRM_PRODUCT_ID] = true;
  else delete installedProducts[COMP_CRM_PRODUCT_ID];
  saveSettings({ ...current, installedProducts });
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function safeRelativePath(value: string): string {
  if (!value || path.isAbsolute(value) || value.includes('\0')) throw new Error(`Unsafe overlay path: ${value}`);
  const normalized = path.posix.normalize(value.replaceAll('\\', '/'));
  if (normalized === '..' || normalized.startsWith('../')) throw new Error(`Unsafe overlay path: ${value}`);
  return normalized;
}

export function readCompCrmOverlayManifest(): CompCrmOverlayManifest {
  const raw = JSON.parse(fs.readFileSync(COMP_CRM_OVERLAY_MANIFEST, 'utf8')) as CompCrmOverlayManifest;
  if (raw.version !== 1 || raw.upstreamCommit !== COMP_CRM_UPSTREAM_COMMIT || !Array.isArray(raw.files)) {
    throw new Error('Bundled Comp AI CRM overlay manifest is invalid or targets a different upstream commit.');
  }
  const seen = new Set<string>();
  for (const entry of raw.files) {
    entry.path = safeRelativePath(entry.path);
    if (seen.has(entry.path)) throw new Error(`Duplicate overlay path: ${entry.path}`);
    seen.add(entry.path);
    if (entry.baseSha256 !== null && !/^[a-f0-9]{64}$/.test(entry.baseSha256)) throw new Error(`Invalid base hash: ${entry.path}`);
    if (!/^[a-f0-9]{64}$/.test(entry.overlaySha256)) throw new Error(`Invalid overlay hash: ${entry.path}`);
    if (entry.outputSha256 !== undefined && !/^[a-f0-9]{64}$/.test(entry.outputSha256)) throw new Error(`Invalid output hash: ${entry.path}`);
    if (entry.patch && !entry.outputSha256) throw new Error(`Patched overlay entry needs an output hash: ${entry.path}`);
  }
  return raw;
}

export function applyAndVerifyCompCrmOverlay(sourceDir: string): CompCrmOverlayManifest {
  const manifest = readCompCrmOverlayManifest();
  for (const entry of manifest.files) {
    const target = path.join(sourceDir, entry.path);
    const overlay = path.join(COMP_CRM_OVERLAY_DIR, safeRelativePath(entry.overlayPath || entry.path));
    if (!fs.existsSync(overlay) || sha256File(overlay) !== entry.overlaySha256) {
      throw new Error(`Bundled overlay hash mismatch: ${entry.path}`);
    }
    const outputHash = entry.outputSha256 || entry.overlaySha256;
    const existingHash = fs.existsSync(target) ? sha256File(target) : null;
    if (existingHash !== outputHash && existingHash !== entry.baseSha256) {
      throw new Error(`Upstream drift detected before applying overlay: ${entry.path}`);
    }
    if (existingHash !== outputHash) {
      if (entry.patch) {
        const applied = spawnSync('git', ['apply', '--whitespace=nowarn', overlay], { cwd: sourceDir, encoding: 'utf8', timeout: 15_000 });
        if (applied.status !== 0) throw new Error(`Could not apply overlay patch ${entry.path}: ${applied.stderr.trim()}`);
      } else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(overlay, target);
        fs.chmodSync(target, entry.mode || 0o644);
      }
    }
    if (!fs.existsSync(target) || sha256File(target) !== outputHash) throw new Error(`Overlay output verification failed: ${entry.path}`);
  }

  const changed = spawnSync('git', ['-C', sourceDir, 'status', '--short', '--untracked-files=all'], {
    encoding: 'utf8', timeout: 15_000,
  });
  if (changed.status !== 0) throw new Error('Could not verify the applied CRM overlay diff.');
  const actual = new Set((changed.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => line.slice(3).trim()));
  const expected = new Set(manifest.files.map((entry) => entry.path));
  if (actual.size !== expected.size || [...actual].some((file) => !expected.has(file))) {
    throw new Error(`CRM overlay changed unexpected files: ${[...actual].sort().join(', ')}`);
  }
  return manifest;
}

async function command(
  executable: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: appStoreNodeEnvironment(options.env || process.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stdout?.on('data', (chunk) => log(String(chunk)));
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); log(String(chunk)); });
    const timer = options.timeoutMs ? setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`${executable} timed out.`));
    }, options.timeoutMs) : null;
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${executable} failed (${signal || code}): ${stderr.trim().slice(-2_000)}`));
    });
  });
}

function parseBunVersion(value: string): [number, number, number] | null {
  const match = value.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function versionAtLeast(actual: [number, number, number], minimum: [number, number, number]): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (actual[index] !== minimum[index]) return actual[index] > minimum[index];
  }
  return true;
}

export function isCompCrmBunVersionSupported(value: string): boolean {
  const parsed = parseBunVersion(value);
  return parsed !== null && versionAtLeast(parsed, [1, 3, 12]);
}

async function preflight(options: { network: boolean }): Promise<void> {
  if (process.platform !== 'darwin') throw new Error('Comp AI CRM v1 is supported only on macOS.');
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 10_000 });
  if (git.status !== 0) throw new Error('Git is required to install Comp AI CRM.');
  const bun = spawnSync('bun', ['--version'], { encoding: 'utf8', timeout: 10_000, env: appStoreNodeEnvironment() });
  if (bun.status !== 0 || !isCompCrmBunVersionSupported(bun.stdout)) throw new Error('Bun 1.3.12 or newer is required.');
  if (options.network) {
    const network = spawnSync('git', ['ls-remote', COMP_CRM_UPSTREAM_REPOSITORY, 'HEAD'], {
      encoding: 'utf8', timeout: 30_000,
    });
    if (network.status !== 0 || !/^[a-f0-9]{40}\s+HEAD\s*$/m.test(network.stdout)) {
      throw new Error('GitHub is unavailable for the Comp AI CRM install preflight.');
    }
  }
  const config = loadCompCrmConfig();
  for (const [name, port] of Object.entries(config.ports)) {
    if (!(await isTcpPortAvailable(port))) throw new Error(`CRM ${name} port ${port} is already in use.`);
  }
}

function managedTransientDirectories(): { staging: string[]; backups: string[] } {
  if (!fs.existsSync(COMP_CRM_ROOT)) return { staging: [], backups: [] };
  const staging: string[] = [];
  const backups: string[] = [];
  for (const entry of fs.readdirSync(COMP_CRM_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(COMP_CRM_ROOT, entry.name);
    if (path.dirname(candidate) !== COMP_CRM_ROOT) continue;
    if (/^\.source-install-(?:recovery-)?\d+-\d+$/.test(entry.name)) staging.push(candidate);
    if (/^\.source-backup-\d+-\d+$/.test(entry.name)) backups.push(candidate);
  }
  backups.sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs);
  return { staging, backups };
}

export function recoverCompCrmInstallState(): { restoredBackup: boolean; removedStaging: number } {
  fs.mkdirSync(COMP_CRM_ROOT, { recursive: true, mode: 0o700 });
  const transient = managedTransientDirectories();
  for (const staging of transient.staging) fs.rmSync(staging, { recursive: true, force: true });
  let restoredBackup = false;
  const currentValid = fs.existsSync(COMP_CRM_SOURCE_DIR) && verifyCompCrmInstallation().ok;
  const validBackup = currentValid
    ? null
    : transient.backups.find((backup) => verifyCompCrmInstallation({ sourceDir: backup }).ok) || null;
  if (validBackup) {
    const displaced = path.join(COMP_CRM_ROOT, `.source-install-recovery-${process.pid}-${Date.now()}`);
    if (fs.existsSync(COMP_CRM_SOURCE_DIR)) fs.renameSync(COMP_CRM_SOURCE_DIR, displaced);
    fs.renameSync(validBackup, COMP_CRM_SOURCE_DIR);
    if (fs.existsSync(displaced)) fs.rmSync(displaced, { recursive: true, force: true });
    transient.backups.splice(transient.backups.indexOf(validBackup), 1);
    restoredBackup = true;
  }
  for (const backup of transient.backups) fs.rmSync(backup, { recursive: true, force: true });
  return { restoredBackup, removedStaging: transient.staging.length };
}

async function install(cortexOrigin: string): Promise<void> {
  // Reject unsupported hosts before entering macOS process/file cleanup.
  if (process.platform === 'win32') throw new Error('Comp AI CRM v1 is supported only on macOS.');
  phase(3, 'Stopping previous CRM runtime');
  await stopCompCrmRuntime();
  phase(6, 'Recovering any interrupted CRM install');
  const recovery = recoverCompCrmInstallState();
  if (recovery.restoredBackup || recovery.removedStaging) log(`[Cortex] Recovery restoredBackup=${recovery.restoredBackup} removedStaging=${recovery.removedStaging}`);
  phase(8, 'Running macOS, Git, Bun, and port preflight');
  await preflight({ network: false });
  phase(15, 'Preparing managed configuration');
  const env = writeCompCrmManagedFiles(cortexOrigin);
  fs.mkdirSync(COMP_CRM_ROOT, { recursive: true, mode: 0o700 });
  const existing = verifyCompCrmInstallation();
  if (existing.ok) {
    phase(35, 'Verified existing pinned CRM install; skipping clone and build');
    await ensureCompCrmPostgres();
    phase(70, 'Applying any pending database migrations');
    await command('bun', ['run', 'db:deploy'], { cwd: COMP_CRM_SOURCE_DIR, env, timeoutMs: 300_000 });
    setInstalledFlag(true);
    phase(100, 'Reactivated verified install');
    return;
  }
  log(`[Cortex] Full install required: ${existing.reason}`);
  phase(16, 'Checking GitHub access for a full install');
  await preflight({ network: true });
  phase(18, 'Provisioning Cortex-managed native Postgres');
  fs.mkdirSync(COMP_CRM_POSTGRES_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  for (const asset of ['package.json', 'bun.lock']) {
    const source = path.join(COMP_CRM_POSTGRES_ASSET_DIR, asset);
    if (!fs.existsSync(source)) throw new Error(`Bundled CRM Postgres asset is missing: ${asset}`);
    fs.copyFileSync(source, path.join(COMP_CRM_POSTGRES_RUNTIME_DIR, asset));
  }
  await command('bun', ['install', '--frozen-lockfile', '--production'], {
    cwd: COMP_CRM_POSTGRES_RUNTIME_DIR, timeoutMs: 600_000,
  });
  const staging = path.join(COMP_CRM_ROOT, `.source-install-${process.pid}-${Date.now()}`);
  const previousSource = path.join(COMP_CRM_ROOT, `.source-backup-${process.pid}-${Date.now()}`);
  const previousReceipt = fs.existsSync(COMP_CRM_INSTALL_RECEIPT_FILE)
    ? fs.readFileSync(COMP_CRM_INSTALL_RECEIPT_FILE, 'utf8')
    : null;
  let sourceActivated = false;
  try {
    phase(24, 'Cloning pinned Comp AI CRM source');
    await command('git', ['clone', '--no-checkout', COMP_CRM_UPSTREAM_REPOSITORY, staging], { timeoutMs: 180_000 });
    await command('git', ['checkout', '--detach', COMP_CRM_UPSTREAM_COMMIT], { cwd: staging, timeoutMs: 60_000 });
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: staging, encoding: 'utf8', timeout: 10_000 });
    if (head.status !== 0 || head.stdout.trim() !== COMP_CRM_UPSTREAM_COMMIT) throw new Error('Pinned CRM commit verification failed.');
    phase(32, 'Verifying upstream and applying Cortex overlay');
    const manifest = applyAndVerifyCompCrmOverlay(staging);
    phase(42, 'Installing frozen dependencies');
    await command('bun', ['install', '--frozen-lockfile'], { cwd: staging, env, timeoutMs: 600_000 });
    phase(56, 'Starting Cortex-managed native Postgres');
    await ensureCompCrmPostgres();
    phase(65, 'Deploying database migrations');
    await command('bun', ['run', 'db:deploy'], { cwd: staging, env, timeoutMs: 300_000 });
    phase(74, 'Activating source for a deterministic production build');
    if (fs.existsSync(COMP_CRM_SOURCE_DIR)) fs.renameSync(COMP_CRM_SOURCE_DIR, previousSource);
    fs.renameSync(staging, COMP_CRM_SOURCE_DIR);
    sourceActivated = true;
    try {
      // Eve records the authored module's absolute path in its production
      // bundle. Build only after the checkout reaches its final managed path;
      // otherwise an atomic staging rename leaves the agent pointing at the
      // now-missing .source-install-* directory.
      phase(78, 'Building CRM app, API, and agent');
      await command('bun', ['run', 'build'], { cwd: COMP_CRM_SOURCE_DIR, env, timeoutMs: 900_000 });
    } catch (cause) {
      if (fs.existsSync(COMP_CRM_SOURCE_DIR)) fs.renameSync(COMP_CRM_SOURCE_DIR, staging);
      sourceActivated = false;
      if (fs.existsSync(previousSource)) fs.renameSync(previousSource, COMP_CRM_SOURCE_DIR);
      throw cause;
    }
    phase(92, 'Finalizing verified source');
    const receipt = {
      version: 1,
      productId: COMP_CRM_PRODUCT_ID,
      repository: COMP_CRM_UPSTREAM_REPOSITORY,
      upstreamCommit: COMP_CRM_UPSTREAM_COMMIT,
      overlayManifestSha256: sha256File(COMP_CRM_OVERLAY_MANIFEST),
      overlayFiles: manifest.files.map((entry) => ({ path: entry.path, sha256: entry.outputSha256 || entry.overlaySha256 })),
      installedAt: new Date().toISOString(),
    };
    fs.writeFileSync(COMP_CRM_INSTALL_RECEIPT_FILE, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    const verification = verifyCompCrmInstallation();
    if (!verification.ok) {
      if (fs.existsSync(COMP_CRM_SOURCE_DIR)) fs.renameSync(COMP_CRM_SOURCE_DIR, staging);
      sourceActivated = false;
      if (fs.existsSync(previousSource)) fs.renameSync(previousSource, COMP_CRM_SOURCE_DIR);
      if (previousReceipt === null) {
        try { fs.unlinkSync(COMP_CRM_INSTALL_RECEIPT_FILE); } catch {}
      } else {
        fs.writeFileSync(COMP_CRM_INSTALL_RECEIPT_FILE, previousReceipt, { mode: 0o600 });
      }
      throw new Error(`Installed CRM verification failed: ${verification.reason}`);
    }
    setInstalledFlag(true);
    if (fs.existsSync(previousSource)) fs.rmSync(previousSource, { recursive: true, force: true });
    phase(100, 'Installed');
  } finally {
    if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
    if (!sourceActivated && fs.existsSync(previousSource) && !fs.existsSync(COMP_CRM_SOURCE_DIR)) {
      fs.renameSync(previousSource, COMP_CRM_SOURCE_DIR);
    }
  }
}

export function isManagedCompCrmRoot(candidate = COMP_CRM_ROOT): boolean {
  const expectedParent = path.resolve(CORTEX_DATA_DIR, 'apps');
  const resolved = path.resolve(candidate);
  return resolved === path.join(expectedParent, 'comp-crm') && path.dirname(resolved) === expectedParent;
}

function assertManagedRoot(): void {
  if (!isManagedCompCrmRoot()) {
    throw new Error('Refusing to purge an unmanaged Comp AI CRM path.');
  }
}

export function isManagedCompCrmPostgresDataDir(candidate = COMP_CRM_POSTGRES_DATA_DIR): boolean {
  const root = path.resolve(COMP_CRM_ROOT);
  const resolved = path.resolve(candidate);
  return resolved === path.join(root, 'postgres-data') && path.dirname(resolved) === root;
}

async function deactivate(): Promise<void> {
  phase(25, 'Stopping CRM services');
  await stopCompCrmRuntime();
  setInstalledFlag(false);
  phase(100, 'Deactivated; source, configuration, secrets, and database were preserved');
}

async function purge(confirmation: string): Promise<void> {
  if (confirmation !== COMP_CRM_PURGE_CONFIRMATION) throw new Error('Purge confirmation did not match exactly.');
  assertManagedRoot();
  if (!isManagedCompCrmPostgresDataDir()) throw new Error('Refusing to purge an unmanaged CRM Postgres data directory.');
  phase(15, 'Stopping CRM services');
  await stopCompCrmRuntime();
  phase(60, 'Removing Cortex-managed CRM database, source, and secrets');
  fs.rmSync(COMP_CRM_ROOT, { recursive: true, force: true });
  setInstalledFlag(false);
  phase(100, 'Purged');
}

function startOperation(op: CompCrmOp, task: () => Promise<void>): { ok: boolean; error?: string } {
  const current = store();
  if (current.state === 'running') return { ok: false, error: 'Another Comp AI CRM operation is already running.' };
  Object.assign(current, {
    op, state: 'running', progress: 1, phase: 'Starting', startedAt: Date.now(), finishedAt: null, error: null, log: [],
  });
  log('started');
  global.__compCrmOpPromise = task().then(() => {
    current.state = 'success';
    current.finishedAt = Date.now();
    log('succeeded');
    return getCompCrmOpStatus();
  }).catch((cause) => {
    current.state = 'error';
    current.error = cause instanceof Error ? cause.message : String(cause);
    current.phase = 'Failed';
    current.finishedAt = Date.now();
    log(`failed: ${current.error}`);
    return getCompCrmOpStatus();
  });
  return { ok: true };
}

export function waitForCompCrmOperation(): Promise<CompCrmOpStatus> {
  return global.__compCrmOpPromise || Promise.resolve(getCompCrmOpStatus());
}

export function getCompCrmOpStatus(): CompCrmOpStatus {
  const current = store();
  return { ...current, log: current.log.slice(-80) };
}

export function startCompCrmInstall(cortexOrigin: string): { ok: boolean; error?: string } {
  return startOperation('install', () => install(cortexOrigin));
}

export function startCompCrmDeactivate(): { ok: boolean; error?: string } {
  return startOperation('uninstall', deactivate);
}

export function startCompCrmPurge(confirmation: string): { ok: boolean; error?: string } {
  return startOperation('purge', () => purge(confirmation));
}

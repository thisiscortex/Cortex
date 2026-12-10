import { randomUUID } from 'crypto';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { EngineKind } from './engines/types';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import {
  AGY_NO_AUTO_UPDATE_ENV,
  CLAUDE_NO_AUTO_UPDATE_ENV,
  CORTEX_DATA_DIR,
  GROK_CLI_HOME,
  KIMI_CLI_HOME,
  findAgyBin,
  findClaudeBin,
  findCodexBin,
  findGrokBin,
  findKimiBin,
} from './paths';
import { findMuseCodeBin, museCliInstallCommand, museInstallDirectory } from './meta-model-api/muse-code-cli';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { kimiCliInstallCommand, kimiCliUpdateCommand } from './kimi-cli-installer';
import { hasActiveTurnForProvider } from './turn-control-registry';
import { hasSessionTurnForProvider } from './session-turn-gate';
import { releaseAllHeldClaudeSessions } from '@/lib/engines/claude-held-sessions';

/**
 * Provider CLI lifecycle support.  This module deliberately owns all command
 * selection: the renderer can choose a provider/action, but it can never
 * supply a command, URL, or path to execute.
 *
 * "Managed" means the resolved executable is in a location the Cortex
 * installers or the vendor's native installer own.  Explicit *_BIN overrides
 * and package-manager/custom paths are reported, but are not overwritten by
 * the in-app updater.
 */

export const CLI_UPDATE_PROVIDERS = ['claude', 'codex', 'meta', 'antigravity', 'grok', 'kimi'] as const;
export type CliUpdateProvider = (typeof CLI_UPDATE_PROVIDERS)[number];
export type CliUpdateAction = 'install' | 'update';
export type CliUpdateProvenance = 'managed' | 'external' | 'unknown';
export type CliUpdateOperationState = 'starting' | 'running' | 'success' | 'error' | 'cancelled';

export interface CliUpdateInfo {
  provider: CliUpdateProvider;
  label: string;
  installed: boolean;
  path: string | null;
  provenance: CliUpdateProvenance;
  currentVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean | null;
  updateSupported: boolean;
  interactiveMigrationRequired?: boolean;
  message?: string;
  error?: string;
  lastChecked: number | null;
}

export interface CliUpdateOperation {
  id: string;
  provider: CliUpdateProvider;
  action: CliUpdateAction;
  state: CliUpdateOperationState;
  progress: number;
  phase: string;
  output: string[];
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

interface OperationRecord extends CliUpdateOperation {
  child?: ChildProcess;
}

interface LatestResult {
  version: string | null;
  updateAvailable?: boolean | null;
  error?: string;
}

interface CachedLatest extends LatestResult {
  checkedAt: number;
}

interface CliUpdateStore {
  latest: Map<CliUpdateProvider, CachedLatest>;
  operations: Map<string, OperationRecord>;
  runningByProvider: Map<CliUpdateProvider, string>;
  activeOperationId: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexCliUpdateStore: CliUpdateStore | undefined;
}

const LATEST_CACHE_MS = 10 * 60 * 1000;
const OPERATION_TTL_MS = 30 * 60 * 1000;
const MAX_LOG_LINES = 80;
const MAX_LOG_LINE_LENGTH = 1_000;
const COMMAND_TIMEOUT_MS = 20_000;
const FETCH_TIMEOUT_MS = 12_000;
const NPM_ROOT_CACHE_MS = 10 * 60 * 1000;

const PROVIDER_CONFIG: Record<CliUpdateProvider, {
  label: string;
  override: string;
  resolve: () => string | null;
}> = {
  claude: { label: 'Claude Code', override: 'CLAUDE_BIN', resolve: findClaudeBin },
  codex: { label: 'Codex', override: 'CODEX_BIN', resolve: findCodexBin },
  meta: { label: 'Muse Code', override: 'MUSE_BIN', resolve: findMuseCodeBin },
  antigravity: { label: 'Antigravity', override: 'AGY_BIN', resolve: findAgyBin },
  grok: { label: 'Grok Build', override: 'GROK_BIN', resolve: findGrokBin },
  kimi: { label: 'Kimi Code', override: 'KIMI_BIN', resolve: findKimiBin },
};

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
let npmGlobalRootCache: { root: string | null; checkedAt: number } | null = null;

function store(): CliUpdateStore {
  if (!globalThis.__cortexCliUpdateStore) {
    globalThis.__cortexCliUpdateStore = {
      latest: new Map(),
      operations: new Map(),
      runningByProvider: new Map(),
      activeOperationId: null,
    };
  }
  return globalThis.__cortexCliUpdateStore;
}

export function redactCliUpdateOutput(value: string): string {
  // Vendor installers should not print credentials, but treat updater output as
  // untrusted: it is retained in memory and returned to the renderer. Header
  // values can contain a scheme plus credential (`Bearer secret`), so redact
  // through the full line rather than stopping at the scheme token.
  return value
    .replace(ANSI_RE, '')
    // Updaters sometimes log JSON responses, so accept quoted credential keys
    // as well as conventional `KEY=value` / `Key: value` output. Stop before
    // JSON delimiters to avoid hiding unrelated fields on the same line.
    .replace(/((?:["'])?\b(?:authorization|proxy-authorization|api[_ -]?key|deployment[_ -]?key|grok[_ -]?deployment[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password)\b(?:["'])?\s*[:=]\s*)[^\r\n,;}\]]+/gi, '$1[redacted]')
    .replace(/\b(bearer|basic)\s+[^\s,;]+/gi, '$1 [redacted]');
}

function cleanOutput(value: string): string {
  return redactCliUpdateOutput(value);
}

function appendOutput(operation: OperationRecord, chunk: string): void {
  for (const rawLine of cleanOutput(chunk).split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    operation.output.push(line.slice(-MAX_LOG_LINE_LENGTH));
  }
  if (operation.output.length > MAX_LOG_LINES) {
    operation.output.splice(0, operation.output.length - MAX_LOG_LINES);
  }
  if (operation.state === 'starting') {
    operation.state = 'running';
    operation.phase = 'Running vendor updater';
    operation.progress = Math.max(operation.progress, 15);
  } else if (operation.state === 'running') {
    operation.progress = Math.max(operation.progress, 55);
  }
}

function conciseOperationError(value: string, fallback: string): string {
  const lines = cleanOutput(value)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return (lines.at(-1) || fallback).slice(-MAX_LOG_LINE_LENGTH);
}

function operationSnapshot(operation: OperationRecord): CliUpdateOperation {
  const { child: _child, ...snapshot } = operation;
  return { ...snapshot, output: snapshot.output.slice() };
}

function isOperationCancelled(operation: OperationRecord): boolean {
  return operation.state === 'cancelled';
}

function operationHoldsLock(operation: OperationRecord | undefined): boolean {
  return Boolean(operation && (
    operation.state === 'starting'
    || operation.state === 'running'
    // Cancellation is asynchronous: keep the update/turn exclusion in place
    // until runOperation observes child exit and executes its finally block.
    || (operation.state === 'cancelled' && operation.finishedAt === null)
  ));
}

function cleanupStore(): void {
  const state = store();
  const now = Date.now();
  for (const [id, operation] of state.operations) {
    if (operation.state === 'starting' || operation.state === 'running') continue;
    if (operation.finishedAt && now - operation.finishedAt > OPERATION_TTL_MS) {
      state.operations.delete(id);
    }
  }
  if (state.activeOperationId) {
    const active = state.operations.get(state.activeOperationId);
    if (!operationHoldsLock(active)) {
      state.activeOperationId = null;
    }
  }
}

function isPathInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function realPathOrSelf(candidate: string): string {
  try {
    return fs.realpathSync(candidate);
  } catch {
    return candidate;
  }
}

/** `existsSync` follows a symlink, so preserve a broken user launcher too. */
function pathEntryExists(candidate: string): boolean {
  try {
    fs.lstatSync(candidate);
    return true;
  } catch {
    return false;
  }
}

function isSymbolicLink(candidate: string): boolean {
  try {
    return fs.lstatSync(candidate).isSymbolicLink();
  } catch {
    return false;
  }
}

function isExplicitOverride(provider: CliUpdateProvider): boolean {
  return Boolean(process.env[PROVIDER_CONFIG[provider].override]);
}

function providerExecutableName(provider: CliUpdateProvider): string {
  if (provider === 'meta') return 'muse';
  if (provider === 'antigravity') return 'agy';
  return provider;
}

function npmPackageFor(provider: CliUpdateProvider): string | null {
  if (provider === 'claude') return '@anthropic-ai/claude-code';
  if (provider === 'codex') return '@openai/codex';
  if (provider === 'grok') return '@xai-official/grok';
  return null;
}

function npmGlobalRoot(): string | null {
  if (npmGlobalRootCache && Date.now() - npmGlobalRootCache.checkedAt < NPM_ROOT_CACHE_MS) {
    return npmGlobalRootCache.root;
  }
  let root: string | null = null;
  try {
    const invocation = commandInvocation(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g']);
    const result = spawnSync(invocation.command, invocation.args, {
      env: commandEnvironment(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 5_000,
    });
    if (!result.error && result.status === 0) {
      const candidate = String(result.stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .reverse()
        .find((line) => path.isAbsolute(line));
      if (candidate) root = path.resolve(candidate);
    }
  } catch {
    // A nonstandard/broken npm installation is external rather than guessed.
  }
  npmGlobalRootCache = { root, checkedAt: Date.now() };
  return root;
}

function isKnownNpmCli(provider: CliUpdateProvider, binary: string, resolved: string): boolean {
  const packageName = npmPackageFor(provider);
  if (!packageName) return false;
  const root = npmGlobalRoot();
  if (!root) return false;
  const packageRoot = path.resolve(root, packageName);
  if (isPathInside(resolved, packageRoot)) return true;

  if (process.platform !== 'win32') return false;
  const expected = path.join(path.dirname(root), `${providerExecutableName(provider)}.cmd`);
  return path.resolve(binary).toLowerCase() === path.resolve(expected).toLowerCase() && fs.existsSync(packageRoot);
}

/** Identify paths that the vendor/native installers own, without guessing that
 * arbitrary Homebrew, Volta, nvm, or manually selected executables are safe to
 * replace. */
function provenanceFor(provider: CliUpdateProvider, binary: string): CliUpdateProvenance {
  if (isExplicitOverride(provider)) return 'external';
  if (!path.isAbsolute(binary)) return 'unknown';

  const home = os.homedir();
  const resolved = path.resolve(realPathOrSelf(binary));
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');

  if (isKnownNpmCli(provider, binary, resolved)) return 'managed';
  if (provider === 'meta' && !isSymbolicLink(binary) && path.dirname(resolved) === path.resolve(realPathOrSelf(museInstallDirectory()))) return 'managed';

  // Match the exact layouts that the platform installers recognise. A home
  // directory is not ownership proof: users often keep custom launchers and
  // wrappers under provider config directories.
  if (process.platform === 'win32') {
    const directPaths: Record<CliUpdateProvider, string[]> = {
      claude: [
        path.join(home, '.local', 'bin', 'claude.exe'),
        path.join(localAppData, 'Programs', 'Claude', 'bin', 'claude.exe'),
      ],
      codex: [path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')],
      meta: [],
      antigravity: [path.join(localAppData, 'agy', 'bin', 'agy.exe')],
      // findGrokBin() checks PATH before GROK_HOME. Preserve ownership of the
      // vendor default too when that path is what Cortex actually selected.
      grok: [
        path.join(GROK_CLI_HOME, 'bin', 'grok.exe'),
        path.join(home, '.grok', 'bin', 'grok.exe'),
      ],
      kimi: [
        path.join(KIMI_CLI_HOME, 'bin', 'kimi.exe'),
        path.join(localAppData, 'Programs', 'Python', 'Scripts', 'kimi.exe'),
      ],
    };
    if (directPaths[provider].some((candidate) => path.resolve(binary).toLowerCase() === path.resolve(candidate).toLowerCase())) {
      return 'managed';
    }
    // Modern Codex's visible `bin` is a junction into this vendor-owned tree.
    if (provider === 'codex' && isPathInside(resolved, path.join(home, '.codex', 'packages', 'standalone', 'releases'))) {
      return 'managed';
    }
    return 'external';
  }

  if (provider === 'claude' && isPathInside(resolved, path.join(home, '.local', 'share', 'claude', 'versions'))) {
    return 'managed';
  }
  if (provider === 'codex' && isPathInside(resolved, path.join(home, '.codex', 'packages', 'standalone', 'releases'))) {
    return 'managed';
  }
  if (provider === 'grok') {
    // xAI's installer honours GROK_BIN_DIR for the launcher, but retains its
    // downloaded artifacts under ~/.grok. Accept either root so a Cortex
    // GROK_HOME launcher remains eligible for its explicit update action.
    const downloadRoots = new Set([
      path.join(home, '.grok', 'downloads'),
      path.join(GROK_CLI_HOME, 'downloads'),
    ]);
    for (const root of downloadRoots) {
      if (!isPathInside(resolved, root)) continue;
      const relative = path.relative(root, resolved).replace(/\\/g, '/');
      if (relative.startsWith('grok-')) return 'managed';
    }
  }
  if (provider === 'kimi') {
    const managedLaunchers = [
      path.join(home, '.local', 'bin', 'kimi'),
      path.join(KIMI_CLI_HOME, 'bin', 'kimi'),
    ];
    if (managedLaunchers.some((candidate) => path.resolve(binary) === candidate)) return 'managed';
  }
  // Antigravity's official Unix installer owns this one direct launcher; a
  // symlink is not enough because its target might be user-managed.
  const directAgy = path.join(home, '.local', 'bin', 'agy');
  if (provider === 'antigravity' && !isSymbolicLink(binary) && path.resolve(binary) === directAgy) return 'managed';
  return 'external';
}

/** Parse a vendor CLI version from its terse version/update output. */
export function parseCliVersion(value: string): string | null {
  const normalized = cleanOutput(value).trim();
  // Keep prerelease/build suffixes because vendor update channels can use them.
  const match = normalized.match(/\bv?(\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return match?.[1] || null;
}

interface ComparableVersion {
  parts: number[];
  prerelease: string | null;
}

function versionParts(value: string): ComparableVersion | null {
  const match = value.trim().replace(/^v/i, '').match(/^(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    parts: match[1].split('.').map((part) => Number.parseInt(part, 10)),
    prerelease: match[2] || null,
  };
}

function comparePrerelease(current: string | null, candidate: string | null): number {
  // A stable release supersedes a prerelease with the same numeric version.
  if (!current && !candidate) return 0;
  if (!current) return -1;
  if (!candidate) return 1;
  const currentParts = current.split('.');
  const candidateParts = candidate.split('.');
  const length = Math.max(currentParts.length, candidateParts.length);
  for (let index = 0; index < length; index += 1) {
    const left = currentParts[index];
    const right = candidateParts[index];
    if (left === undefined) return 1;
    if (right === undefined) return -1;
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) return Number(right) > Number(left) ? 1 : -1;
    // Semver orders numeric identifiers before non-numeric identifiers.
    if (leftNumber !== rightNumber) return rightNumber ? -1 : 1;
    return right.localeCompare(left) > 0 ? 1 : -1;
  }
  return 0;
}

/** Returns positive when `candidate` is newer than `current`.  Null means
 * their vendor version formats cannot be compared safely. */
export function compareCliVersions(current: string, candidate: string): number | null {
  const left = versionParts(current);
  const right = versionParts(candidate);
  if (!left || !right) return null;
  const length = Math.max(left.parts.length, right.parts.length);
  for (let index = 0; index < length; index += 1) {
    const a = left.parts[index] || 0;
    const b = right.parts[index] || 0;
    if (b > a) return 1;
    if (b < a) return -1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

interface CommandResult {
  exitCode: number | null;
  output: string;
  error?: string;
}

function commandEnvironment(
  provider?: CliUpdateProvider,
  disableGrokAutoUpdater = false,
  disableAgyAutoUpdater = false,
  disableClaudeAutoUpdater = false,
  nonInteractiveCodex = false,
  extraEnv?: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = scrubLocalConciergeProviderEnvironment({ ...process.env, ...extraEnv, NO_COLOR: '1', FORCE_COLOR: '0' });
  // Never allow Grok's automatic updater to run as a side effect of a check;
  // the explicit update action below is the only mutation point.
  if (provider === 'grok' && disableGrokAutoUpdater) env.GROK_DISABLE_AUTOUPDATER = '1';
  // Antigravity also self-updates during ordinary commands unless this flag is
  // set. Read-only probes must not replace a CLI outside the explicit,
  // turn-locked update operation.
  if (provider === 'antigravity' && disableAgyAutoUpdater) env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true';
  if (provider === 'claude' && disableClaudeAutoUpdater) Object.assign(env, CLAUDE_NO_AUTO_UPDATE_ENV);
  // An About-modal job has no place to render a vendor terminal prompt. The
  // one Windows layout that requires confirmation is rejected before spawn.
  if (provider === 'codex' && nonInteractiveCodex) env.CODEX_NON_INTERACTIVE = '1';
  if (provider === 'meta') {
    env.MUSE_NO_AUTO_UPDATE = '1';
    delete env.CORTEX_META_PROXY_TOKEN;
    return scrubMetaApiSecrets(env);
  }
  return env;
}

function quoteWindowsCmdArgument(value: string): string {
  if (/\r|\n/.test(value)) throw new Error('Refusing to run a Windows command argument containing a line break.');
  // cmd.exe expands %, !, and metacharacters even when a value is quoted. The
  // app never needs them for our fixed updater argv; rejecting them is safer
  // than allowing an overridden .cmd path to become shell syntax.
  if (/[!%&|<>()^]/.test(value)) throw new Error('Refusing to run a Windows .cmd path with shell metacharacters.');
  return `"${value.replace(/"/g, '""')}"`;
}

function commandInvocation(command: string, args: string[]): { command: string; args: string[] } {
  if (process.platform !== 'win32' || !/\.(?:cmd|bat)$/i.test(command)) return { command, args };
  const commandLine = [quoteWindowsCmdArgument(command), ...args.map(quoteWindowsCmdArgument)].join(' ');
  return {
    command: process.env.ComSpec || process.env.COMSPEC || 'cmd.exe',
    args: ['/d', '/v:off', '/s', '/c', commandLine],
  };
}

function terminateChild(
  child: ChildProcess,
  processGroup = false,
  signal: NodeJS.Signals = 'SIGTERM',
): void {
  if (process.platform === 'win32') {
    if (child.pid) {
      try {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        // `spawn()` reports a missing/unlaunchable taskkill asynchronously;
        // without this listener Node treats it as an unhandled child error.
        // Fall back to terminating the direct child in that rare case.
        killer.once('error', () => {
          try { child.kill(); } catch { /* process already exited */ }
        });
        killer.unref();
        return;
      } catch {
        // Fall through to Node's direct child termination.
      }
    }
    child.kill();
    return;
  }
  if (processGroup && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // The process may have already exited or not have a separate group.
    }
  }
  child.kill(signal);
}

function spawnCapture(
  command: string,
  args: string[],
  options: {
    provider?: CliUpdateProvider;
    timeoutMs?: number;
    operation?: OperationRecord;
    disableGrokAutoUpdater?: boolean;
    disableAgyAutoUpdater?: boolean;
    disableClaudeAutoUpdater?: boolean;
    nonInteractiveCodex?: boolean;
    extraEnv?: Record<string, string | undefined>;
  } = {},
): Promise<CommandResult> {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let forceTimer: ReturnType<typeof setTimeout> | null = null;
    let child: ChildProcess;
    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      resolve(result);
    };
    const append = (chunk: string) => {
      output = (output + cleanOutput(chunk)).slice(-MAX_LOG_LINES * MAX_LOG_LINE_LENGTH);
      if (options.operation) appendOutput(options.operation, chunk);
    };

    try {
      const invocation = commandInvocation(command, args);
      child = spawn(invocation.command, invocation.args, {
        env: commandEnvironment(
          options.provider,
          options.disableGrokAutoUpdater,
          options.disableAgyAutoUpdater,
          options.disableClaudeAutoUpdater,
          options.nonInteractiveCodex,
          options.extraEnv,
        ),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        // Official installer shells can spawn a downloader. Put mutation jobs
        // in their own Unix process group so timeout/cancel can terminate the
        // whole job rather than leaving a downloader behind.
        detached: process.platform !== 'win32' && Boolean(options.operation),
      });
    } catch (error) {
      finish({ exitCode: null, output, error: error instanceof Error ? error.message : 'Could not start command' });
      return;
    }

    if (options.operation) options.operation.child = child;
    child.stdout?.on('data', (chunk) => append(chunk.toString()));
    child.stderr?.on('data', (chunk) => append(chunk.toString()));
    child.on('error', (error) => finish({ exitCode: null, output, error: error.message }));
    child.on('close', (exitCode) => finish({
      exitCode,
      output,
      error: timedOut ? `Command timed out after ${Math.round((options.timeoutMs || COMMAND_TIMEOUT_MS) / 1000)} seconds` : undefined,
    }));

    timer = setTimeout(() => {
      timedOut = true;
      terminateChild(child, Boolean(options.operation));
      forceTimer = setTimeout(() => {
        // A vendor shell can trap SIGTERM. Operations use a detached Unix
        // group, so escalate the whole group. Do not resolve the job here:
        // particularly on Windows taskkill is asynchronous, and releasing the
        // update/turn lock before `close` could race a still-mutating updater.
        terminateChild(child, Boolean(options.operation), 'SIGKILL');
        if (options.operation && !isOperationCancelled(options.operation)) {
          options.operation.phase = 'Updater timed out; waiting for it to stop';
          appendOutput(options.operation, 'Updater timed out; waiting for its process to stop before Cortex can use this CLI again.');
        }
      }, 5_000);
      forceTimer.unref?.();
    }, options.timeoutMs || COMMAND_TIMEOUT_MS);
  });
}

async function probeInstalled(provider: CliUpdateProvider): Promise<{
  installed: boolean;
  path: string | null;
  provenance: CliUpdateProvenance;
  currentVersion: string | null;
  error?: string;
}> {
  const binary = PROVIDER_CONFIG[provider].resolve();
  if (!binary) return { installed: false, path: process.env[PROVIDER_CONFIG[provider].override] || null,
    provenance: isExplicitOverride(provider) ? 'external' : 'unknown', currentVersion: null };
  const args = provider === 'grok' ? ['version'] : provider === 'kimi' ? ['info', '--json'] : ['--version'];
  let result = await spawnCapture(binary, args, {
    provider,
    timeoutMs: 10_000,
    disableGrokAutoUpdater: provider === 'grok',
    disableAgyAutoUpdater: provider === 'antigravity',
    disableClaudeAutoUpdater: provider === 'claude',
    extraEnv: provider === 'kimi' ? { KIMI_CLI_NO_AUTO_UPDATE: '1' } : undefined,
  });
  // Older Grok versions used --version; support them without treating an older
  // CLI as missing merely because its spelling differs.
  if (provider === 'grok' && (result.exitCode !== 0 || result.error)) {
    result = await spawnCapture(binary, ['--version'], {
      provider,
      timeoutMs: 10_000,
      disableGrokAutoUpdater: true,
    });
  }
  const installed = result.exitCode === 0 && !result.error;
  const failure = cleanOutput(result.error || result.output).trim();
  const missing = /\bENOENT\b|command not found|not found|no such file/i.test(failure);
  const binaryEntryExists = path.isAbsolute(binary) && pathEntryExists(binary);
  // A selected path can exist yet fail --version (a broken executable, stale
  // launcher, or wrapper). It is still owned by whoever put it there. Do not
  // reinterpret it as a missing CLI and overwrite it with a vendor installer.
  const provenance = installed || binaryEntryExists
    ? provenanceFor(provider, binary)
    : (isExplicitOverride(provider) ? 'external' : 'unknown');
  return {
    installed,
    path: installed || binaryEntryExists ? binary : null,
    provenance,
    currentVersion: installed ? (provider === 'kimi' ? parseKimiCliVersion(result.output) : parseCliVersion(result.output)) : null,
    // A missing executable is expected and gets the friendly Install state;
    // retain diagnostics only for a present-but-unusable CLI.
    error: installed || missing ? undefined : failure || undefined,
  };
}

function parseKimiCliVersion(value: string): string | null {
  try {
    const parsed = JSON.parse(value) as { kimi_cli_version?: unknown };
    if (typeof parsed.kimi_cli_version === 'string' && parsed.kimi_cli_version.trim()) {
      return parsed.kimi_cli_version.trim();
    }
  } catch {
    // Fall back to the generic version parser below.
  }
  return parseCliVersion(value);
}

async function fetchText(url: string, options: RequestInit = {}): Promise<{ text: string; response: Response }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.1', ...(options.headers || {}) },
    });
    const text = await response.text();
    if (!response.ok && response.status !== 302 && response.status !== 301) {
      throw new Error(`Release check returned HTTP ${response.status}`);
    }
    return { text, response };
  } finally {
    clearTimeout(timeout);
  }
}

function versionFromUnknown(value: unknown): string | null {
  if (typeof value === 'string') return parseCliVersion(value);
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  for (const key of ['version', 'latestVersion', 'latest_version', 'latest', 'tag_name', 'tag']) {
    const found = versionFromUnknown(record[key]);
    if (found) return found;
  }
  return null;
}

function antigravityManifestPlatform(): string | null {
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'amd64' : null;
  if (!arch) return null;
  if (process.platform === 'darwin') return `darwin_${arch}`;
  if (process.platform === 'win32') return `windows_${arch}`;
  if (process.platform === 'linux') return `linux_${arch}`;
  return null;
}

async function fetchLatest(provider: CliUpdateProvider, binary: string | null): Promise<LatestResult> {
  try {
    if (provider === 'claude') {
      const { text } = await fetchText('https://downloads.claude.ai/claude-code-releases/latest');
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* plain-version response */ }
      return { version: versionFromUnknown(parsed) || parseCliVersion(text), error: undefined };
    }

    if (provider === 'codex') {
      const { response } = await fetchText('https://github.com/openai/codex/releases/latest', {
        method: 'HEAD',
        redirect: 'manual',
      });
      const location = response.headers.get('location') || '';
      const tag = location.split('/').filter(Boolean).pop() || '';
      return { version: parseCliVersion(tag), error: tag ? undefined : 'Codex latest-release redirect did not include a version.' };
    }

    if (provider === 'antigravity') {
      const platform = antigravityManifestPlatform();
      if (!platform) return { version: null, error: `Antigravity update checks are not available on ${process.platform}/${process.arch}.` };
      const { text } = await fetchText(
        `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${platform}.json`,
      );
      const parsed = JSON.parse(text) as unknown;
      return { version: versionFromUnknown(parsed), error: undefined };
    }

    if (provider === 'meta' || provider === 'kimi') {
      return { version: null, updateAvailable: null };
    }

    // Grok provides its own non-mutating JSON check, which keeps channel
    // semantics (stable vs alpha) with the installed vendor CLI.
    if (!binary) return { version: null, updateAvailable: null, error: 'Install Grok Build to check its selected update channel.' };
    const result = await spawnCapture(binary, ['update', '--check', '--json'], {
      provider: 'grok',
      timeoutMs: COMMAND_TIMEOUT_MS,
      disableGrokAutoUpdater: true,
    });
    if (result.exitCode !== 0 || result.error) {
      return { version: null, updateAvailable: null, error: cleanOutput(result.error || result.output).trim() || 'Grok could not check for updates.' };
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(result.output) as Record<string, unknown>;
    } catch {
      return { version: parseCliVersion(result.output), updateAvailable: null, error: 'Grok returned an unrecognised update-check response.' };
    }
    const available = typeof parsed.updateAvailable === 'boolean'
      ? parsed.updateAvailable
      : typeof parsed.update_available === 'boolean' ? parsed.update_available : null;
    return { version: versionFromUnknown(parsed), updateAvailable: available };
  } catch (error) {
    return { version: null, updateAvailable: null, error: error instanceof Error ? error.message : 'Could not check for updates.' };
  }
}

/**
 * The current official Windows Codex bootstrapper deliberately asks before it
 * converts its pre-junction `bin` layout. The in-app job has no interactive
 * console, so detect that exact vendor layout and direct the user to the
 * regular PowerShell installer instead of starting an updater that cannot
 * complete the required confirmation.
 */
function hasLegacyWindowsCodexLayout(binary: string | null): boolean {
  if (process.platform !== 'win32' || !binary || !path.isAbsolute(binary)) return false;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const visibleBin = path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin');
  const visibleBinary = path.join(visibleBin, 'codex.exe');
  if (path.resolve(binary).toLowerCase() !== path.resolve(visibleBinary).toLowerCase()) return false;
  try {
    const stat = fs.lstatSync(visibleBin);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    const knownFiles = new Set([
      'codex.exe',
      'rg.exe',
      'codex-command-runner.exe',
      'codex-windows-sandbox.exe',
      'codex-windows-sandbox-setup.exe',
    ]);
    const entries = fs.readdirSync(visibleBin, { withFileTypes: true });
    return entries.some((entry) => entry.name.toLowerCase() === 'codex.exe')
      && entries.some((entry) => entry.name.toLowerCase() === 'rg.exe')
      && entries.every((entry) => !entry.isDirectory() && knownFiles.has(entry.name.toLowerCase()));
  } catch {
    return false;
  }
}

function cachedLatest(provider: CliUpdateProvider): CachedLatest | null {
  const cache = store().latest.get(provider);
  if (!cache || Date.now() - cache.checkedAt > LATEST_CACHE_MS) return null;
  return cache;
}

async function inspectProvider(provider: CliUpdateProvider, refresh: boolean): Promise<CliUpdateInfo> {
  const probe = await probeInstalled(provider);
  let latest = cachedLatest(provider);
  // A status read is local-only unless the user explicitly asks to check. This
  // keeps app startup/private local state inspection from becoming background
  // vendor traffic; the UI's Check button uses refresh=1.
  if (refresh) {
    latest = { ...(await fetchLatest(provider, probe.installed ? probe.path : null)), checkedAt: Date.now() };
    store().latest.set(provider, latest);
  }

  const latestVersion = latest?.version ?? null;
  const comparable = probe.currentVersion && latestVersion
    ? compareCliVersions(probe.currentVersion, latestVersion)
    : null;
  const updateAvailable = probe.installed
    ? (latest?.updateAvailable ?? (comparable === null ? null : comparable > 0))
    : null;
  const hasOverride = isExplicitOverride(provider);
  const externallyManaged = probe.provenance === 'external';
  const interactiveMigrationRequired = provider === 'codex'
    && probe.installed
    && !hasOverride
    && hasLegacyWindowsCodexLayout(probe.path);
  const message = hasOverride
    ? `${PROVIDER_CONFIG[provider].override} is set; Cortex will not replace that executable.`
    : provider === 'meta' && probe.installed
      ? 'Muse Code uses its official installer for updates; latest-version checks are not available.'
    : provider === 'kimi' && probe.installed
      ? 'Update checks are not available for Kimi yet. Update uses a resolved `uv` executable or the official bootstrap when `uv` is absent.'
    : interactiveMigrationRequired
      ? 'This older Windows Codex installation needs a one-time interactive migration. Run install.ps1 in a normal PowerShell window and approve its prompt.'
    : !probe.installed
      ? `Install ${PROVIDER_CONFIG[provider].label} to use this provider.`
      : externallyManaged
        ? 'This CLI is installed outside Cortex-managed locations. Update it with its owning package manager.'
        : updateAvailable === false
          ? 'Up to date.'
          : undefined;

  return {
    provider,
    label: PROVIDER_CONFIG[provider].label,
    installed: probe.installed,
    path: probe.path,
    provenance: probe.provenance,
    currentVersion: probe.currentVersion,
    latestVersion,
    updateAvailable,
    updateSupported: !hasOverride && !interactiveMigrationRequired && !externallyManaged,
    ...(interactiveMigrationRequired ? { interactiveMigrationRequired: true } : {}),
    message,
    error: probe.error || latest?.error,
    lastChecked: latest?.checkedAt ?? null,
  };
}

export function isCliUpdateProvider(value: unknown): value is CliUpdateProvider {
  return typeof value === 'string' && (CLI_UPDATE_PROVIDERS as readonly string[]).includes(value);
}

/** Local-model turns run an isolated Codex app-server, so they consume the
 * same Codex executable and must participate in its replacement lock. */
export function cliUpdateProviderForEngine(provider: EngineKind): CliUpdateProvider | null {
  if (provider === 'local') return 'codex';
  return isCliUpdateProvider(provider) ? provider : null;
}

export function getInstalledCliInfo(provider: CliUpdateProvider): Promise<CliUpdateInfo> {
  return inspectProvider(provider, false);
}

export async function getCliUpdateOverview(refresh = false): Promise<{ providers: CliUpdateInfo[]; operation?: CliUpdateOperation }> {
  cleanupStore();
  const providers = await Promise.all(CLI_UPDATE_PROVIDERS.map((provider) => inspectProvider(provider, refresh)));
  const operations = Array.from(store().operations.values()).sort((a, b) => b.startedAt - a.startedAt);
  const operation = operations.find((candidate) => operationHoldsLock(candidate)) || operations[0];
  return { providers, ...(operation ? { operation: operationSnapshot(operation) } : {}) };
}

export function getCliUpdateOperation(id: string): CliUpdateOperation | null {
  cleanupStore();
  const operation = store().operations.get(id);
  return operation ? operationSnapshot(operation) : null;
}

/**
 * Locks held by the platform installer, which updates the managed CLIs during
 * an app self-update from its own detached process.
 *
 * That process cannot see this module's in-memory lock, so the two sides share
 * one directory in the data dir: the installer creates `<provider>` before it
 * touches a CLI and removes it afterwards. Cortex only reads these files.
 *
 * A crashed installer must not block chat forever, so a lock counts only while
 * its recorded process is alive — and, when the pid is unreadable, only while
 * the file is recent.
 */
const INSTALLER_LOCK_DIR = path.join(CORTEX_DATA_DIR, 'cli-update-locks');
const INSTALLER_LOCK_MAX_AGE_MS = 15 * 60 * 1000;

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

export function installerCliUpdateLockHeld(provider: CliUpdateProvider): boolean {
  const lockFile = path.join(INSTALLER_LOCK_DIR, provider);
  let stats: fs.Stats;
  try {
    stats = fs.statSync(lockFile);
  } catch {
    return false;
  }
  const pid = Number.parseInt(fs.readFileSync(lockFile, 'utf8').trim(), 10);
  if (Number.isInteger(pid) && pid > 0) return processIsAlive(pid);
  return Date.now() - stats.mtimeMs < INSTALLER_LOCK_MAX_AGE_MS;
}

/** Session routes use this synchronous guard immediately before registering a
 * turn, closing the update/turn race without asking the renderer to infer it.
 * It covers both updaters: this module's own jobs and the platform installer's. */
export function isCliUpdateRunningForProvider(provider: CliUpdateProvider): boolean {
  const id = store().runningByProvider.get(provider);
  const operation = id ? store().operations.get(id) : undefined;
  return operationHoldsLock(operation) || installerCliUpdateLockHeld(provider);
}

export function isCliUpdateRunningForEngine(provider: EngineKind): boolean {
  const cliProvider = cliUpdateProviderForEngine(provider);
  return cliProvider ? isCliUpdateRunningForProvider(cliProvider) : false;
}

function hasActiveTurnUsingCli(provider: CliUpdateProvider): boolean {
  return hasActiveTurnForProvider(provider)
    || hasSessionTurnForProvider(provider)
    || (provider === 'codex' && (
      hasActiveTurnForProvider('local')
      || hasSessionTurnForProvider('local')
    ));
}

function isNpmManagedPath(provider: CliUpdateProvider, binary: string): boolean {
  return isKnownNpmCli(provider, binary, path.resolve(realPathOrSelf(binary)));
}

interface CliUpdateCommand {
  command: string;
  args: string[];
  /** Fixed environment values derived from Cortex configuration, never UI input. */
  extraEnv?: Record<string, string | undefined>;
}

function updateCommand(provider: CliUpdateProvider, info: CliUpdateInfo): CliUpdateCommand {
  if (provider === 'meta') return museCliInstallCommand();
  const npmPackage = npmPackageFor(provider);
  if (npmPackage && info.path && isNpmManagedPath(provider, info.path)) {
    return {
      command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
      args: ['install', '-g', `${npmPackage}@latest`],
    };
  }

  if (provider === 'claude') return { command: info.path || findClaudeBin(), args: ['update'] };
  if (provider === 'antigravity') return { command: info.path || findAgyBin(), args: ['update'] };
  // Omit --stable so a Grok CLI already configured for alpha/another vendor
  // channel updates within that selected channel—the same one its check used.
  if (provider === 'grok') return { command: info.path || findGrokBin(), args: ['update'] };
  if (provider === 'kimi') return kimiCliUpdateCommand();

  // Codex's official installer is the supported update mechanism across the
  // native binary versions.  Keep the URL literal here rather than accepting a
  // caller-provided one, and use a fixed shell/powershell invocation.
  if (process.platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://chatgpt.com/codex/install.ps1 | iex'],
    };
  }
  return { command: '/bin/bash', args: ['-lc', 'set -o pipefail; curl -fsSL https://chatgpt.com/codex/install.sh | sh'] };
}

function installCommand(provider: CliUpdateProvider): CliUpdateCommand {
  if (provider === 'meta') return museCliInstallCommand();
  if (provider === 'kimi') return kimiCliInstallCommand();
  if (process.platform === 'win32') {
    const url = provider === 'claude'
      ? 'https://claude.ai/install.ps1'
      : provider === 'codex'
        ? 'https://chatgpt.com/codex/install.ps1'
        : provider === 'antigravity'
      ? 'https://antigravity.google/cli/install.ps1'
      : 'https://x.ai/cli/install.ps1';
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `irm ${url} | iex`],
      // xAI exposes GROK_BIN_DIR rather than GROK_HOME. Keep a first install
      // in the launcher directory that findGrokBin() will subsequently use.
      ...(provider === 'grok' ? { extraEnv: { GROK_BIN_DIR: path.join(GROK_CLI_HOME, 'bin') } } : {}),
    };
  }

  const url = provider === 'claude'
    ? 'https://claude.ai/install.sh'
    : provider === 'codex'
      ? 'https://chatgpt.com/codex/install.sh'
      : provider === 'antigravity'
        ? 'https://antigravity.google/cli/install.sh'
        : 'https://x.ai/cli/install.sh';
  return {
    command: '/bin/bash',
    args: ['-lc', `set -o pipefail; curl -fsSL ${url} | bash`],
    ...(provider === 'grok' ? { extraEnv: { GROK_BIN_DIR: path.join(GROK_CLI_HOME, 'bin') } } : {}),
  };
}

export class CliUpdateRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string) {
    super(message);
    this.name = 'CliUpdateRequestError';
  }
}

async function runOperation(operation: OperationRecord, before: CliUpdateInfo): Promise<void> {
  const state = store();
  try {
    if (isOperationCancelled(operation)) return;
    operation.state = 'running';
    operation.phase = operation.action === 'install' ? 'Starting installer' : 'Starting updater';
    operation.progress = 10;
    appendOutput(operation, `${operation.action === 'install' ? 'Installing' : 'Updating'} ${PROVIDER_CONFIG[operation.provider].label}…`);
    if (operation.provider === 'meta') {
      const { closeMuseCodeHosts } = await import('./meta-model-api/muse-code-host');
      await closeMuseCodeHosts();
      if (isOperationCancelled(operation)) return;
    }
    const command = operation.action === 'install'
      ? installCommand(operation.provider)
      : updateCommand(operation.provider, before);
    const result = await spawnCapture(command.command, command.args, {
      provider: operation.provider,
      timeoutMs: 10 * 60 * 1000,
      operation,
      nonInteractiveCodex: operation.provider === 'codex',
      extraEnv: command.extraEnv,
    });
    operation.child = undefined;
    if (isOperationCancelled(operation)) return;
    if (result.exitCode !== 0 || result.error) {
      throw new Error(conciseOperationError(
        result.error || result.output,
        `Updater exited with code ${result.exitCode ?? 'unknown'}.`,
      ));
    }

    // A successful process exit is not enough: re-resolve the executable used
    // by Cortex and make sure it is now usable. This catches stale local-bin
    // links and installers that updated a different PATH entry.
    state.latest.delete(operation.provider);
    operation.phase = 'Verifying installed CLI';
    operation.progress = 85;
    const after = await inspectProvider(operation.provider, true);
    if (!after.installed) {
      throw new Error(`The updater finished, but Cortex still cannot run ${PROVIDER_CONFIG[operation.provider].label}.`);
    }
    if (after.currentVersion && after.latestVersion && compareCliVersions(after.currentVersion, after.latestVersion) === 1) {
      if (operation.provider === 'claude') {
        // Claude's native updater respects the user's update channel and
        // minimum-version configuration. The public latest endpoint can be
        // newer by design, so a usable successful update is not an error.
        appendOutput(operation, `Claude Code remains on ${after.currentVersion}; its configured update channel or minimum version may differ from public latest ${after.latestVersion}.`);
      } else {
        throw new Error(`The updater finished, but Cortex still resolves ${after.currentVersion} while ${after.latestVersion} is available. Check the displayed CLI path for another installation.`);
      }
    }
    operation.progress = 100;
    operation.phase = 'Up to date';
    operation.state = 'success';
    appendOutput(operation, `${PROVIDER_CONFIG[operation.provider].label} is ready at ${after.path || 'the resolved CLI path'}.`);
  } catch (error) {
    if (operation.state !== 'cancelled') {
      operation.state = 'error';
      operation.phase = 'Failed';
      operation.error = error instanceof Error ? error.message : 'CLI update failed.';
      appendOutput(operation, operation.error);
    }
  } finally {
    operation.child = undefined;
    operation.finishedAt = Date.now();
    if (state.runningByProvider.get(operation.provider) === operation.id) {
      state.runningByProvider.delete(operation.provider);
    }
    if (state.activeOperationId === operation.id) state.activeOperationId = null;
  }
}

export async function startCliUpdate(
  provider: CliUpdateProvider,
  action: CliUpdateAction,
): Promise<CliUpdateOperation> {
  cleanupStore();
  if (hasActiveTurnUsingCli(provider)) {
    throw new CliUpdateRequestError(
      `Finish or stop the active ${PROVIDER_CONFIG[provider].label} turn before updating its CLI.`,
      409,
      'provider_turn_active',
    );
  }

  if (installerCliUpdateLockHeld(provider)) {
    throw new CliUpdateRequestError(
      `The ${PROVIDER_CONFIG[provider].label} CLI is being updated by the Cortex installer. Wait for that update to finish.`,
      409,
      'cli_update_in_progress',
    );
  }

  // No turn is running, so held CLIs are idle; they must not keep the old binary in use.
  if (provider === 'claude') await releaseAllHeldClaudeSessions('cli_update');

  const state = store();
  const runningId = state.runningByProvider.get(provider);
  if (runningId) {
    const running = state.operations.get(runningId);
    if (running) return operationSnapshot(running);
  }
  const activeId = state.activeOperationId;
  if (activeId) {
    const active = state.operations.get(activeId);
    if (active && operationHoldsLock(active)) {
      throw new CliUpdateRequestError(
        `Another CLI update (${PROVIDER_CONFIG[active.provider].label}) is already running. Wait for it to finish first.`,
        409,
        'cli_update_in_progress',
      );
    }
  }

  const before = await inspectProvider(provider, false);
  // inspectProvider is asynchronous, so repeat the active-turn check directly
  // before atomically publishing the update lock.
  if (hasActiveTurnUsingCli(provider)) {
    throw new CliUpdateRequestError(
      `Finish or stop the active ${PROVIDER_CONFIG[provider].label} turn before updating its CLI.`,
      409,
      'provider_turn_active',
    );
  }
  const currentActiveId = state.activeOperationId;
  if (currentActiveId) {
    const currentActive = state.operations.get(currentActiveId);
    if (currentActive && operationHoldsLock(currentActive)) {
      throw new CliUpdateRequestError(
        `Another CLI update (${PROVIDER_CONFIG[currentActive.provider].label}) is already running. Wait for it to finish first.`,
        409,
        'cli_update_in_progress',
      );
    }
  }
  if (action === 'install' && before.installed) {
    throw new CliUpdateRequestError(`${PROVIDER_CONFIG[provider].label} is already installed; choose Update instead.`, 409, 'cli_already_installed');
  }
  if (action === 'update' && !before.installed) {
    throw new CliUpdateRequestError(`${PROVIDER_CONFIG[provider].label} is not installed; choose Install instead.`, 409, 'cli_not_installed');
  }
  if (action === 'update' && before.interactiveMigrationRequired) {
    throw new CliUpdateRequestError(
      before.message || 'This Codex installation needs an interactive migration before it can be updated.',
      409,
      'codex_interactive_migration_required',
    );
  }
  if (action === 'update' && !before.updateSupported) {
    throw new CliUpdateRequestError(
      before.message || 'This CLI is externally managed and cannot be updated by Cortex.',
      409,
      'cli_externally_managed',
    );
  }
  if (action === 'install' && !before.updateSupported) {
    throw new CliUpdateRequestError(
      before.message || 'This CLI is externally managed and cannot be installed by Cortex.',
      409,
      'cli_externally_managed',
    );
  }

  const operation: OperationRecord = {
    id: randomUUID(),
    provider,
    action,
    state: 'starting',
    progress: 2,
    phase: 'Preparing update',
    output: [],
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
  };
  state.operations.set(operation.id, operation);
  state.runningByProvider.set(provider, operation.id);
  state.activeOperationId = operation.id;
  void runOperation(operation, before);
  return operationSnapshot(operation);
}

/** The UI does not expose cancellation because vendor installers may be in an
 * atomic replace step. This exists for a future controlled shutdown path and
 * terminates the process tree Cortex started where the platform supports it. */
export function cancelCliUpdate(id: string): CliUpdateOperation | null {
  const operation = store().operations.get(id);
  if (!operation) return null;
  if (operation.state === 'starting' || operation.state === 'running') {
    if (operation.child) {
      terminateChild(operation.child, true);
      const child = operation.child;
      const escalation = setTimeout(() => {
        if (operation.state === 'cancelled' && operation.child === child) {
          terminateChild(child, true, 'SIGKILL');
        }
      }, 5_000);
      escalation.unref?.();
    }
    operation.state = 'cancelled';
    operation.phase = 'Cancelled';
    operation.error = 'CLI update cancelled.';
  }
  return operationSnapshot(operation);
}

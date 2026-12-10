import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  CLI_ANYTHING_ROOT,
  CLI_ANYTHING_SHIMS_ROOT,
  cliAnythingActiveFile,
  cliAnythingReleasesRoot,
  cliAnythingToolRoot,
  resolveInsideCliAnything,
} from './paths';
import {
  activateCliAnythingReceipt,
  ensureCliAnythingRoots,
  persistCliAnythingOperation,
  readCliAnythingReceipt,
  readPersistedCliAnythingOperation,
  writeCliAnythingReceipt,
} from './store';
import { findInstalledSkillSource } from './skills';
import { removeCliAnythingShim, writeCliAnythingShim } from './runtime';
import {
  CLI_ANYTHING_TRUST_MANIFEST_SHA256,
  CLI_ANYTHING_UPSTREAM_REPOSITORY,
  trustedCliAnythingTool,
  TRUSTED_CLI_ANYTHING_TOOLS,
} from './trust-manifest';
import type {
  CliAnythingInstallPlan,
  CliAnythingInstalledTool,
  CliAnythingLifecycleAction,
  CliAnythingOperation,
  CliAnythingReceipt,
} from './types';
import { invalidateCortexSkillsCache } from '@/lib/cortex-skills/registry';

interface StoredPlan extends CliAnythingInstallPlan { owner: string }
interface StoredOperation extends CliAnythingOperation { controller: AbortController; child?: ChildProcess }

const stateRoot = globalThis as typeof globalThis & {
  __cortexCliAnythingLifecycle?: {
    plans: Map<string, StoredPlan>;
    operations: Map<string, StoredOperation>;
    runningByTool: Map<string, string>;
  };
};
const lifecycle = stateRoot.__cortexCliAnythingLifecycle ?? {
  plans: new Map<string, StoredPlan>(),
  operations: new Map<string, StoredOperation>(),
  runningByTool: new Map<string, string>(),
};
stateRoot.__cortexCliAnythingLifecycle = lifecycle;

const PLAN_TTL_MS = 10 * 60_000;
const MAX_LOG_LINES = 80;
const MAX_LOG_CHARS = 1_000;

export class CliAnythingRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = 'CliAnythingRequestError';
  }
}

function sanitizeLog(value: string): string {
  return value
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s?#]+\?\S+/gi, '[redacted-url]')
    .replace(new RegExp(os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '~')
    .replace(/[\r\t]+/g, ' ')
    .trim()
    .slice(0, MAX_LOG_CHARS);
}

function publicOperation(operation: StoredOperation): CliAnythingOperation {
  const { controller: _controller, child: _child, ...value } = operation;
  return { ...value, output: [...value.output] };
}

function updateOperation(operation: StoredOperation, patch: Partial<CliAnythingOperation>): void {
  Object.assign(operation, patch, { updatedAt: Date.now() });
  persistCliAnythingOperation(publicOperation(operation));
}

function appendOutput(operation: StoredOperation, chunk: string): void {
  for (const line of chunk.split(/\r?\n/)) {
    const clean = sanitizeLog(line);
    if (clean) operation.output.push(clean);
  }
  if (operation.output.length > MAX_LOG_LINES) operation.output.splice(0, operation.output.length - MAX_LOG_LINES);
  updateOperation(operation, {});
}

function venvPython(environmentRoot: string): string {
  return process.platform === 'win32'
    ? path.join(environmentRoot, 'Scripts', 'python.exe')
    : path.join(environmentRoot, 'bin', 'python');
}

function venvEntryPoint(environmentRoot: string, name: string): string {
  return process.platform === 'win32'
    ? path.join(environmentRoot, 'Scripts', `${name}.exe`)
    : path.join(environmentRoot, 'bin', name);
}

function pythonCandidates(): string[] {
  return [process.env.CORTEX_PYTHON_BIN, process.env.PYTHON_BIN, 'python3', 'python']
    .filter((value): value is string => Boolean(value));
}

function resolvePython(): { bin: string; version: string } {
  for (const bin of pythonCandidates()) {
    const result = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5_000, shell: false });
    const text = `${result.stdout || ''} ${result.stderr || ''}`.trim();
    const match = /Python\s+(\d+)\.(\d+)\.(\d+)/.exec(text);
    if (result.status === 0 && match && Number(match[1]) === 3 && Number(match[2]) >= 10) {
      return { bin, version: `${match[1]}.${match[2]}.${match[3]}` };
    }
  }
  throw new CliAnythingRequestError('Python 3.10 or newer is required to install qualified CLI-Anything harnesses.', 409, 'python_missing');
}

async function runCommand(
  operation: StoredOperation,
  command: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<void> {
  if (operation.controller.signal.aborted) throw Object.assign(new Error('Operation cancelled.'), { code: 'cancelled' });
  await new Promise<void>((resolve, reject) => {
    const runtimeHome = path.join(CLI_ANYTHING_ROOT, 'runtime-home');
    const tempRoot = path.join(CLI_ANYTHING_ROOT, 'tmp');
    fs.mkdirSync(runtimeHome, { recursive: true, mode: 0o700 });
    fs.mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
    const environment: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: runtimeHome,
      USERPROFILE: runtimeHome,
      TMPDIR: tempRoot,
      TEMP: tempRoot,
      TMP: tempRoot,
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      NODE_ENV: 'production',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      PIP_NO_INPUT: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'SSL_CERT_FILE', 'SSL_CERT_DIR']) {
      if (process.env[key]) environment[key] = process.env[key];
    }
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: process.platform !== 'win32',
    });
    operation.child = child;
    child.stdout?.on('data', (chunk) => appendOutput(operation, String(chunk)));
    child.stderr?.on('data', (chunk) => appendOutput(operation, String(chunk)));
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      operation.controller.signal.removeEventListener('abort', abort);
      operation.child = undefined;
      if (error) reject(error); else resolve();
    };
    const terminate = () => {
      if (child.exitCode !== null || child.killed) return;
      if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', shell: false });
      else if (child.pid) { try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } } }
    };
    const abort = () => { terminate(); finish(Object.assign(new Error('Operation cancelled.'), { code: 'cancelled' })); };
    operation.controller.signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => { terminate(); finish(Object.assign(new Error('CLI-Anything command timed out.'), { code: 'command_timeout' })); }, options.timeoutMs ?? 10 * 60_000);
    timer.unref?.();
    child.once('error', (error) => finish(error));
    child.once('exit', (code, signal) => code === 0
      ? finish()
      : finish(Object.assign(new Error(`CLI-Anything command exited with ${code ?? signal ?? 'unknown status'}.`), { code: 'command_failed' })));
  });
}

export function planCliAnythingLifecycle(
  toolId: string,
  action: CliAnythingLifecycleAction,
  owner = 'renderer',
): CliAnythingInstallPlan {
  const tool = trustedCliAnythingTool(toolId);
  if (!tool) throw new CliAnythingRequestError('This CLI-Anything catalog entry is not qualified for installation.', 409, 'catalog_entry_untrusted');
  const receipt = readCliAnythingReceipt(tool.id);
  if (action === 'install' && receipt) throw new CliAnythingRequestError(`${tool.displayName} is already installed.`, 409, 'already_installed');
  if (action !== 'install' && !receipt) throw new CliAnythingRequestError(`${tool.displayName} is not installed.`, 409, 'not_installed');
  const now = Date.now();
  const plan: StoredPlan = {
    planId: randomUUID(),
    toolId: tool.id,
    action,
    displayName: tool.displayName,
    targetVersion: tool.version,
    sourceRevision: tool.sourceRevision,
    requires: tool.requires,
    warnings: [
      'Installation executes packaging code from the exact reviewed upstream revision in an isolated environment.',
      tool.requires,
    ],
    createdAt: now,
    expiresAt: now + PLAN_TTL_MS,
    owner,
  };
  lifecycle.plans.set(plan.planId, plan);
  const { owner: _owner, ...publicPlan } = plan;
  return publicPlan;
}

export function startCliAnythingLifecycle(planId: string, owner = 'renderer'): CliAnythingOperation {
  const plan = lifecycle.plans.get(planId);
  if (!plan || plan.owner !== owner) throw new CliAnythingRequestError('CLI-Anything plan not found.', 404, 'plan_not_found');
  if (plan.expiresAt <= Date.now()) {
    lifecycle.plans.delete(planId);
    throw new CliAnythingRequestError('CLI-Anything plan expired.', 409, 'plan_expired');
  }
  const runningId = lifecycle.runningByTool.get(plan.toolId);
  if (runningId) {
    const running = lifecycle.operations.get(runningId);
    if (running) return publicOperation(running);
  }
  const now = Date.now();
  const operation: StoredOperation = {
    id: randomUUID(),
    planId,
    toolId: plan.toolId,
    action: plan.action,
    state: 'queued',
    phase: 'queued',
    progress: 0,
    message: `Queued ${plan.action} for ${plan.displayName}.`,
    output: [],
    createdAt: now,
    updatedAt: now,
    controller: new AbortController(),
  };
  lifecycle.plans.delete(planId);
  lifecycle.operations.set(operation.id, operation);
  lifecycle.runningByTool.set(plan.toolId, operation.id);
  persistCliAnythingOperation(publicOperation(operation));
  void executeOperation(operation);
  return publicOperation(operation);
}

async function executeOperation(operation: StoredOperation): Promise<void> {
  try {
    if (operation.action === 'uninstall') await uninstallTool(operation);
    else await installTool(operation);
    updateOperation(operation, { state: 'success', phase: 'complete', progress: 100, message: `${operation.action} completed.` });
  } catch (error: any) {
    if (operation.controller.signal.aborted || error?.code === 'cancelled') {
      updateOperation(operation, { state: 'cancelled', phase: 'cancelled', message: 'Operation cancelled.' });
    } else {
      updateOperation(operation, {
        state: 'error',
        phase: 'error',
        message: 'CLI-Anything operation failed.',
        error: sanitizeLog(error?.message || String(error)),
        code: typeof error?.code === 'string' ? error.code : 'operation_failed',
      });
    }
  } finally {
    lifecycle.runningByTool.delete(operation.toolId);
  }
}

async function installTool(operation: StoredOperation): Promise<void> {
  const tool = trustedCliAnythingTool(operation.toolId)!;
  const previousReceipt = readCliAnythingReceipt(tool.id);
  ensureCliAnythingRoots();
  const python = resolvePython();
  const receiptId = randomUUID();
  const releases = cliAnythingReleasesRoot(tool.id);
  fs.mkdirSync(releases, { recursive: true, mode: 0o700 });
  const release = resolveInsideCliAnything(releases, receiptId);
  const environment = path.join(release, 'environment');
  try {
    // The release is not visible until active.json switches at the end. Build in
    // its final path because Python console scripts embed the venv's absolute
    // interpreter path in their shebang; moving a verified venv breaks it.
    fs.mkdirSync(release, { recursive: false, mode: 0o700 });
    updateOperation(operation, { state: 'running', phase: 'environment', progress: 10, message: `Creating an isolated Python ${python.version} environment.` });
    await runCommand(operation, python.bin, ['-m', 'venv', environment], { timeoutMs: 120_000 });
    const envPython = venvPython(environment);
    const source = `git+${CLI_ANYTHING_UPSTREAM_REPOSITORY}@${tool.sourceRevision}#subdirectory=${tool.subdirectory}`;
    updateOperation(operation, { phase: 'install', progress: 35, message: `Installing ${tool.displayName} from the reviewed source revision.` });
    await runCommand(operation, envPython, ['-m', 'pip', 'install', '--no-input', source], { timeoutMs: 10 * 60_000 });
    const executable = venvEntryPoint(environment, tool.entryPoint);
    if (!fs.existsSync(executable)) throw Object.assign(new Error('Installed package did not provide the expected entry point.'), { code: 'entrypoint_missing' });
    updateOperation(operation, { phase: 'verify', progress: 70, message: 'Verifying package metadata and command help.' });
    await runCommand(operation, envPython, ['-c', `import importlib.metadata as m; assert m.version(${JSON.stringify(tool.packageName)}) == ${JSON.stringify(tool.version)}`], { timeoutMs: 30_000 });
    await runCommand(operation, executable, ['--help'], { timeoutMs: 30_000 });
    const sourceSkill = findInstalledSkillSource(environment, tool.moduleName);
    let skillRelativePath: string | undefined;
    if (sourceSkill) {
      const skillDir = path.join(release, 'skill');
      fs.mkdirSync(skillDir, { recursive: true, mode: 0o700 });
      const target = path.join(skillDir, 'SKILL.md');
      fs.copyFileSync(sourceSkill, target);
      skillRelativePath = path.join('skill', 'SKILL.md');
    }
    updateOperation(operation, { phase: 'activate', progress: 88, message: 'Writing the verified receipt and activating the tool.' });
    const receipt: CliAnythingReceipt = {
      schemaVersion: 1,
      receiptId,
      toolId: tool.id,
      installedAt: new Date().toISOString(),
      version: tool.version,
      sourceRevision: tool.sourceRevision,
      manifestSha256: CLI_ANYTHING_TRUST_MANIFEST_SHA256,
      strategy: 'python-venv',
      pythonVersion: python.version,
      packageName: tool.packageName,
      packageVersion: tool.version,
      entryPoint: tool.entryPoint,
      entryPointRelativePath: path.relative(release, executable),
      ...(skillRelativePath ? { skillRelativePath } : {}),
      license: tool.license,
      verification: ['package-version', 'entrypoint-exists', 'entrypoint-help'],
    };
    writeCliAnythingReceipt(release, receipt);
    activateCliAnythingReceipt(receipt);
    const releaseExecutable = resolveInsideCliAnything(release, receipt.entryPointRelativePath);
    try {
      writeCliAnythingShim(tool.entryPoint, releaseExecutable);
    } catch (error) {
      if (previousReceipt) activateCliAnythingReceipt(previousReceipt);
      else {
        try { fs.unlinkSync(cliAnythingActiveFile(tool.id)); } catch { /* best effort rollback */ }
      }
      throw error;
    }
    invalidateCortexSkillsCache();
  } catch (error) {
    try { if (fs.existsSync(release)) fs.rmSync(release, { recursive: true, force: true }); } catch { /* preserve original error */ }
    throw error;
  }
}

async function uninstallTool(operation: StoredOperation): Promise<void> {
  const tool = trustedCliAnythingTool(operation.toolId)!;
  updateOperation(operation, { state: 'running', phase: 'deactivate', progress: 30, message: `Deactivating ${tool.displayName}.` });
  removeCliAnythingShim(tool.entryPoint);
  try { fs.unlinkSync(cliAnythingActiveFile(tool.id)); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
  invalidateCortexSkillsCache();
  updateOperation(operation, { phase: 'remove', progress: 65, message: 'Removing Cortex-managed tool environments.' });
  const root = cliAnythingToolRoot(tool.id);
  if (fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
}

export function getCliAnythingOperation(id: string): CliAnythingOperation | null {
  const live = lifecycle.operations.get(id);
  if (live) return publicOperation(live);
  const persisted = readPersistedCliAnythingOperation(id);
  if (!persisted) return null;
  if (persisted.state === 'queued' || persisted.state === 'running') {
    return { ...persisted, state: 'error', phase: 'error', message: 'Cortex restarted before this operation finished.', code: 'operation_interrupted' };
  }
  return persisted;
}

export function cancelCliAnythingOperation(id: string): CliAnythingOperation | null {
  const operation = lifecycle.operations.get(id);
  if (!operation) return getCliAnythingOperation(id);
  if (!['queued', 'running'].includes(operation.state)) return publicOperation(operation);
  operation.controller.abort();
  updateOperation(operation, { state: 'cancelled', phase: 'cancelled', message: 'Cancellation requested.' });
  return publicOperation(operation);
}

export function listInstalledCliAnythingTools(): CliAnythingInstalledTool[] {
  return TRUSTED_CLI_ANYTHING_TOOLS.flatMap((tool) => {
    const receipt = readCliAnythingReceipt(tool.id);
    if (!receipt) return [];
    let ready = false;
    let error: string | undefined;
    try {
      const executable = resolveInsideCliAnything(cliAnythingReleasesRoot(tool.id), receipt.receiptId, receipt.entryPointRelativePath);
      ready = fs.existsSync(executable) && fs.existsSync(path.join(CLI_ANYTHING_SHIMS_ROOT, process.platform === 'win32' ? `${receipt.entryPoint}.cmd` : receipt.entryPoint));
      if (!ready) error = 'The active executable or Cortex shim is missing. Repair this tool.';
    } catch { error = 'The active receipt is invalid. Repair this tool.'; }
    return [{
      id: tool.id,
      displayName: tool.displayName,
      version: receipt.version,
      entryPoint: receipt.entryPoint,
      ...(receipt.skillRelativePath ? { skillName: `cli-anything-${tool.id}` } : {}),
      installedAt: receipt.installedAt,
      ready,
      ...(error ? { error } : {}),
    }];
  });
}

export function cliAnythingLifecycleDiagnostics(): Record<string, unknown> {
  return {
    rootSha256: createHash('sha256').update(CLI_ANYTHING_ROOT).digest('hex'),
    running: [...lifecycle.runningByTool.keys()],
    installed: listInstalledCliAnythingTools().map((tool) => tool.id),
  };
}

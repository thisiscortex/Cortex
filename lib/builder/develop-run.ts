// Process owner for launching a Builder target's development app. The MCP
// never accepts a cwd, command, port, or args — the active target (set only
// via POST /api/builder/targets, validated against the compiled-in registry)
// decides all of that.

import fs from 'fs';
import net from 'net';
import path from 'path';
import { execFileSync, spawn, type ChildProcess } from 'child_process';
import {
  installTargetDependencies,
  resolveTargetBun,
  targetCommandEnv,
} from '../cortex-develop-source';
import type { BuilderTarget } from './target-types';
import { BUILDER_DIR } from '../paths';
import { redact } from './core';
import { writePrivateJson } from './fsutil';
import { builderState } from './store';
import { activeBuilderTarget, requireDevelopWorkspace } from './workspace';

export type ElectronDevelopRunState = 'starting' | 'running' | 'stopping' | 'stopped' | 'error';

/** Finer-grained than `state`, so a progress surface can draw each step:
 *  stopping (the old app, on a restart) → installing (only when dependencies
 *  are missing) → port → launching (compiling until the ready line) → ready. */
export type ElectronDevelopRunStage = 'stopping' | 'installing' | 'port' | 'launching' | 'ready' | 'stopped' | 'error';

export interface ElectronDevelopRunSnapshot {
  state: ElectronDevelopRunState;
  stage: ElectronDevelopRunStage;
  /** 'restart' when this run replaced a running one (restart_electron_dev). */
  trigger: 'start' | 'restart';
  /** Why the run is stopping: part of a restart, or a plain stop. */
  stopReason: 'restart' | 'stop' | null;
  /** Whether this run had to install dependencies first. */
  installedDependencies: boolean;
  phase: string;
  workspace: string;
  command: string;
  port: number | null;
  url: string | null;
  startedAt: number;
  /** When the server's ready line appeared (readyPattern). */
  serverReadyAt: number | null;
  /** When the app was ready (appReadyPattern, or readyPattern without one);
   *  readyAt - startedAt is the restart time. */
  readyAt: number | null;
  /** The output from the failing line on (failPattern), kept apart from the
   *  rolling tail so request noise cannot push it out. */
  failure: string | null;
  completedAt: number | null;
  error: string | null;
  tail: string;
}

/** The tail-free view for Cortex's own UI. Child output can hold anything, so
 *  only an error gets a short excerpt (already redacted) to show what broke. */
export interface ElectronDevelopRunProgress extends Omit<ElectronDevelopRunSnapshot, 'tail' | 'workspace' | 'failure'> {
  errorExcerpt: string | null;
}

interface ElectronDevelopRunRuntime {
  /** Set while any process of the run may still be alive: on a stop it is
   *  cleared only once the whole tree is gone, not when the direct child exits. */
  child: ChildProcess | null;
  snapshot: ElectronDevelopRunSnapshot | null;
  /** Resolves when an in-progress stop has finished (tree gone or killed). */
  stopping: Promise<void> | null;
}

// ── Process tree ─────────────────────────────────────────────────────────
// A development command may put its own children in new process groups: Cortex's
// electron-dev.js starts Next and Electron detached and shuts them down
// gracefully on SIGTERM. Signalling the spawned group therefore reaches only the
// launcher, and its direct child (bun) exits long before Next and Electron do.
// Restarting at that point collides with the old app (port in use, Electron's
// single-instance lock) and a launcher that dies mid-shutdown orphans them. So
// a stop tracks every descendant and only finishes once all of them are gone.

// The graceful window; verifiers shorten it.
const STOP_GRACE_MS = Number(process.env.CORTEX_BUILDER_DEV_STOP_GRACE_MS) || 12_000;
const STOP_KILL_WAIT_MS = 5_000;

interface ProcessRow { ppid: number; pgid: number; command: string; startedAt?: number }

function processTable(): Map<number, ProcessRow> {
  const rows = new Map<number, ProcessRow>();
  if (process.platform === 'win32') {
    // Creation identity, rather than command text, prevents a recycled PID
    // from becoming owned. Do not collect child argv (it can contain secrets).
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,@{n='CreationDate';e={$_.CreationDate.ToUniversalTime().ToString('o')}} | ConvertTo-Json -Compress"],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 });
    const records = JSON.parse(output);
    for (const row of Array.isArray(records) ? records : [records]) {
      const startedAt = Date.parse(row.CreationDate);
      if (!Number.isFinite(startedAt)) continue;
      rows.set(row.ProcessId, { ppid: row.ParentProcessId, pgid: 0, command: String(row.CreationDate), startedAt });
    }
    return rows;
  }
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    for (const line of out.split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (match) rows.set(Number(match[1]), { ppid: Number(match[2]), pgid: Number(match[3]), command: match[4] });
    }
  } catch { /* ps unavailable: the tree is just the direct child */ }
  return rows;
}

/** Adds every live descendant of the tracked pids. A pid stays tracked only
 *  while it still runs the same command, so a reused pid is never touched. */
function refreshTree(tree: Map<number, string>, table: Map<number, ProcessRow>): void {
  for (const [pid, command] of tree) {
    if (table.get(pid)?.command !== command) tree.delete(pid);
  }
  let added = true;
  while (added) {
    added = false;
    for (const [pid, row] of table) {
      const parent = table.get(row.ppid);
      // Windows retains creator PIDs after exit; a reused creator PID must not
      // adopt an older, unrelated process as a child of this new run.
      const validParent = process.platform !== 'win32'
        || (parent?.startedAt !== undefined && row.startedAt !== undefined && parent.startedAt <= row.startedAt);
      if (!tree.has(pid) && tree.has(row.ppid) && validParent) {
        tree.set(pid, row.command);
        added = true;
      }
    }
  }
}

function signalTree(tree: Map<number, string>, table: Map<number, ProcessRow>, signal: NodeJS.Signals): void {
  if (process.platform === 'win32') {
    // The snapshot already names the complete owned tree. Signal only those
    // exact identities; taskkill /T could follow a recycled creator PID into
    // an unrelated older process on Windows.
    for (const [pid, identity] of tree) {
      const row = table.get(pid);
      if (!row || row.command !== identity) continue;
      try { execFileSync('taskkill.exe', ['/PID', String(pid), '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10_000 }); }
      catch { /* readback below decides whether the exact tree actually ended */ }
    }
    return;
  }
  const ownGroup = table.get(process.pid)?.pgid;
  const groups = new Set<number>();
  for (const pid of tree.keys()) {
    const pgid = table.get(pid)?.pgid;
    if (pgid && pgid !== ownGroup && pgid !== 1 && tree.has(pgid)) groups.add(pgid);
    try { process.kill(pid, signal); } catch { /* already gone */ }
  }
  for (const pgid of groups) {
    try { process.kill(-pgid, signal); } catch { /* already gone */ }
  }
}

async function waitForTree(tree: Map<number, string>, child: ChildProcess | null, timeoutMs: number): Promise<Map<number, ProcessRow>> {
  const childAlive = () => Boolean(child && child.exitCode === null && child.signalCode === null);
  const deadline = Date.now() + timeoutMs;
  let table = processTable();
  refreshTree(tree, table);
  while ((tree.size > 0 || childAlive()) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    table = processTable();
    refreshTree(tree, table);
  }
  return table;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexBuilderDevelopRuns: Map<string, ElectronDevelopRunRuntime> | undefined;
  // eslint-disable-next-line no-var
  var __cortexBuilderDevelopQuitting: boolean | undefined;
}

function runtimeFor(targetId: string): ElectronDevelopRunRuntime {
  if (!globalThis.__cortexBuilderDevelopRuns) {
    globalThis.__cortexBuilderDevelopRuns = new Map();
  }
  const runs = globalThis.__cortexBuilderDevelopRuns;
  let entry = runs.get(targetId);
  if (!entry) {
    entry = { child: null, snapshot: null, stopping: null };
    runs.set(targetId, entry);
  }
  return entry;
}

function publicSnapshot(targetId: string): ElectronDevelopRunSnapshot | null {
  const value = runtimeFor(targetId).snapshot;
  return value ? { ...value } : null;
}

const FAILURE_LOG_CHARS = 1_500;

function appendOutput(target: BuilderTarget, chunk: string): void {
  const value = runtimeFor(target.id).snapshot;
  if (!value || !target.dev) return;
  const previousLength = value.tail.length;
  value.tail = redact(`${value.tail}${chunk}`).slice(-12_000);
  // Keep the lines after a failure: later request noise would push them out of the tail.
  if (value.failure !== null && value.failure.length < FAILURE_LOG_CHARS) {
    value.failure = redact(`${value.failure}${chunk}`).slice(0, FAILURE_LOG_CHARS);
  }
  if (value.state !== 'starting' && value.state !== 'running') return;
  // Only look at what arrived (plus a little overlap for a line split across chunks).
  const recent = value.tail.slice(Math.max(0, Math.min(previousLength, value.tail.length - chunk.length) - 200));
  if (target.dev.failPattern) {
    const failed = new RegExp(target.dev.failPattern).exec(recent);
    if (failed) {
      const at = recent.lastIndexOf('\n', failed.index) + 1;
      value.failure = recent.slice(at, at + FAILURE_LOG_CHARS);
      value.phase = value.state === 'starting'
        ? `${target.displayName} development app failed while starting`
        : `${target.displayName} development app stopped working`;
      value.state = 'error';
      value.stage = 'error';
      value.error = failed[0];
      value.completedAt = Date.now();
      console.log(JSON.stringify({ event: 'builder.develop_run.failed', target: target.id, error: failed[0] }));
      return;
    }
  }
  if (value.state !== 'starting') return;
  if (value.serverReadyAt === null && new RegExp(target.dev.readyPattern).test(value.tail)) {
    value.serverReadyAt = Date.now();
    if (target.dev.appReadyPattern) {
      value.phase = `Opening the ${target.displayName} window`;
      return;
    }
  }
  const appReady = value.serverReadyAt !== null
    && (!target.dev.appReadyPattern || new RegExp(target.dev.appReadyPattern).test(value.tail));
  if (appReady) {
    value.state = 'running';
    value.stage = 'ready';
    value.readyAt = Date.now();
    recordTree(target.id, runtimeFor(target.id).child?.pid);
    value.phase = value.url
      ? `${target.displayName} development app is running at ${value.url}`
      : `${target.displayName} development app is running`;
  }
}

function portAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

// ── Runs left by an earlier Cortex ───────────────────────────────────────
// The development app outlives Cortex when Cortex quits or crashes, and the
// in-memory runtime above is gone with it. Each ready run therefore records its
// process tree, and the next start stops a recorded tree that is still alive
// (same pid AND same command, so a reused pid is never touched) — otherwise the
// new app would meet the old one's port and Electron single-instance lock.

function treeFile(targetId: string): string {
  return path.join(BUILDER_DIR, `develop-run-${targetId}.json`);
}

function recordTree(targetId: string, rootPid: number | undefined): void {
  if (!rootPid) return;
  try {
    const table = processTable();
    const tree = new Map<number, string>();
    const root = table.get(rootPid);
    if (!root) return;
    tree.set(rootPid, root.command);
    refreshTree(tree, table);
    writePrivateJson(treeFile(targetId), { ownerPid: process.pid, pids: [...tree] });
  } catch { /* best effort: without a record only this Cortex can stop the run */ }
}

function forgetTree(targetId: string): void {
  try { fs.rmSync(treeFile(targetId), { force: true }); } catch { /* already gone */ }
}

function earlierRunTree(targetId: string): Map<number, string> | null {
  let saved: unknown;
  try { saved = JSON.parse(fs.readFileSync(treeFile(targetId), 'utf8')); } catch { return null; }
  const pids = (saved as { pids?: unknown })?.pids;
  if (!Array.isArray(pids)) return null;
  const table = processTable();
  const tree = new Map<number, string>();
  for (const entry of pids) {
    if (!Array.isArray(entry)) continue;
    const [pid, command] = entry as [unknown, unknown];
    if (typeof pid === 'number' && typeof command === 'string' && command && table.get(pid)?.command === command) {
      tree.set(pid, command);
    }
  }
  if (!tree.size) {
    forgetTree(targetId);
    return null;
  }
  refreshTree(tree, table);
  return tree;
}

async function stopEarlierRun(targetId: string, tree: Map<number, string>): Promise<void> {
  const found = tree.size;
  signalTree(tree, processTable(), 'SIGTERM');
  let table = await waitForTree(tree, null, STOP_GRACE_MS);
  if (tree.size) {
    signalTree(tree, table, 'SIGKILL');
    table = await waitForTree(tree, null, STOP_KILL_WAIT_MS);
  }
  console.log(JSON.stringify({ event: 'builder.develop_run.earlier_run_stopped', target: targetId, found, leftover: tree.size }));
  if (tree.size) throw new Error('A development app left running by an earlier Cortex session did not stop; quit it and try again');
  forgetTree(targetId);
}

const PREFERRED_PORT_WAIT_MS = 3_000;

async function selectDevelopPort(target: BuilderTarget, preferred: number | null = null): Promise<number> {
  if (!target.dev) throw new Error(`${target.displayName} has no development-run command`);
  const [start, end] = target.dev.portRange;
  // A restart keeps the app's URL: the old server's socket can take a moment
  // to be released after its process is gone, so wait briefly for it first.
  if (preferred !== null && preferred >= start && preferred <= end) {
    const deadline = Date.now() + PREFERRED_PORT_WAIT_MS;
    do {
      if (await portAvailable(preferred)) return preferred;
      await new Promise((resolve) => setTimeout(resolve, 200));
    } while (Date.now() < deadline);
  }
  for (let port = start; port <= end; port += 1) {
    if (await portAvailable(port)) return port;
  }
  throw new Error(`No free localhost port is available for the ${target.displayName} development app (tried ${start}-${end})`);
}

function validateDevelopScript(target: BuilderTarget, workspace: string): void {
  if (!target.dev?.packageScript) return;
  const packageFile = path.join(workspace, 'package.json');
  const parsed = JSON.parse(fs.readFileSync(packageFile, 'utf8')) as { scripts?: Record<string, unknown> };
  if (typeof parsed.scripts?.[target.dev.packageScript] !== 'string' || !parsed.scripts[target.dev.packageScript]) {
    throw new Error(`The ${target.displayName} source does not define the ${target.dev.packageScript} script`);
  }
}

function dependenciesReady(workspace: string): boolean {
  const binDir = path.join(workspace, 'node_modules', '.bin');
  return fs.existsSync(binDir) && fs.existsSync(path.join(workspace, 'node_modules'));
}

function resolveDevelopBin(bin: 'bun' | 'node' | 'bash'): string | null {
  if (bin === 'bun') return resolveTargetBun();
  if (bin === 'node') return process.execPath;
  return '/bin/bash';
}

/**
 * Whether `pid` belongs to this target's development app: the live tree Builder
 * started, or the tree recorded when the run became ready. The recorded tree
 * matters because Electron runs in its own process group and is re-parented to
 * launchd once its launcher exits, so parentage alone cannot place it. A pid
 * counts only while it still runs the recorded command (no reused pids).
 * Read-only: it never signals a process or forgets a record.
 */
export function developRunOwnsPid(pid: number, target: BuilderTarget = activeBuilderTarget()): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 1 || process.platform === 'win32') return false;
  const table = processTable();
  const tree = new Map<number, string>();
  const childPid = runtimeFor(target.id).child?.pid;
  const child = childPid ? table.get(childPid) : undefined;
  if (childPid && child) tree.set(childPid, child.command);
  try {
    const saved = JSON.parse(fs.readFileSync(treeFile(target.id), 'utf8')) as { pids?: unknown };
    for (const entry of Array.isArray(saved?.pids) ? saved.pids : []) {
      if (!Array.isArray(entry)) continue;
      const [savedPid, command] = entry as [unknown, unknown];
      if (typeof savedPid === 'number' && typeof command === 'string' && command && table.get(savedPid)?.command === command) {
        tree.set(savedPid, command);
      }
    }
  } catch { /* no recorded run */ }
  if (!tree.size) return false;
  refreshTree(tree, table);
  return tree.has(pid);
}

export function electronDevelopRunStatus(target: BuilderTarget = activeBuilderTarget()): ElectronDevelopRunSnapshot | null {
  return publicSnapshot(target.id);
}

export function electronDevelopRunProgress(target: BuilderTarget = activeBuilderTarget()): ElectronDevelopRunProgress | null {
  const value = runtimeFor(target.id).snapshot;
  if (!value) return null;
  const { tail, workspace: _workspace, failure, ...rest } = value;
  const errorExcerpt = value.state === 'error'
    ? (failure ? failure.split('\n').map((line) => line.trimEnd()).filter(Boolean).slice(0, 8).join('\n').slice(0, 1_200) : null)
      || tail.split('\n').map((line) => line.trimEnd()).filter(Boolean).slice(-8).join('\n').slice(-1_200) || null
    : null;
  return { ...rest, errorExcerpt };
}

function failSnapshot(snapshot: ElectronDevelopRunSnapshot, phase: string, error: unknown, fallback: string): void {
  snapshot.state = 'error';
  snapshot.stage = 'error';
  snapshot.phase = phase;
  snapshot.completedAt = Date.now();
  snapshot.error = redact(error instanceof Error ? error.message : fallback);
}

export async function startElectronDevelopRun(
  trigger: 'start' | 'restart' = 'start',
  requestedAt = Date.now(),
  preferredPort: number | null = null,
  target: BuilderTarget = activeBuilderTarget(),
): Promise<ElectronDevelopRunSnapshot> {
  refuseWhileQuitting();
  if (!target.dev) {
    throw new Error(`${target.displayName} has no development-run command`);
  }
  const current = runtimeFor(target.id);
  if (builderState().sourceCleanConfirmation?.status === 'confirming') {
    throw new Error('Wait for the source clean to finish before starting the development app');
  }
  if (current.child && current.snapshot && ['starting', 'running', 'stopping'].includes(current.snapshot.state)) {
    return publicSnapshot(target.id)!;
  }
  const workspace = requireDevelopWorkspace(target);
  validateDevelopScript(target, workspace);
  const bin = resolveDevelopBin(target.dev.command.bin);
  if (!bin) throw new Error(`${target.dev.command.bin} is required to run the ${target.displayName} development app`);

  const needsInstall = !dependenciesReady(workspace);
  const earlier = current.child ? null : earlierRunTree(target.id);
  current.snapshot = {
    state: 'starting',
    stage: needsInstall ? 'installing' : 'port',
    trigger: earlier ? 'restart' : trigger,
    stopReason: earlier ? 'restart' : null,
    installedDependencies: needsInstall,
    phase: needsInstall ? 'Installing source dependencies' : 'Selecting a free development port',
    workspace,
    command: `${target.dev.command.bin} ${target.dev.command.args.join(' ')}`,
    port: null,
    url: null,
    startedAt: requestedAt,
    serverReadyAt: null,
    readyAt: null,
    failure: null,
    completedAt: null,
    error: null,
    tail: '',
  };
  if (earlier) {
    current.snapshot.state = 'stopping';
    current.snapshot.stage = 'stopping';
    current.snapshot.phase = `Stopping a ${target.displayName} development app left running by an earlier Cortex session`;
    try {
      await stopEarlierRun(target.id, earlier);
    } catch (error) {
      failSnapshot(current.snapshot, 'An earlier development app did not stop', error, 'Could not stop an earlier development app');
      throw error;
    }
    current.snapshot.state = 'starting';
    current.snapshot.stopReason = null;
    current.snapshot.stage = needsInstall ? 'installing' : 'port';
    current.snapshot.phase = needsInstall ? 'Installing source dependencies' : 'Selecting a free development port';
  }
  if (needsInstall) {
    try {
      await installTargetDependencies(target, (line) => appendOutput(target, `${line}\n`));
      current.snapshot.stage = 'port';
      current.snapshot.phase = 'Selecting a free development port';
    } catch (error) {
      failSnapshot(current.snapshot, 'Dependency installation failed', error, 'Could not install source dependencies');
      throw error;
    }
  }

  let port: number;
  try {
    port = await selectDevelopPort(target, preferredPort);
  } catch (error) {
    failSnapshot(current.snapshot, 'No free development port is available', error, 'Could not select a development port');
    throw error;
  }
  current.snapshot.port = port;
  current.snapshot.url = `http://127.0.0.1:${port}`;
  current.snapshot.stage = 'launching';
  current.snapshot.phase = `Starting ${target.displayName} development app on port ${port}`;

  // Installing or picking a port can outlast the click that quit Cortex.
  refuseWhileQuitting();
  const child = spawn(bin, target.dev.command.args, {
    cwd: workspace,
    env: { ...targetCommandEnv(target), ...(target.dev.env || {}), [target.dev.portEnvVar]: String(port) },
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  current.child = child;
  // Only this run's output: a replaced run's processes may still be printing
  // while they quit, and that must not land in the new run's log.
  const ownOutput = (chunk: Buffer) => {
    if (current.child === child) appendOutput(target, chunk.toString());
  };
  child.stdout?.on('data', ownOutput);
  child.stderr?.on('data', ownOutput);
  child.once('error', (error) => {
    if (!current.snapshot) return;
    failSnapshot(current.snapshot, `${target.displayName} development app failed to start`, error, 'Could not start');
    current.child = null;
  });
  child.once('exit', (code, signal) => {
    // A restart may already have replaced this run; its exit must not touch the new one.
    if (!current.snapshot || current.child !== child) return;
    // A stop finishes only when the whole tree is gone (finishStop).
    if (current.snapshot.state === 'stopping' && current.stopping) return;
    // Already failed from its output (failPattern): keep that error.
    if (current.snapshot.state === 'error') {
      current.child = null;
      return;
    }
    const stopped = current.snapshot.state === 'stopping' || code === 0;
    current.snapshot.state = stopped ? 'stopped' : 'error';
    current.snapshot.stage = stopped ? 'stopped' : 'error';
    current.snapshot.phase = stopped ? `${target.displayName} development app stopped` : `${target.displayName} development app exited`;
    current.snapshot.completedAt = Date.now();
    current.snapshot.error = stopped ? null : `${current.snapshot.command} exited with ${code ?? signal}`;
    current.child = null;
  });
  return publicSnapshot(target.id)!;
}

export function stopElectronDevelopRun(target: BuilderTarget = activeBuilderTarget()): { stopped: boolean; run: ElectronDevelopRunSnapshot | null } {
  const current = runtimeFor(target.id);
  const child = current.child;
  // A failed run can still be alive (Electron's error dialog), so it is stoppable too.
  if (!child?.pid || !current.snapshot || !['starting', 'running', 'error'].includes(current.snapshot.state)) {
    return { stopped: false, run: publicSnapshot(target.id) };
  }
  current.snapshot.state = 'stopping';
  current.snapshot.stage = 'stopping';
  current.snapshot.stopReason ??= 'stop';
  current.snapshot.phase = `Stopping ${target.displayName} development app`;
  // Record the tree before signalling: once the launcher exits its children
  // are reparented and can no longer be found from the spawned pid.
  const tree = process.platform === 'win32' ? earlierRunTree(target.id) ?? new Map<number, string>() : new Map<number, string>();
  const table = processTable();
  tree.set(child.pid, table.get(child.pid)?.command ?? '');
  refreshTree(tree, table);
  if (!table.has(child.pid)) tree.delete(child.pid);
  if (process.platform === 'win32') signalTree(tree, table, 'SIGTERM');
  else try { process.kill(-child.pid, 'SIGTERM'); } catch {
    try { child.kill('SIGTERM'); } catch { /* process already exited */ }
  }
  current.stopping = finishStop(target, child, tree);
  return { stopped: true, run: publicSnapshot(target.id) };
}

/** Clears a failed run whose processes are already gone, so its row returns to
 *  not running. A run that is still alive is left to stopElectronDevelopRun. */
export function dismissFailedDevelopRun(target: BuilderTarget): void {
  const current = runtimeFor(target.id);
  if (current.child || current.snapshot?.state !== 'error') return;
  current.snapshot.state = 'stopped';
  current.snapshot.stage = 'stopped';
  current.snapshot.phase = `${target.displayName} development app stopped`;
  current.snapshot.error = null;
  current.snapshot.failure = null;
}

async function finishStop(target: BuilderTarget, child: ChildProcess, tree: Map<number, string>): Promise<void> {
  const current = runtimeFor(target.id);
  let table = await waitForTree(tree, child, STOP_GRACE_MS);
  if (tree.size > 0 || (child.exitCode === null && child.signalCode === null)) {
    // The graceful shutdown overran: kill what is left, group by group.
    if (process.platform !== 'win32') {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
    }
    signalTree(tree, table, 'SIGKILL');
    table = await waitForTree(tree, child, STOP_KILL_WAIT_MS);
  }
  console.log(JSON.stringify({ event: 'builder.develop_run.stopped', target: target.id, leftover: tree.size }));
  if (!tree.size) forgetTree(target.id);
  if (current.child === child && current.snapshot) {
    const failedWindowsStop = process.platform === 'win32' && tree.size > 0;
    current.snapshot.state = failedWindowsStop ? 'error' : 'stopped';
    current.snapshot.stage = failedWindowsStop ? 'error' : 'stopped';
    current.snapshot.phase = tree.size
      ? `${target.displayName} development app stopped; ${tree.size} process(es) did not exit`
      : `${target.displayName} development app stopped`;
    current.snapshot.completedAt = Date.now();
    current.snapshot.error = failedWindowsStop ? 'The Builder-owned Windows process tree did not stop' : null;
    if (!failedWindowsStop) current.child = null;
  }
  current.stopping = null;
}

async function waitForChildExit(targetId: string, timeoutMs: number): Promise<boolean> {
  const runtime = runtimeFor(targetId);
  const deadline = Date.now() + timeoutMs;
  if (runtime.stopping) {
    await Promise.race([runtime.stopping, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
  }
  while (runtime.child && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !runtime.child;
}

export async function stopElectronDevelopRunAndWait(timeoutMs = 10_000): Promise<ElectronDevelopRunSnapshot | null> {
  const target = activeBuilderTarget();
  const current = runtimeFor(target.id);
  if (!current.child) return publicSnapshot(target.id);
  stopElectronDevelopRun(target);
  if (!await waitForChildExit(target.id, Math.max(timeoutMs, STOP_GRACE_MS + STOP_KILL_WAIT_MS + 2_000))) {
    throw new Error('Could not stop the Builder-owned development app before cleaning source');
  }
  return publicSnapshot(target.id);
}

/**
 * The agent's dev loop: after a change the running app cannot hot-reload
 * (main process, preload, dependencies, config), stop the Builder-owned run —
 * its whole process tree — and start a fresh one on the first free port. With
 * nothing running it is a plain start. It refuses only while a start is still
 * installing dependencies, since there is no process to replace yet.
 */
export async function restartElectronDevelopRun(target: BuilderTarget = activeBuilderTarget()): Promise<ElectronDevelopRunSnapshot> {
  const current = runtimeFor(target.id);
  if (current.snapshot?.state === 'starting' && !current.child) {
    throw new Error(`The ${target.displayName} development app is still installing dependencies; wait for it to start, then restart`);
  }
  const replacing = Boolean(current.child);
  const requestedAt = Date.now();
  const previousPort = current.snapshot?.port ?? null;
  if (replacing) {
    // The card shows the stop as the first step of this restart, and the
    // restart time counts from here.
    if (current.snapshot) {
      current.snapshot.trigger = 'restart';
      current.snapshot.stopReason = 'restart';
      current.snapshot.startedAt = requestedAt;
    }
    stopElectronDevelopRun(target);
    // Waits for the whole tree (graceful, then SIGKILL), so the new run never
    // races the old one for its port or Electron's single-instance lock.
    if (!await waitForChildExit(target.id, STOP_GRACE_MS + STOP_KILL_WAIT_MS + 5_000)) {
      throw new Error(`Could not stop the running ${target.displayName} development app; nothing was restarted`);
    }
  }
  return startElectronDevelopRun(replacing ? 'restart' : 'start', requestedAt, previousPort, target);
}

// ── Quitting Cortex ──────────────────────────────────────────────────────
// Electron waits at most 7 s for /api/host/quit, so the graceful window here is
// far shorter than a click's Stop.

const QUIT_GRACE_MS = Math.min(STOP_GRACE_MS, 3_500);
const QUIT_KILL_WAIT_MS = 1_500;

function refuseWhileQuitting(): void {
  if (globalThis.__cortexBuilderDevelopQuitting) throw new Error('Cortex is quitting; the development app was not started');
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Whether a recorded run belongs to a Cortex server that is gone. A record
 *  whose owner still runs is that Cortex's to stop, never ours. */
function isOrphanedRecord(targetId: string): boolean {
  try {
    const { ownerPid } = JSON.parse(fs.readFileSync(treeFile(targetId), 'utf8')) as { ownerPid?: unknown };
    return typeof ownerPid === 'number' && ownerPid !== process.pid && !processAlive(ownerPid);
  } catch {
    return false;
  }
}

async function stopForQuit(targetId: string, child: ChildProcess | null): Promise<boolean> {
  // Recorded pids too: a re-parented Electron is no longer under the child.
  const tree = (child || isOrphanedRecord(targetId) ? earlierRunTree(targetId) : null) ?? new Map<number, string>();
  let table = processTable();
  if (child?.pid) {
    const row = table.get(child.pid);
    if (row) tree.set(child.pid, row.command);
    refreshTree(tree, table);
  }
  if (!tree.size) return false;
  signalTree(tree, table, 'SIGTERM');
  table = await waitForTree(tree, child, QUIT_GRACE_MS);
  if (tree.size) {
    signalTree(tree, table, 'SIGKILL');
    await waitForTree(tree, child, QUIT_KILL_WAIT_MS);
  }
  if (!tree.size) forgetTree(targetId);
  console.log(JSON.stringify({ event: 'builder.develop_run.stopped_on_quit', target: targetId, leftover: tree.size }));
  if (process.platform === 'win32' && tree.size) throw new Error('The Builder-owned Windows process tree did not stop on quit');
  return true;
}

/**
 * Quit path (/api/host/quit): stops every development app this Cortex started,
 * and any left behind by an earlier Cortex that is gone. Returns how many.
 */
export async function stopAllDevelopRunsForQuit(): Promise<number> {
  globalThis.__cortexBuilderDevelopQuitting = true;
  const targets = new Map<string, ChildProcess | null>();
  try {
    for (const name of fs.readdirSync(BUILDER_DIR)) {
      const match = /^develop-run-([a-z0-9-]+)\.json$/i.exec(name);
      if (match) targets.set(match[1], null);
    }
  } catch { /* no Builder state yet */ }
  for (const [targetId, entry] of globalThis.__cortexBuilderDevelopRuns ?? []) {
    if (entry.child) targets.set(targetId, entry.child);
  }
  const results = await Promise.allSettled([...targets].map(([targetId, child]) => stopForQuit(targetId, child)));
  return results.filter((result) => result.status === 'fulfilled' && result.value).length;
}

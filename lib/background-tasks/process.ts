import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { BackgroundTaskOutput } from './types';

const LSOF_TIMEOUT_MS = 3_000;
const OUTPUT_TAIL_BYTES = 16 * 1024;
// Claude Code writes `<tmp>/claude-<uid>/<cwd-slug>/<session>/tasks/<id>.output`.
const TASK_OUTPUT_RE = /[\\/]claude-[^\\/]+[\\/].+[\\/]tasks[\\/]([A-Za-z0-9_-]{1,64})\.output$/;

/** Process inspection relies on `lsof` and POSIX process groups. */
export const BACKGROUND_TASK_STOP_SUPPORTED = process.platform === 'darwin' || process.platform === 'linux';

function tempRoots(): string[] {
  const roots = new Set<string>();
  for (const dir of [os.tmpdir(), '/tmp', '/private/tmp', process.env.TMPDIR || '']) {
    if (!dir) continue;
    try { roots.add(fs.realpathSync(dir)); } catch { /* absent on this platform */ }
  }
  return [...roots];
}

/**
 * Only a Claude Code task output file for exactly this task id, inside a
 * system temp root, is ever read or used to locate processes. The path comes
 * from the provider transcript, which is still untrusted input.
 */
export function safeTaskOutputFile(candidate: string | undefined, taskId: string): string | null {
  if (!candidate || !path.isAbsolute(candidate)) return null;
  const match = candidate.match(TASK_OUTPUT_RE);
  if (!match || match[1] !== taskId) return null;
  let resolved: string;
  try { resolved = fs.realpathSync(candidate); } catch { return null; }
  if (!TASK_OUTPUT_RE.test(resolved)) return null;
  return tempRoots().some((root) => resolved.startsWith(root + path.sep)) ? resolved : null;
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: LSOF_TIMEOUT_MS, windowsHide: true }, (_error, stdout) => {
      // lsof exits 1 when no process holds the file; that is an answer, not a failure.
      resolve(typeof stdout === 'string' ? stdout : '');
    });
  });
}

async function pidsHolding(file: string): Promise<number[]> {
  if (!BACKGROUND_TASK_STOP_SUPPORTED) return [];
  const out = await run('lsof', ['-t', '--', file]);
  return out.split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 1);
}

/** A shell task is running while any process still writes its output file. */
export async function isTaskOutputHeld(file: string): Promise<boolean> {
  return (await heldTaskOutputs([file])).has(file);
}

/**
 * Which of these (realpath) output files some process still holds, in one
 * `lsof` call so a poll costs one process spawn however many tasks it checks.
 */
export async function heldTaskOutputs(files: string[]): Promise<Set<string>> {
  if (!BACKGROUND_TASK_STOP_SUPPORTED || !files.length) return new Set();
  const out = await run('lsof', ['-F', 'n', '--', ...files]);
  const wanted = new Set(files);
  const held = new Set<string>();
  for (const field of out.split('\n')) {
    if (field.startsWith('n') && wanted.has(field.slice(1))) held.add(field.slice(1));
  }
  return held;
}

interface ProcessFacts { pgid: number; ppid: number }

async function processFacts(pid: number): Promise<ProcessFacts | null> {
  const [pgid, ppid] = (await run('ps', ['-o', 'pgid=,ppid=', '-p', String(pid)])).trim().split(/\s+/).map(Number);
  return Number.isInteger(pgid) && pgid > 1 && Number.isInteger(ppid) ? { pgid, ppid } : null;
}

// The CLI is the native `claude` binary (often a versioned path such as
// `~/.local/share/claude/versions/2.1.295`) or a Node/Bun launcher.
const CLAUDE_PATH_RE = /claude/i;
const LAUNCHER_RE = /(^|[\\/])(claude|node|bun)(\.exe)?$/i;

async function isClaudeCli(pid: number): Promise<boolean> {
  const comm = (await run('ps', ['-o', 'comm=', '-p', String(pid)])).trim();
  if (CLAUDE_PATH_RE.test(comm) || LAUNCHER_RE.test(comm)) return true;
  const argv0 = (await run('ps', ['-o', 'args=', '-p', String(pid)])).trim().split(/\s+/)[0] || '';
  return LAUNCHER_RE.test(argv0);
}

/**
 * Stop a backgrounded shell. Claude Code starts each one as its own process
 * group led by a shell whose stdout/stderr is the task output file. Only a
 * group whose leader holds that file and is a child of the Claude CLI is
 * signalled, so this stops exactly the task and its children — never the CLI
 * itself or an unrelated reader of the same file. Returns false when nothing
 * was running.
 */
export async function stopTaskProcesses(file: string): Promise<boolean> {
  const pids = new Set(await pidsHolding(file));
  const groups = new Set<number>();
  for (const pid of pids) {
    const facts = await processFacts(pid);
    if (!facts || facts.pgid !== pid || groups.has(pid)) continue;
    if (pid === process.pid || !(await isClaudeCli(facts.ppid))) continue;
    groups.add(pid);
  }
  for (const pgid of groups) {
    try { process.kill(-pgid, 'SIGTERM'); } catch { /* already exited */ }
  }
  if (!groups.size) return false;
  const deadline = setTimeout(() => {
    for (const pgid of groups) {
      try { process.kill(-pgid, 'SIGKILL'); } catch { /* exited on SIGTERM */ }
    }
  }, 2_000);
  deadline.unref?.();
  return true;
}

/** Last bytes of a task's output, decoded leniently. */
export function readTaskOutputTail(file: string): BackgroundTaskOutput | null {
  let fd: number;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, OUTPUT_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    let text = buffer.toString('utf8');
    // Drop a partial first line (and any split multi-byte char) when cut.
    if (size > length) text = text.slice(text.indexOf('\n') + 1);
    return { text, truncated: size > length };
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

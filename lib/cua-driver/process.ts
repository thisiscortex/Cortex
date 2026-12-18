import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

// Driver-owned hardened subprocess runner: no shell, allowlisted env only,
// group-kill on timeout/cancel with a
// termination proof before settling. Used only to run the driver probe
// (`--version`) after install/repair, never for arbitrary provider input.

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_TERMINATE_GRACE_MS = 1_500;
const DEFAULT_TERMINATION_PROOF_MS = 5_000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_CONFIGURED_OUTPUT_BYTES = 4 * 1024 * 1024;

const ALLOWED_ENVIRONMENT_KEYS = new Set([
  'PATH', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'USER',
  'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY',
  'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT',
]);

const FORBIDDEN_ENVIRONMENT_KEY = /(?:TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|PRIVATE_KEY|API_KEY|ASKPASS)/i;

export type CuaDriverProcessErrorCode =
  | 'invalid_executable' | 'invalid_arguments' | 'invalid_working_directory' | 'invalid_environment'
  | 'invalid_process_options' | 'spawn_failed' | 'process_failed' | 'timed_out' | 'cancelled'
  | 'lingering_processes' | 'termination_failed';

export interface CuaDriverProcessResult {
  stdoutBytes: Buffer;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  exitCode: number;
  durationMs: number;
}

export interface CuaDriverProcessOptions {
  executable: string;
  args?: readonly string[];
  cwd: string;
  env?: Readonly<Record<string, string | undefined>>;
  acceptedExitCodes?: readonly number[];
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
  terminateGraceMs?: number;
  terminationProofMs?: number;
}

export class CuaDriverProcessError extends Error {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;

  constructor(
    message: string,
    readonly code: CuaDriverProcessErrorCode,
    metadata: { exitCode?: number | null; signal?: NodeJS.Signals | null } = {},
  ) {
    super(message);
    this.name = 'CuaDriverProcessError';
    this.exitCode = metadata.exitCode ?? null;
    this.signal = metadata.signal ?? null;
  }
}

class BoundedOutput {
  private readonly chunks: Buffer[] = [];
  private retainedBytes = 0;
  truncated = false;

  constructor(private readonly limit: number) {}

  append(chunk: Buffer): void {
    const remaining = this.limit - this.retainedBytes;
    if (remaining > 0) {
      const retained = chunk.length <= remaining ? chunk : chunk.subarray(0, remaining);
      this.chunks.push(Buffer.from(retained));
      this.retainedBytes += retained.length;
    }
    if (chunk.length > Math.max(remaining, 0)) this.truncated = true;
  }

  text(): string { return this.bytes().toString('utf8'); }
  bytes(): Buffer { return Buffer.concat(this.chunks, this.retainedBytes); }
}

function fixedMessage(code: CuaDriverProcessErrorCode): string {
  switch (code) {
    case 'invalid_executable': return 'The cua-driver executable is invalid.';
    case 'invalid_arguments': return 'The cua-driver process arguments are invalid.';
    case 'invalid_working_directory': return 'The cua-driver working directory is invalid.';
    case 'invalid_environment': return 'The cua-driver process environment is invalid.';
    case 'invalid_process_options': return 'The cua-driver process limits are invalid.';
    case 'spawn_failed': return 'The cua-driver process could not be started.';
    case 'process_failed': return 'The cua-driver process exited unsuccessfully.';
    case 'timed_out': return 'The cua-driver process timed out.';
    case 'cancelled': return 'The cua-driver process was cancelled.';
    case 'lingering_processes': return 'The cua-driver process left child processes running.';
    case 'termination_failed': return 'The cua-driver process could not be confirmed stopped.';
  }
}

function processError(
  code: CuaDriverProcessErrorCode,
  metadata: { exitCode?: number | null; signal?: NodeJS.Signals | null } = {},
): CuaDriverProcessError {
  return new CuaDriverProcessError(fixedMessage(code), code, metadata);
}

function validateExecutable(executable: string): string {
  if (typeof executable !== 'string' || !path.isAbsolute(executable) || path.normalize(executable) !== executable) {
    throw processError('invalid_executable');
  }
  try {
    const realExecutable = fs.realpathSync(executable);
    if (!fs.statSync(realExecutable).isFile()) throw new Error('not a file');
  } catch {
    throw processError('invalid_executable');
  }
  return executable;
}

function validateArguments(args: readonly string[]): string[] {
  if (!Array.isArray(args)) throw processError('invalid_arguments');
  return args.map((argument) => {
    if (typeof argument !== 'string') throw processError('invalid_arguments');
    return argument;
  });
}

function validateWorkingDirectory(cwd: string): string {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || path.normalize(cwd) !== cwd) {
    throw processError('invalid_working_directory');
  }
  try {
    if (!fs.statSync(cwd).isDirectory()) throw new Error('not a directory');
  } catch {
    throw processError('invalid_working_directory');
  }
  return cwd;
}

function validateDuration(value: number | undefined, fallback: number): number {
  const candidate = value ?? fallback;
  if (!Number.isSafeInteger(candidate) || candidate < 1 || candidate > 60 * 60 * 1000) {
    throw processError('invalid_process_options');
  }
  return candidate;
}

function validateOutputLimit(value: number | undefined): number {
  const candidate = value ?? DEFAULT_MAX_OUTPUT_BYTES;
  if (!Number.isSafeInteger(candidate) || candidate < 0 || candidate > MAX_CONFIGURED_OUTPUT_BYTES) {
    throw processError('invalid_process_options');
  }
  return candidate;
}

function validateAcceptedExitCodes(value: readonly number[] | undefined): ReadonlySet<number> {
  const codes = value ?? [0];
  if (
    !Array.isArray(codes) || codes.length < 1 || codes.length > 16
    || codes.some((code) => !Number.isSafeInteger(code) || code < 0 || code > 255)
    || new Set(codes).size !== codes.length
  ) {
    throw processError('invalid_process_options');
  }
  return new Set(codes);
}

export function cuaDriverProcessEnvironment(
  extra: Readonly<Record<string, string | undefined>> = {},
): Record<string, string | undefined> {
  const environment: Record<string, string | undefined> = { LANG: 'C', LC_ALL: 'C', DO_NOT_TRACK: '1' };
  const inheritedKeys = process.platform === 'linux'
    ? ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'LANG', 'LC_ALL', 'USER', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY']
    : process.platform === 'win32'
      ? ['PATH', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'USER', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']
      : ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'LANG', 'LC_ALL', 'USER'];
  for (const key of inheritedKeys) {
    const value = process.env[key];
    if (value) environment[key] = value;
  }
  for (const [key, value] of Object.entries(extra)) {
    if (!ALLOWED_ENVIRONMENT_KEYS.has(key) || FORBIDDEN_ENVIRONMENT_KEY.test(key)) {
      throw processError('invalid_environment');
    }
    if (value === undefined) { delete environment[key]; continue; }
    if (typeof value !== 'string') throw processError('invalid_environment');
    environment[key] = value;
  }
  return environment;
}

type GroupState = 'alive' | 'gone' | 'unknown';

function posixProcessGroupState(processGroupId: number): GroupState {
  try {
    process.kill(-processGroupId, 0);
    return 'alive';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return 'gone';
    if (code === 'EPERM') return 'alive';
    return 'unknown';
  }
}

function signalProcess(child: ChildProcess, processGroupId: number | null, signal: NodeJS.Signals): void {
  if (process.platform !== 'win32' && processGroupId !== null) {
    try { process.kill(-processGroupId, signal); return; } catch { /* fallthrough to direct child */ }
  }
  try { child.kill(signal); } catch { /* already gone */ }
}

export async function runCuaDriverProcess(options: CuaDriverProcessOptions): Promise<CuaDriverProcessResult> {
  const executable = validateExecutable(options.executable);
  const args = validateArguments(options.args ?? []);
  const cwd = validateWorkingDirectory(options.cwd);
  const environment = cuaDriverProcessEnvironment(options.env);
  const acceptedExitCodes = validateAcceptedExitCodes(options.acceptedExitCodes);
  const timeoutMs = validateDuration(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const terminateGraceMs = validateDuration(options.terminateGraceMs, DEFAULT_TERMINATE_GRACE_MS);
  const terminationProofMs = validateDuration(options.terminationProofMs, DEFAULT_TERMINATION_PROOF_MS);
  const maxStdoutBytes = validateOutputLimit(options.maxStdoutBytes);
  const maxStderrBytes = validateOutputLimit(options.maxStderrBytes);

  if (options.signal?.aborted) throw processError('cancelled');

  const startedAt = Date.now();
  return new Promise<CuaDriverProcessResult>((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(executable, args, {
        cwd,
        env: environment as unknown as NodeJS.ProcessEnv,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch {
      reject(processError('spawn_failed'));
      return;
    }

    const processGroupId = process.platform === 'win32' ? null : (child.pid ?? null);
    let earlyAbortRequested = options.signal?.aborted ?? false;
    const captureEarlyAbort = () => { earlyAbortRequested = true; };
    options.signal?.addEventListener('abort', captureEarlyAbort, { once: true });
    const stdout = new BoundedOutput(maxStdoutBytes);
    const stderr = new BoundedOutput(maxStderrBytes);
    let settled = false;
    let closeSeen = false;
    let closeCode: number | null = null;
    let closeSignal: NodeJS.Signals | null = null;
    let terminationReason: 'timed_out' | 'cancelled' | 'lingering_processes' | null = null;
    let killSent = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let forceTimer: NodeJS.Timeout | undefined;
    let proofTimer: NodeJS.Timeout | undefined;
    let proofDeadline = 0;

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (forceTimer) clearTimeout(forceTimer);
      if (proofTimer) clearTimeout(proofTimer);
      options.signal?.removeEventListener('abort', captureEarlyAbort);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const settleError = (error: CuaDriverProcessError) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const settleResult = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (closeCode === null || !acceptedExitCodes.has(closeCode)) {
        reject(processError('process_failed', { exitCode: closeCode, signal: closeSignal }));
        return;
      }
      const stdoutBytes = stdout.bytes();
      resolve({
        stdoutBytes,
        stdout: stdoutBytes.toString('utf8'),
        stderr: stderr.text(),
        stdoutTruncated: stdout.truncated,
        stderrTruncated: stderr.truncated,
        exitCode: closeCode,
        durationMs: Date.now() - startedAt,
      });
    };

    const scheduleProof = () => { proofTimer = setTimeout(checkTerminationProof, 20); };

    const checkTerminationProof = () => {
      proofTimer = undefined;
      if (settled || !terminationReason) return;
      const groupGone = process.platform === 'win32' || processGroupId === null || posixProcessGroupState(processGroupId) === 'gone';
      if (closeSeen && groupGone) {
        settleError(processError(terminationReason, { exitCode: closeCode, signal: closeSignal }));
        return;
      }
      if (killSent && Date.now() >= proofDeadline) {
        settleError(processError('termination_failed', { exitCode: closeCode, signal: closeSignal }));
        return;
      }
      scheduleProof();
    };

    const forceTermination = () => {
      forceTimer = undefined;
      if (settled || !terminationReason) return;
      killSent = true;
      proofDeadline = Date.now() + terminationProofMs;
      signalProcess(child, processGroupId, 'SIGKILL');
      checkTerminationProof();
    };

    const beginTermination = (reason: 'timed_out' | 'cancelled' | 'lingering_processes') => {
      if (settled || terminationReason) return;
      terminationReason = reason;
      signalProcess(child, processGroupId, 'SIGTERM');
      forceTimer = setTimeout(forceTermination, terminateGraceMs);
      checkTerminationProof();
    };

    function onAbort(): void { beginTermination('cancelled'); }

    child.stdout?.on('data', (chunk: Buffer) => stdout.append(chunk));
    child.stderr?.on('data', (chunk: Buffer) => stderr.append(chunk));

    child.once('error', () => {
      if (terminationReason) return;
      settleError(processError('spawn_failed'));
    });

    child.once('close', (code, signal) => {
      closeSeen = true;
      closeCode = code;
      closeSignal = signal;
      if (terminationReason) { checkTerminationProof(); return; }
      if (process.platform !== 'win32' && processGroupId !== null && posixProcessGroupState(processGroupId) !== 'gone') {
        beginTermination('lingering_processes');
        return;
      }
      settleResult();
    });

    timeoutTimer = setTimeout(() => beginTermination('timed_out'), timeoutMs);
    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
      options.signal.removeEventListener('abort', captureEarlyAbort);
      if (earlyAbortRequested || options.signal.aborted) onAbort();
    }
  });
}

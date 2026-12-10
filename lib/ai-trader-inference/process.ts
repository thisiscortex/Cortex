import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { AiTraderInferenceError, classifyProviderFailure } from './errors';
import { scrubLocalConciergeProviderEnvironment } from '../local-concierge/mcp';
import { scrubMetaApiSecrets } from '../meta-model-api/config';
import { ensurePrivateStateDirectory, writePrivateStateFile } from '../private-state';

const DEFAULT_MAX_OUTPUT = 4 * 1024 * 1024;

export interface BoundedProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

function nestedProviderMessage(value: unknown, depth = 0): string {
  if (depth > 4 || value == null) return '';
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return '';
    if (/^[{[]/.test(text)) {
      try {
        const nested = nestedProviderMessage(JSON.parse(text), depth + 1);
        if (nested) return nested;
      } catch { /* retain the original provider text */ }
    }
    return text;
  }
  if (typeof value !== 'object') return '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = nestedProviderMessage(item, depth + 1);
      if (nested) return nested;
    }
    return '';
  }
  const row = value as Record<string, unknown>;
  for (const key of ['message', 'error', 'detail', 'reason', 'result', 'text', 'content']) {
    const nested = nestedProviderMessage(row[key], depth + 1);
    if (nested) return nested;
  }
  return '';
}

export function boundedProcessFailureMessage(
  result: Pick<BoundedProcessResult, 'stdout' | 'stderr' | 'exitCode'>,
): string {
  const stdoutLines = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of stdoutLines.reverse()) {
    try {
      const event = JSON.parse(line) as Record<string, any>;
      const isFailure = event?.type === 'error'
        || event?.type === 'turn.failed'
        || (event?.type === 'result' && (event?.is_error === true || event?.subtype === 'error' || event?.api_error_status))
        || event?.is_api_error_message === true;
      if (!isFailure) continue;
      const candidate = nestedProviderMessage(event);
      if (candidate) return candidate;
    } catch { /* stdout may be provider prose rather than NDJSON */ }
  }
  const stderrLines = result.stderr
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const meaningfulStderr = stderrLines.filter((line) => (
    !/^Reading prompt from stdin\.\.\.$/i.test(line)
    && !/\bWARN\s+codex_rollout::list:\s+state db discrepancy\b/i.test(line)
    && !/\bERROR\s+codex_models_manager::cache:\s+failed to load models cache:\s+missing field\b/i.test(line)
  ));
  const stderr = (meaningfulStderr.length ? meaningfulStderr : stderrLines).slice(-8).join(' ');
  if (stderr) return stderr;
  const stdout = result.stdout.trim();
  return stdout || `Provider exited with ${result.exitCode}`;
}

export function isolatedProviderEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env = scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets<NodeJS.ProcessEnv>({ ...process.env, ...extra }));
  for (const key of [
    'AI_TRADER_BRIDGE_URL',
    'AI_TRADER_BRIDGE_TOKEN',
    'ELECTRON_AI_TRADER_TOKEN',
    'ELECTRON_AI_TRADER_UI_TOKEN',
    'ELECTRON_INTERNAL_BROWSER_URL',
    'ELECTRON_WEB_CONVERSATION_TOKEN',
    'ELECTRON_COMPUTER_CONTROL_URL',
    'ELECTRON_ACTION_MACRO_URL',
  ]) delete env[key];
  env.NO_COLOR = '1';
  return env;
}

export async function withPrivateTempDir<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ai-trader-'));
  ensurePrivateStateDirectory(directory);
  try {
    return await run(directory);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export function writePrivateFile(directory: string, name: string, data: string | Buffer): string {
  const filePath = path.join(directory, path.basename(name));
  writePrivateStateFile(filePath, data);
  return filePath;
}

export function runBoundedProcess(options: {
  command: string;
  args: string[];
  cwd: string;
  input?: string;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
  timeoutMs: number;
  maxOutputBytes?: number;
  onStdoutLine?: (line: string) => void;
}): Promise<BoundedProcessResult> {
  const started = Date.now();
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
  return new Promise((resolve, reject) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: isolatedProviderEnv(options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let lineBuffer = '';
    let settled = false;
    let forcedTimer: NodeJS.Timeout | undefined;

    const killTree = (signal: 'SIGTERM' | 'SIGKILL') => {
      const pid = child.pid;
      if (process.platform === 'win32') {
        if (pid) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
        else { try { child.kill(); } catch {} }
        return;
      }
      try {
        if (pid) process.kill(-pid, signal);
        else child.kill(signal);
      } catch {
        try { child.kill(signal); } catch {}
      }
    };
    const terminate = () => {
      killTree('SIGTERM');
      forcedTimer = setTimeout(() => killTree('SIGKILL'), 1_500);
      forcedTimer.unref?.();
    };
    const deadline = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminate();
      reject(new AiTraderInferenceError('timeout', 'The provider request timed out.'));
    }, options.timeoutMs);
    deadline.unref?.();
    const onAbort = () => {
      if (settled) return;
      settled = true;
      terminate();
      reject(new AiTraderInferenceError('cancelled', 'The provider request was cancelled.'));
    };
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }
    const append = (current: string, currentBytes: number, chunk: Buffer) => {
      if (currentBytes + chunk.length > maxOutput) {
        if (!settled) {
          settled = true;
          terminate();
          reject(new AiTraderInferenceError('invalid_output', 'Provider output exceeded the safe size limit.'));
        }
        return current;
      }
      return current + chunk.toString('utf8');
    };
    child.stdout.on('data', (chunk: Buffer) => {
      stdout = append(stdout, stdoutBytes, chunk);
      stdoutBytes += chunk.length;
      if (options.onStdoutLine) {
        lineBuffer += chunk.toString('utf8');
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() || '';
        for (const line of lines) options.onStdoutLine(line);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = append(stderr, stderrBytes, chunk);
      stderrBytes += chunk.length;
    });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      reject(classifyProviderFailure(error));
    });
    child.once('close', (code) => {
      clearTimeout(deadline);
      if (forcedTimer) clearTimeout(forcedTimer);
      options.signal?.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      if (lineBuffer && options.onStdoutLine) options.onStdoutLine(lineBuffer);
      const result = {
        stdout,
        stderr,
        exitCode: code ?? -1,
        durationMs: Date.now() - started,
      };
      if (result.exitCode !== 0) {
        reject(classifyProviderFailure(new Error(boundedProcessFailureMessage(result))));
      } else resolve(result);
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

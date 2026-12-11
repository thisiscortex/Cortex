import { spawn } from 'child_process';
import type { RunCommand } from './types';
import { withoutAppApprovalEnvironment } from '../host-bridge/private-env';
import { nativeCommand } from '../../native-command';
import { resolveAppStoreRuntimeInvocation } from '../node-runtime';
import { withoutTransientGitConfigEnvironment } from './environment';

/**
 * The production `RunCommand`: spawn, stream, collect.
 *
 * Deliberately thin. Every decision the engine makes is testable through an
 * injected binding. Windows npm/npx shims resolve to their Node CLI entry;
 * arguments still go to the process as an array, without shell interpolation.
 */

/** Bounded so a runaway build cannot grow the buffer without limit. */
const MAX_CAPTURED_BYTES = 512 * 1024;

export const runCommand: RunCommand = (command, args, options) => new Promise((resolve, reject) => {
  const inherited = withoutTransientGitConfigEnvironment(
    withoutAppApprovalEnvironment({ ...process.env, ...(options.env ?? {}) }),
  );
  const managed = resolveAppStoreRuntimeInvocation(command, args, inherited);
  const invocation = nativeCommand(managed.command, managed.args, managed.env);
  const child = spawn(invocation.command, invocation.args, {
    cwd: options.cwd,
    env: managed.env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  const capture = (stream: 'stdout' | 'stderr', chunk: Buffer): void => {
    const text = chunk.toString();
    options.onOutput?.(stream, text);
    if (stream === 'stdout') {
      if (stdout.length < MAX_CAPTURED_BYTES) stdout += text;
    } else if (stderr.length < MAX_CAPTURED_BYTES) {
      stderr += text;
    }
  };

  child.stdout?.on('data', (chunk: Buffer) => capture('stdout', chunk));
  child.stderr?.on('data', (chunk: Buffer) => capture('stderr', chunk));
  child.on('error', reject);
  child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
});

// Child-process plumbing for Cortex Builder: the environment git and the
// release driver run under, and the bundled release assets.

import fs from 'fs';
import path from 'path';
import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { BUILDER_ASKPASS_FILE, BUILDER_RELEASE_ASSETS_DIRS } from '../paths';
import { builderState, ensurePrivateDir } from './store';
import { writePrivateStateFile } from '../private-state';

let cachedPath: string | null = null;

/** Cortex may be launched from Finder, where PATH lacks Homebrew and whatever
 *  version manager provides bun/node. Ask the user's login shell once. */
export function resolveUserPath(): string {
  if (cachedPath) return cachedPath;
  // Windows has no login-shell PATH augmentation to chase (no Finder-launch
  // gap, no Homebrew) and no /bin/zsh — the process's own PATH is already
  // complete, and path.delimiter there is ';', not ':'.
  if (process.platform === 'win32') {
    cachedPath = process.env.PATH || '';
    return cachedPath;
  }
  if (process.env.PATH?.includes('/opt/homebrew/bin')) {
    cachedPath = process.env.PATH;
    return cachedPath;
  }
  try {
    const shellBin = process.env.SHELL || '/bin/zsh';
    const output = execFileSync(shellBin, ['-ilc', 'printf "%s" "$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (output.trim()) {
      cachedPath = output.trim();
      return cachedPath;
    }
  } catch {
    /* fall through to a best-effort PATH */
  }
  cachedPath = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');
  return cachedPath;
}

/** git never learns the token from the command line or a URL: it asks this
 *  helper, which reads it from the child's environment. */
export function askpassPath(): string {
  const content = '#!/bin/sh\ncase "$1" in *Username*) printf "%s\\n" "x-access-token";; *) printf "%s\\n" "$CORTEX_BUILDER_GIT_TOKEN";; esac\n';
  ensurePrivateDir(path.dirname(BUILDER_ASKPASS_FILE));
  writePrivateStateFile(BUILDER_ASKPASS_FILE, content, 'executable');
  return BUILDER_ASKPASS_FILE;
}

export function childEnv(token = builderState().auth?.accessToken): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: resolveUserPath(),
    GIT_ASKPASS: askpassPath(),
    GIT_TERMINAL_PROMPT: '0',
    CORTEX_BUILDER_GIT_TOKEN: token || '',
  };
}

/** The release driver runs a full Cortex build. Cortex's own Next/Electron
 *  environment would leak into that build (wrong PORT, wrong project dir, a
 *  development NODE_ENV), so strip it before handing the environment over. */
export function releaseChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = childEnv();
  for (const key of Object.keys(env)) {
    if (/^(?:NEXT_|__NEXT_|npm_|ELECTRON_|VSCODE_|SOCKET_)/.test(key)) delete env[key];
  }
  delete env.PORT;
  delete env.CORTEX_PROJECT_DIR;
  delete env.CORTEX_DATA_DIR;
  // The selected source owns its bundle identity. A host's explicit product
  // overrides would otherwise bypass the fork's configured Develop profile.
  delete env.APP_PRODUCT_ID;
  delete env.APP_BROWSER_PARTITION;
  delete env.APP_BROWSER_NAME;
  delete env.CORTEX_BUILDER_BRIDGE_TOKEN;
  // Some vendored native-module build scripts (e.g. node-pty's winpty.gyp)
  // invoke batch files by bare name and rely on cmd.exe's implicit
  // current-directory search. If the user has this security hardening
  // variable set at the OS level, don't propagate it into the build's own
  // child process — that would break those scripts. This only affects this
  // one subprocess tree, not the user's system-wide setting.
  if (process.platform === 'win32') delete env.NoDefaultCurrentDirectoryInExePath;
  env.CORTEX_BUILDER_RELEASE = '1';
  (env as Record<string, string>).NODE_ENV = 'production';
  return env;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  detached?: boolean;
  onData?: (kind: 'stdout' | 'stderr', chunk: string) => void;
  onSpawn?: (child: ChildProcess) => void;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface RunError extends Error {
  stdout?: string;
  stderr?: string;
  code?: number | null;
}

export function runCommand(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || childEnv(),
      detached: Boolean(options.detached),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const onData = (kind: 'stdout' | 'stderr') => (chunk: Buffer) => {
      const raw = chunk.toString();
      if (kind === 'stdout') stdout += raw;
      else stderr += raw;
      options.onData?.(kind, raw);
    };
    child.stdout?.on('data', onData('stdout'));
    child.stderr?.on('data', onData('stderr'));
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) return resolve({ stdout, stderr, code, signal });
      const error: RunError = new Error(`${command} exited with ${code ?? signal}`);
      error.stdout = stdout;
      error.stderr = stderr;
      error.code = code;
      reject(error);
    });
    options.onSpawn?.(child);
  });
}

/** Builder authenticates git only through GIT_ASKPASS. A machine-wide credential
 *  helper (macOS `osxkeychain`) must not be consulted: it can block a push
 *  forever behind a Keychain prompt, and would otherwise save Builder's token
 *  into the user's Keychain. A stalled transfer is aborted instead of hanging. */
export const GIT_NETWORK_SAFETY = [
  '-c', 'credential.helper=',
  '-c', 'http.lowSpeedLimit=1000',
  '-c', 'http.lowSpeedTime=90',
];

export function git(repoDir: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  // Deeply nested build output (e.g. node-gyp's intermediate .tlog files under
  // node_modules) can exceed Windows' legacy 260-char MAX_PATH, which makes
  // `git clean`/`checkout` fail outright. -c core.longPaths=true is scoped to
  // this one invocation — it never touches the user's persisted git config.
  const gitArgs = process.platform === 'win32' ? ['-c', 'core.longPaths=true', ...args] : args;
  return runCommand('git', [...GIT_NETWORK_SAFETY, ...gitArgs], { cwd: repoDir, env: childEnv(), ...options });
}

export function commandExists(command: string, args: string[] = ['--version']): boolean {
  // On Windows, the very first synchronous child-process spawn in a request
  // has been observed to fail immediately with a spurious ETIMEDOUT (likely a
  // one-time AV/Defender scan cost on first execution) — subsequent spawns of
  // the same or a different binary succeed normally. One retry absorbs that
  // one-time cost without masking a genuinely missing command.
  const attempts = process.platform === 'win32' ? 2 : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      execFileSync(command, args, { env: childEnv(), stdio: 'ignore', timeout: 10_000 });
      return true;
    } catch {
      if (attempt === attempts) return false;
    }
  }
  return false;
}

/** Release assets are Cortex's own copies, never the build workspace's — the
 *  workspace is a clone of a user-chosen repository and must not get to supply
 *  the script that receives GITHUB_TOKEN and decides where to publish. */
export function bundledReleaseFile(name: string): string {
  for (const dir of BUILDER_RELEASE_ASSETS_DIRS) {
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.R_OK);
      return file;
    } catch {
      /* try the next location */
    }
  }
  throw new Error(`Cortex release asset is missing: ${name}. Reinstall or update Cortex.`);
}

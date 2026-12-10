// The user's own GitHub CLI login, which replaces the Cortex Builder GitHub App.
//
// Builder never stores a gh token. It asks `gh auth token` whenever it needs
// one, so the credential stays in gh's keychain and follows whatever account
// the user is signed in with in their terminal. Signing in runs `gh auth login`
// as a hidden subprocess; its one-time device code and URL are surfaced in
// Builder's own UI. Nothing here ever runs `gh auth logout`.

import fs from 'fs';
import { execFile, spawn, type ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import { findGhBin } from '../paths';
import { resolveUserPath } from './process';

export const GH_HOST = 'github.com';
/** `repo` is required for every Builder write; `workflow` only to sync CI files. */
export const REQUIRED_SCOPES = ['repo'] as const;
export const WORKFLOW_SCOPE = 'workflow';
/** Optional: lets Builder read GitHub Actions minutes for the Windows build. */
export const BILLING_SCOPE = 'user';
const WANTED_SCOPES = [...REQUIRED_SCOPES, WORKFLOW_SCOPE, BILLING_SCOPE].join(',');

const TOKEN_CACHE_MS = 60_000;
const ENVIRONMENT_CACHE_MS = 5_000;
const COMMAND_TIMEOUT_MS = 10_000;
const SESSION_TIMEOUT_MS = 15 * 60_000;
const MAX_OUTPUT_CHARS = 8_000;

export class GhCliError extends Error {
  constructor(message: string, readonly code: 'GH_MISSING' | 'GH_NOT_LOGGED_IN' | 'GH_FAILED') {
    super(message);
  }
}

/** Environment for every gh call. A GH_TOKEN/GITHUB_TOKEN inherited from the
 *  server would hide the real login, and GH_HOST would redirect the host. */
export function ghEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = {
    ...process.env,
    PATH: resolveUserPath(),
    NO_COLOR: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_PROMPT_DISABLED: '1',
    ...extra,
  } as NodeJS.ProcessEnv;
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST']) {
    delete env[key];
  }
  return env;
}

interface GhResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runGh(args: string[], timeout = COMMAND_TIMEOUT_MS): Promise<GhResult> {
  return new Promise((resolve, reject) => {
    execFile(findGhBin(), args, { env: ghEnv(), timeout, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new GhCliError('GitHub CLI (gh) is not installed', 'GH_MISSING'));
        return;
      }
      const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

let tokenCache: { token: string; at: number } | null = null;
let environmentCache: { value: GhEnvironment; at: number } | null = null;

export function resetGhCaches(): void {
  tokenCache = null;
  environmentCache = null;
}

/** The token of the account gh is signed in with. Cached briefly, never logged. */
export async function ghToken(): Promise<string> {
  if (tokenCache && Date.now() - tokenCache.at < TOKEN_CACHE_MS) return tokenCache.token;
  const result = await runGh(['auth', 'token', '-h', GH_HOST]);
  const token = result.stdout.trim();
  if (result.code !== 0 || !token) {
    tokenCache = null;
    throw new GhCliError('The GitHub CLI is not signed in to github.com', 'GH_NOT_LOGGED_IN');
  }
  tokenCache = { token, at: Date.now() };
  return token;
}

export interface GhEnvironment {
  installed: boolean;
  version: string | null;
  brewInstalled: boolean;
  /** gh holds a github.com login Builder can use right now. */
  loggedIn: boolean;
}

function brewPath(): string | null {
  if (process.platform === 'win32') return null;
  return ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'].find((candidate) => fs.existsSync(candidate)) || null;
}

/** What Builder's sign-in step needs to know. Spawns at most twice per few
 *  seconds, so a polling status endpoint stays cheap. */
export async function ghEnvironment(): Promise<GhEnvironment> {
  if (environmentCache && Date.now() - environmentCache.at < ENVIRONMENT_CACHE_MS) return environmentCache.value;
  let value: GhEnvironment = { installed: false, version: null, brewInstalled: Boolean(brewPath()), loggedIn: false };
  try {
    const version = await runGh(['--version']);
    if (version.code === 0) {
      value = {
        ...value,
        installed: true,
        version: /gh version (\S+)/.exec(version.stdout)?.[1] || null,
        loggedIn: await ghToken().then(() => true, () => false),
      };
    }
  } catch {
    /* gh is not installed */
  }
  environmentCache = { value, at: Date.now() };
  return value;
}

// ── Hidden subprocess: gh auth login / refresh and brew install gh ──────────

export type GhSessionKind = 'login' | 'refresh' | 'install';
export type GhSessionState = 'running' | 'done' | 'error';

export interface GhSessionSnapshot {
  id: string;
  kind: GhSessionKind;
  state: GhSessionState;
  userCode: string | null;
  verificationUri: string | null;
  error: string | null;
  /** Shown only when the code could not be parsed or for an install. gh does not print tokens. */
  outputTail: string;
}

interface GhSession extends GhSessionSnapshot {
  proc: ChildProcess | null;
  output: string;
  timer: NodeJS.Timeout | null;
  onSuccess: (() => Promise<void>) | null;
}

const globalForGh = globalThis as typeof globalThis & { __cortexBuilderGhSession?: GhSession | null };

function current(): GhSession | null {
  return globalForGh.__cortexBuilderGhSession || null;
}

export function ghSessionSnapshot(): GhSessionSnapshot | null {
  const session = current();
  if (!session) return null;
  const parsed = session.userCode && session.verificationUri;
  return {
    id: session.id,
    kind: session.kind,
    state: session.state,
    userCode: session.userCode,
    verificationUri: session.verificationUri,
    error: session.error,
    outputTail: session.kind === 'install' || !parsed ? session.output.slice(-600) : '',
  };
}

export function cancelGhSession(): void {
  const session = current();
  if (!session) return;
  if (session.timer) clearTimeout(session.timer);
  if (session.state === 'running') {
    session.state = 'error';
    session.error = 'Cancelled';
    session.onSuccess = null;
  }
  session.proc?.kill();
  globalForGh.__cortexBuilderGhSession = null;
}

function parseSession(session: GhSession): void {
  session.userCode ||= /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(session.output)?.[1] || null;
  session.verificationUri ||= /(https:\/\/github\.com\/login\/device)\b/.exec(session.output)?.[1] || null;
}

function commandFor(kind: GhSessionKind): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (kind === 'install') {
    return {
      command: brewPath() || 'brew',
      args: ['install', 'gh'],
      env: ghEnv({ HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1', HOMEBREW_NO_ENV_HINTS: '1' }),
    };
  }
  // The renderer opens the printed URL; the CLI must not also open a browser.
  const env = ghEnv({ BROWSER: process.platform === 'win32' ? 'cmd /c exit 0' : '/usr/bin/true', GH_BROWSER: process.platform === 'win32' ? 'cmd /c exit 0' : '/usr/bin/true' });
  delete env.GH_PROMPT_DISABLED;
  return {
    command: findGhBin(),
    args: kind === 'login'
      ? ['auth', 'login', '-h', GH_HOST, '-p', 'https', '-w', '-s', WANTED_SCOPES, '--skip-ssh-key']
      : ['auth', 'refresh', '-h', GH_HOST, '-s', WANTED_SCOPES],
    env,
  };
}

/** Starts one gh session, replacing any earlier one. `onSuccess` runs after a
 *  zero exit and before the session reports `done`; its failure becomes the error. */
export function startGhSession(kind: GhSessionKind, onSuccess: () => Promise<void>): GhSessionSnapshot {
  cancelGhSession();
  const session: GhSession = {
    id: randomUUID(),
    kind,
    state: 'running',
    userCode: null,
    verificationUri: null,
    error: null,
    outputTail: '',
    proc: null,
    output: '',
    timer: null,
    onSuccess,
  };
  globalForGh.__cortexBuilderGhSession = session;
  const { command, args, env } = commandFor(kind);
  const fail = (message: string) => {
    if (session.state !== 'running') return;
    session.state = 'error';
    session.error = message.slice(0, 300);
  };
  let proc: ChildProcess;
  try {
    proc = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (error) {
    fail((error as Error).message);
    return ghSessionSnapshot() as GhSessionSnapshot;
  }
  session.proc = proc;
  session.timer = setTimeout(() => {
    fail('Timed out waiting for GitHub. Start again.');
    proc.kill();
  }, SESSION_TIMEOUT_MS);
  let enterSent = false;
  const append = (chunk: Buffer) => {
    session.output = (session.output + chunk.toString()).slice(-MAX_OUTPUT_CHARS);
    parseSession(session);
    // gh asks for Enter before it opens a browser when stdin looks interactive.
    if (!enterSent && /press enter/i.test(session.output)) {
      enterSent = true;
      proc.stdin?.write('\n');
    }
  };
  proc.stdout?.on('data', append);
  proc.stderr?.on('data', append);
  proc.once('error', (error: NodeJS.ErrnoException) => {
    fail(error.code === 'ENOENT'
      ? (kind === 'install' ? 'Homebrew is not available' : 'GitHub CLI (gh) is not installed')
      : error.message);
  });
  proc.once('close', (code) => {
    if (session.timer) clearTimeout(session.timer);
    session.proc = null;
    if (session.state !== 'running') return;
    resetGhCaches();
    if (code !== 0) {
      fail(kind === 'install' ? 'brew install gh failed' : 'GitHub sign-in did not finish');
      return;
    }
    const finish = session.onSuccess;
    session.onSuccess = null;
    void (finish ? finish() : Promise.resolve())
      .then(() => {
        if (session.state === 'running') session.state = 'done';
      })
      .catch((error: Error) => fail(error.message || 'Could not finish connecting GitHub'));
  });
  return ghSessionSnapshot() as GhSessionSnapshot;
}

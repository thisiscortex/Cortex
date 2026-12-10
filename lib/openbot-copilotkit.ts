import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadOpenbotConfig, saveOpenbotConfig } from './openbot-config';
import { OPENBOT_DIR } from './paths';
import { openbotShellInvocation } from './openbot-shell';

/**
 * Getting a CopilotKit key without a terminal.
 *
 * Turning the full OpenBot on needs two values, and upstream's own instructions
 * for both are three CLI commands (see .env.example in the pinned checkout):
 *
 *   copilotkit login           -> browser sign-in
 *   copilotkit project select  -> prints the cpk-... runtime key
 *   copilotkit license --print -> prints the licence token
 *
 * Telling somebody to open a terminal and run those, then copy two secrets back
 * into a form, is the version of this that only a developer completes. So the
 * app runs them instead and keeps the secrets — they are scraped straight out
 * of the command output into the same config the env file is written from, and
 * are never rendered back into the page.
 *
 * Two of the three are genuinely non-interactive: `login --json` streams
 * machine-readable lines INSTEAD of opening a browser itself (so we can open it
 * for the person), and `license --print` writes the token to stdout.
 *
 * `project select` is the exception, and it does not merely prefer a terminal —
 * it refuses outright ("must be run in an interactive terminal"), so there is
 * no output to read and no flag that changes it. Rather than drive its menu
 * with synthetic keystrokes, that step is replaced: the hosted API the CLI
 * itself calls is plain HTTP, so listing projects, creating one, and issuing
 * its key all happen in this window instead. See the section at the bottom.
 */

const CLI = 'npx --yes copilotkit@latest';

/** Long, because the middle of this is a person signing in on a website. */
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
/** Short: these either answer or they are waiting for a menu nobody can see. */
const KEY_TIMEOUT_MS = 90 * 1000;
const MAX_LOG_LINES = 60;

export type ConnectState = 'idle' | 'signing-in' | 'fetching' | 'success' | 'warning' | 'error';

interface ConnectStore {
  state: ConnectState;
  /** Where the person has to go to finish signing in. */
  authUrl: string | null;
  phase: string;
  error: string | null;
  /** What was actually captured. Never the values themselves. */
  gotApiKey: boolean;
  gotLicense: boolean;
  /** Sign-in worked, but which project to use is still an open question. */
  needsProject: boolean;
  /** Stopped before issuing, because a key is already saved here. */
  keyAlreadySet: boolean;
  log: string[];
  proc?: ChildProcess;
}

declare global {
  // eslint-disable-next-line no-var
  var __openbotCopilotkit: ConnectStore | undefined;
}

function store(): ConnectStore {
  if (!global.__openbotCopilotkit) {
    global.__openbotCopilotkit = {
      state: 'idle',
      authUrl: null,
      phase: 'Not connected',
      error: null,
      gotApiKey: false,
      gotLicense: false,
      needsProject: false,
      keyAlreadySet: false,
      log: [],
    };
  }
  return global.__openbotCopilotkit;
}

function note(s: ConnectStore, text: string): void {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    // npx's own install chatter is not this flow's business.
    if (!trimmed || trimmed.startsWith('npm warn') || trimmed.startsWith('npm notice')) continue;
    s.log.push(trimmed);
  }
  if (s.log.length > MAX_LOG_LINES) s.log = s.log.slice(-MAX_LOG_LINES);
}

export interface CopilotkitConnectStatus {
  state: ConnectState;
  authUrl: string | null;
  phase: string;
  error: string | null;
  gotApiKey: boolean;
  gotLicense: boolean;
  needsProject: boolean;
  keyAlreadySet: boolean;
  log: string[];
}

export function copilotkitConnectStatus(): CopilotkitConnectStatus {
  const { proc: _proc, ...rest } = store();
  return { ...rest, log: rest.log.slice(-20) };
}

/** Run one CLI command to completion, capturing everything it said. */
function runCli(
  s: ConnectStore,
  script: string,
  timeoutMs: number,
  onLine?: (line: string) => void,
): Promise<{ code: number | null; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const { command, args } = openbotShellInvocation(script);
    // Run from the add-on's own directory, never from wherever the Next
    // process happens to live — that is this repo. `project select` persists
    // its choice to `.copilotkit/project.json` relative to the working
    // directory, so inheriting the default would drop a config directory into
    // the user's checkout.
    fs.mkdirSync(OPENBOT_DIR, { recursive: true });
    const child = spawn(command, args, {
      cwd: OPENBOT_DIR,
      env: {
        ...process.env,
        // The CLI offers to phone home about onboarding. Not from in here.
        DO_NOT_TRACK: '1',
        COPILOTKIT_TELEMETRY_DISABLED: '1',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    s.proc = child;

    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    const take = (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      note(s, text);
      if (onLine) for (const line of text.split(/\r?\n/)) onLine(line);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);

    child.on('error', (error) => {
      clearTimeout(timer);
      s.proc = undefined;
      resolve({ code: null, output: `${output}\n${error.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      s.proc = undefined;
      resolve({ code, output, timedOut });
    });
  });
}

/**
 * The licence token. `--print` documents "the token line", which is the env
 * assignment, so the name is stripped when it is there and the bare value is
 * accepted when it is not.
 */
function findLicense(output: string): string | null {
  const assigned = output.match(/COPILOTKIT_LICENSE_TOKEN\s*=\s*["']?([A-Za-z0-9._\-]{16,})["']?/);
  if (assigned) return assigned[1];
  for (const line of output.split(/\r?\n/).map((one) => one.trim())) {
    // A JWT-shaped bare token on a line of its own.
    if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(line)) return line;
  }
  return null;
}

/** Whether the CLI already holds a session, so sign-in can be skipped. */
export async function copilotkitLoggedIn(): Promise<boolean> {
  const s = store();
  const { output } = await runCli(s, `${CLI} whoami`, 60_000);
  return !/not logged in/i.test(output);
}

/**
 * Sign in if needed, then collect both keys and save them.
 *
 * Returns immediately; the UI follows `copilotkitConnectStatus()`. Nothing here
 * resolves to a secret — the values go straight into the saved config, which
 * only ever reports whether each one is set.
 */
export function startCopilotkitConnect(force = false): { ok: boolean; error?: string } {
  const s = store();
  if (s.state === 'signing-in' || s.state === 'fetching') return { ok: true };

  /*
   * Stop before issuing a second key nobody asked for.
   *
   * The hosted API has no way to read an existing key back — `POST /api/keys`
   * only ever mints a new one — so every run of this flow would leave another
   * key behind in their dashboard, and a mis-click would be indistinguishable
   * from a deliberate re-key. When one is already saved the decision goes back
   * to the person: keep it, paste a different one, or say plainly that a new
   * one is wanted.
   */
  if (!force && loadOpenbotConfig().intelligence.apiKey) {
    s.state = 'warning';
    s.phase = 'Already connected';
    s.authUrl = null;
    s.needsProject = false;
    s.keyAlreadySet = true;
    s.error = 'This deployment already has a project key saved. Issuing another would add a second key to your CopilotKit dashboard, and there is no way to read the existing one back.';
    return { ok: true };
  }

  s.state = 'signing-in';
  s.authUrl = null;
  s.phase = 'Checking whether you are already signed in';
  s.error = null;
  s.gotApiKey = false;
  s.gotLicense = false;
  s.needsProject = false;
  s.keyAlreadySet = false;
  s.log = [];

  void (async () => {
    try {
      if (!(await copilotkitLoggedIn())) {
        s.phase = 'Opening CopilotKit sign-in';
        // `--json` makes the CLI publish the URL instead of opening a browser
        // itself, which is the whole reason this can be driven from a window.
        const login = await runCli(s, `${CLI} login --json`, LOGIN_TIMEOUT_MS, (line) => {
          if (!line.trim().startsWith('{')) return;
          try {
            const event = JSON.parse(line) as { type?: string; url?: string };
            if (event.type === 'authentication_url' && typeof event.url === 'string') {
              s.authUrl = event.url;
              s.phase = 'Waiting for you to finish signing in';
            }
          } catch {
            // Not every line is JSON; the ones that matter are.
          }
        });
        if (login.timedOut) throw new Error('Sign-in was not finished in time. Start it again when you are ready.');
        if (login.code !== 0) throw new Error('Sign-in did not complete.');
      }

      s.state = 'fetching';
      s.authUrl = null;
      s.phase = 'Getting your licence';
      const licence = await runCli(s, `${CLI} license --print`, KEY_TIMEOUT_MS);
      const licenseToken = findLicense(licence.output);

      if (licenseToken) {
        saveOpenbotConfig({ intelligence: { licenseToken } });
        s.gotLicense = true;
      }

      s.phase = 'Looking for your projects';
      // NOT `project select`: that one refuses to run without a terminal, so
      // there is nothing to read. The same hosted API it would have used is
      // reachable from here, and the picker becomes part of this window.
      const projects = await listCopilotkitProjects();

      if (projects.length === 1) {
        s.phase = 'Getting your project key';
        await useCopilotkitProject(projects[0].id);
      } else {
        // Nothing is chosen on somebody's behalf when there is a choice to
        // make, and an account with no project yet needs a name for one.
        s.needsProject = true;
        s.state = 'error';
        s.phase = 'Almost there';
        s.error = projects.length === 0
          ? 'Signed in. You have no CopilotKit project yet — name one below and this will finish the rest.'
          : 'Signed in. Pick which project this deployment should use.';
        return;
      }

      if (!licenseToken) {
        throw new Error('Got the project key, but not the licence. Paste the licence token below.');
      }

      s.state = 'success';
      s.phase = 'Connected';
    } catch (error) {
      s.state = 'error';
      s.phase = 'Could not finish';
      s.error = error instanceof Error ? error.message : 'Could not connect to CopilotKit';
    }
  })();

  return { ok: true };
}

/** Stop waiting. Anything already saved stays saved. */
export function cancelCopilotkitConnect(): void {
  const s = store();
  s.proc?.kill('SIGTERM');
  s.proc = undefined;
  if (s.state === 'signing-in' || s.state === 'fetching') {
    s.state = 'idle';
    s.phase = 'Cancelled';
    s.authUrl = null;
  }
}


// ── Projects, without the interactive picker ───────────────────────────────
//
// `copilotkit project select` refuses to run at all without a TTY ("must be
// run in an interactive terminal"), so there is no output to scrape and no
// flag that changes it. The picker is the only thing missing though — the CLI
// reaches the same hosted API underneath, and that API is plain HTTP:
//
//   POST {ops}/api/cli/auth/product-credential   exchange the CLI session
//   GET  {app}/api/projects                      list
//   POST {app}/api/projects      {name}          create
//   POST {app}/api/keys          {project_id}    issue the cpk-... key
//
// So the list and the "create one" step move into this window, and nobody has
// to leave it. The CLI still owns signing in; this only borrows the session it
// already stored.

const OPS_API_URL = process.env.COPILOTKIT_OPS_API_URL || 'https://api.operations.copilotkit.ai';
const APP_API_URL = process.env.COPILOTKIT_APP_API_URL || 'https://api.intelligence.copilotkit.ai';

export interface CopilotkitProject {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

/**
 * The session `copilotkit login` stored, read from the CLI's own config.
 *
 * Written by the `conf` package, so the location is per-platform. Read rather
 * than re-implemented: re-doing the browser handshake here would be a second
 * way to sign in, that could disagree with `whoami`.
 */
function cliToken(): string {
  const dirs = process.platform === 'darwin'
    ? [path.join(os.homedir(), 'Library', 'Preferences', 'copilotkit-auth-nodejs')]
    : [
      path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'copilotkit-auth-nodejs'),
    ];
  for (const dir of dirs) {
    const file = path.join(dir, 'config.json');
    if (!fs.existsSync(file)) continue;
    try {
      const token = (JSON.parse(fs.readFileSync(file, 'utf8')) as { cliToken?: unknown }).cliToken;
      if (typeof token === 'string' && token.length > 16) return token;
    } catch {
      // A corrupt store is the same as no store: sign in again.
    }
  }
  throw new Error('Not signed in to CopilotKit yet. Connect your account first.');
}

/** Short-lived credential the project API actually accepts. */
async function productToken(): Promise<string> {
  const response = await fetch(`${OPS_API_URL}/api/cli/auth/product-credential`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cliToken()}` },
  });
  if (!response.ok) {
    throw new Error(`CopilotKit refused the saved sign-in (${response.status}). Connect your account again.`);
  }
  const body = await response.json() as { productCredential?: { token?: unknown } };
  const token = body.productCredential?.token;
  if (typeof token !== 'string') throw new Error('CopilotKit did not return a usable credential.');
  return token;
}

async function appApi<T>(pathname: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${APP_API_URL}${pathname}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      authorization: `Bearer ${await productToken()}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`CopilotKit answered ${response.status} for ${pathname}.`);
  }
  return await response.json() as T;
}

export async function listCopilotkitProjects(): Promise<CopilotkitProject[]> {
  const body = await appApi<{ projects?: Array<Record<string, unknown>> }>('/api/projects');
  return (body.projects ?? []).map((project) => ({
    id: String(project.id),
    name: String(project.name ?? ''),
    slug: String(project.slug ?? ''),
    createdAt: String(project.createdAt ?? ''),
  }));
}

export async function createCopilotkitProject(name: string): Promise<CopilotkitProject> {
  const clean = name.trim();
  if (!clean) throw new Error('A project name is required.');
  const project = await appApi<Record<string, unknown>>('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ name: clean }),
  });
  return {
    id: String(project.id),
    name: String(project.name ?? clean),
    slug: String(project.slug ?? ''),
    createdAt: String(project.createdAt ?? ''),
  };
}

/**
 * Issue a runtime key for one project and keep it.
 *
 * Issues rather than looks up, because the hosted API has no way to read an
 * existing key back — only `POST /api/keys`, which is what the CLI does too.
 * Named for this app so it is identifiable in their dashboard next to keys
 * something else made.
 */
export async function useCopilotkitProject(projectId: string): Promise<void> {
  const id = Number(projectId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('That is not a usable project id.');
  const body = await appApi<{ key?: { token?: unknown } }>('/api/keys', {
    method: 'POST',
    body: JSON.stringify({ project_id: id, name: 'Cortex' }),
  });
  const token = body.key?.token;
  if (typeof token !== 'string' || !token) throw new Error('CopilotKit did not return a key for that project.');
  saveOpenbotConfig({ intelligence: { apiKey: token } });
  const s = store();
  s.gotApiKey = true;
  if (s.gotLicense) {
    s.state = 'success';
    s.phase = 'Connected';
    s.error = null;
  }
}

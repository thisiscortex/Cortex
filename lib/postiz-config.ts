import fs from 'fs';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import {
  POSTIZ_CONFIG_FILE,
  POSTIZ_COMPOSE_FILE,
  POSTIZ_DATA_DIR,
  POSTIZ_DIR,
  POSTIZ_ENV_FILE,
  POSTIZ_LOCAL_ENV_FILE,
} from './paths';
import { loadSettings } from './settings';
import { POSTIZ_PRODUCT_ID } from './appstore';
import { appendInstallLog } from './install-log';
import { postizRestartScript, postizShellInvocation } from './postiz-shell';
import { managedAppServicePorts } from './appstore/port-leases';

// Owner-only local configuration for the Postiz add-on. Holds the exposed port
// and the Postiz Public API key (Settings → Developers → Public API in the
// Postiz UI) used to authenticate the local MCP bridge. The key is a secret, so
// the config file is written 0600 and never echoed back to the client — only a
// `configured` boolean is surfaced.

// Fresh installs use the active product's production Store pool. Existing
// generated environments retain their recorded port instead of moving a live
// Compose stack without a rollback transaction.

function managedDefaultPort(): number {
  return managedAppServicePorts(POSTIZ_PRODUCT_ID, ['app']).app;
}

export interface PostizConfig {
  port: number;
  apiKey: string;
  /** Optional override for the local Postiz MCP endpoint; empty means derive from port. */
  mcpUrl: string;
}

export interface PostizConfigView {
  port: number;
  mcpUrl: string;
  openUrl: string;
  installed: boolean;
  apiKey: {
    configured: boolean;
    storage: 'owner-only-local-file';
  };
}

function defaultConfig(): PostizConfig {
  let port = managedDefaultPort();
  try {
    const match = fs.readFileSync(POSTIZ_ENV_FILE, 'utf8').match(/^POSTIZ_PORT=(\d+)$/m);
    const existing = Number(match?.[1]);
    if (Number.isInteger(existing) && existing > 0 && existing < 65536) port = existing;
  } catch { /* a fresh install has no generated environment yet */ }
  return { port, apiKey: '', mcpUrl: '' };
}

function ensureDataDir(): void {
  fs.mkdirSync(POSTIZ_DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(POSTIZ_DATA_DIR, 0o700); } catch {}
}

function normalizePort(value: unknown): number {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : managedDefaultPort();
}

function normalizeUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function loadPostizConfig(): PostizConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(POSTIZ_CONFIG_FILE, 'utf8'));
    return {
      port: normalizePort(raw?.port),
      apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
      mcpUrl: normalizeUrl(raw?.mcpUrl),
    };
  } catch {
    return defaultConfig();
  }
}

/** Local Postiz MCP endpoint the bridge connects to (bearer-authenticated). */
export function postizMcpUrl(config: PostizConfig = loadPostizConfig()): string {
  return config.mcpUrl || `http://127.0.0.1:${config.port}/api/mcp`;
}

/** Browser URL for the local Postiz web app. */
export function postizOpenUrl(config: PostizConfig = loadPostizConfig()): string {
  return `http://localhost:${config.port}`;
}

/** The stack is installed once its flag is set and the compose file is staged. */
export function postizInstalled(): boolean {
  return loadSettings().installedProducts[POSTIZ_PRODUCT_ID] === true
    && fs.existsSync(POSTIZ_COMPOSE_FILE);
}

export function getPostizConfigView(): PostizConfigView {
  const config = loadPostizConfig();
  return {
    port: config.port,
    mcpUrl: postizMcpUrl(config),
    openUrl: postizOpenUrl(config),
    installed: postizInstalled(),
    apiKey: {
      configured: config.apiKey.length > 0,
      storage: 'owner-only-local-file',
    },
  };
}

export function savePostizConfig(input: unknown): PostizConfigView {
  const current = loadPostizConfig();
  const record = (input && typeof input === 'object') ? input as Record<string, unknown> : {};

  const port = record.port === undefined ? current.port : normalizePort(record.port);
  const mcpUrl = record.mcpUrl === undefined ? current.mcpUrl : normalizeUrl(record.mcpUrl);

  const clearApiKey = record.clearApiKey === true;
  const suppliedKey = typeof record.apiKey === 'string' ? record.apiKey.trim() : '';
  if (suppliedKey && clearApiKey) {
    throw new Error('Replace or remove the Postiz API key in one action, not both.');
  }
  const apiKey = clearApiKey ? '' : (suppliedKey || current.apiKey);

  const config: PostizConfig = { port, apiKey, mcpUrl };
  ensureDataDir();
  fs.writeFileSync(POSTIZ_CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(POSTIZ_CONFIG_FILE, 0o600); } catch {}
  return getPostizConfigView();
}

// ── postiz.local.env (user-owned social provider credentials) ──────────────
// Values here override the managed postiz.env and survive Repair/reinstall.

const ENV_LINE_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

export function readPostizLocalEnv(): { exists: boolean; values: Record<string, string> } {
  let raw = '';
  let exists = false;
  try {
    raw = fs.readFileSync(POSTIZ_LOCAL_ENV_FILE, 'utf8');
    exists = true;
  } catch {
    /* not created yet */
  }
  const values: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(ENV_LINE_RE);
    if (m) values[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return { exists, values };
}

/** Rewrites matching `KEY=` lines in place (preserving comments/blank lines and
 *  unknown keys), appending any missing keys. Mirrors upsertCallbotEnvValues. */
export function upsertPostizLocalEnvValues(values: Record<string, string>): void {
  let raw = '';
  try { raw = fs.readFileSync(POSTIZ_LOCAL_ENV_FILE, 'utf8'); } catch { /* create fresh */ }
  const lines = raw ? raw.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(values));

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ENV_LINE_RE);
    if (m && remaining.has(m[1])) {
      lines[i] = `${m[1]}=${remaining.get(m[1])}`;
      remaining.delete(m[1]);
    }
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (remaining.size > 0) {
    if (lines.length) lines.push('');
    lines.push('# Added by Cortex');
    for (const [key, value] of remaining) lines.push(`${key}=${value}`);
  }

  fs.mkdirSync(POSTIZ_DIR, { recursive: true });
  const tmp = `${POSTIZ_LOCAL_ENV_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, lines.join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, POSTIZ_LOCAL_ENV_FILE);
  try { fs.chmodSync(POSTIZ_LOCAL_ENV_FILE, 0o600); } catch {}
}

function readManagedEnvValue(key: string): string {
  try {
    for (const line of fs.readFileSync(POSTIZ_ENV_FILE, 'utf8').split(/\r?\n/)) {
      const m = line.match(new RegExp(`^${key}=(.*)$`));
      if (m) return m[1].trim();
    }
  } catch { /* not installed yet */ }
  return '';
}

// The Postiz org's Public API key is generated automatically at registration and
// lives in the local Postgres. Reading it lets the MCP bridge authenticate with
// zero user input — non-technical users never see or paste a key. Cached briefly
// because postizMcpSpawnSpec() runs on every turn.
let orgApiKeyCache: { value: string; at: number } | null = null;

// Windows only: Docker Desktop's installer adds its CLI directory to the
// machine PATH, but an already-running process (this one) keeps whatever
// PATH it inherited at launch — a Docker Desktop installed after Cortex
// started genuinely exists on disk but is invisible to a bare `docker` call
// here until Cortex restarts. Mirrors the same fallback in postiz-shell.ts's
// generated PowerShell.
const WINDOWS_DOCKER_CLI_FALLBACK = () => path.join(
  process.env.ProgramFiles || 'C:\\Program Files',
  'Docker', 'Docker', 'resources', 'bin', 'docker.exe',
);

export function postizOrgApiKey(): string {
  // Only look up a key for an actual install in this Cortex data dir — never
  // reach out to a container from an isolated/uninstalled context (e.g. tests).
  if (!fs.existsSync(POSTIZ_ENV_FILE)) return '';
  if (orgApiKeyCache && Date.now() - orgApiKeyCache.at < 60_000) return orgApiKeyCache.value;
  let value = '';
  try {
    const user = readManagedEnvValue('POSTIZ_DB_USER') || 'postiz-user';
    const db = readManagedEnvValue('POSTIZ_DB_NAME') || 'postiz-db-local';
    const psqlArgs = [
      'exec', 'cortex-postiz-postgres',
      'psql', '-U', user, '-d', db, '-t', '-A', '-c',
      'SELECT "apiKey" FROM "Organization" WHERE "apiKey" IS NOT NULL LIMIT 1;',
    ];
    const execOptions: { encoding: 'utf8'; timeout: number; windowsHide: boolean; stdio: ['ignore', 'pipe', 'ignore'] } = {
      encoding: 'utf8', timeout: 6000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    };
    let out: string;
    try {
      out = execFileSync('docker', psqlArgs, execOptions).trim();
    } catch (error) {
      const fallback = WINDOWS_DOCKER_CLI_FALLBACK();
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException)?.code === 'ENOENT' && fs.existsSync(fallback)) {
        out = execFileSync(fallback, psqlArgs, execOptions).trim();
      } else {
        throw error;
      }
    }
    if (/^[A-Za-z0-9_-]{16,}$/.test(out)) value = out;
  } catch { /* stack down or not registered yet → no key */ }
  orgApiKeyCache = { value, at: Date.now() };
  return value;
}

/** Recreate the stack so env changes take effect (`docker compose up -d`). */
export function restartPostizStack(): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    if (!fs.existsSync(POSTIZ_COMPOSE_FILE)) {
      resolve({ ok: false, error: 'Postiz is not installed.' });
      return;
    }
    appendInstallLog(POSTIZ_PRODUCT_ID, 'restart', 'started');
    const { command, args } = postizShellInvocation(postizRestartScript());
    const child = spawn(command, args, {
      cwd: POSTIZ_DIR,
      env: { ...process.env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      appendInstallLog(POSTIZ_PRODUCT_ID, 'restart', `failed to start: ${err.message}`);
      resolve({ ok: false, error: err.message });
    });
    child.on('close', (code) => {
      if (code === 0) {
        appendInstallLog(POSTIZ_PRODUCT_ID, 'restart', 'succeeded');
        resolve({ ok: true });
      } else {
        const error = stderr.trim().slice(-500) || `restart exited with code ${code}`;
        appendInstallLog(POSTIZ_PRODUCT_ID, 'restart', `failed: ${error}`);
        resolve({ ok: false, error });
      }
    });
  });
}

/**
 * Secret-free Claude sign-in diagnostics, appended to the same
 * `claude-auth-diagnostics.log` the installer writes in the app data directory.
 *
 * Exists to diagnose stored Claude logins being cleared (see
 * lib/claude-login-refresh.ts). Tokens are reduced to length plus an 8-hex
 * SHA-256 fingerprint; process lines keep executables and flag names only,
 * never flag values, prompts or other arguments. Every write is best-effort.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { claudeCredentialLocation, readClaudeOAuthCredential } from './claude-oauth';
import { CORTEX_DATA_DIR } from './paths';

const run = promisify(execFile);
const LOG_MAX_BYTES = 2 * 1024 * 1024;
const DEBUG_LOGS_KEPT = 10;
const WATCH_INTERVAL_MS = Number(process.env.CORTEX_CLAUDE_AUTH_WATCH_MS) || 30_000;
const REFRESH_LOCK_POLL_MS = Number(process.env.CORTEX_CLAUDE_AUTH_LOCK_POLL_MS) || 200;
/** The CLI renews at start with 5 minutes or less left; above that a lock holder only checked. */
const CLI_RENEWAL_WINDOW_MS = 5 * 60 * 1000;

export const CLAUDE_AUTH_DIAGNOSTICS_LOG = path.join(CORTEX_DATA_DIR, 'claude-auth-diagnostics.log');
export const CLAUDE_AUTH_DEBUG_DIR = path.join(CORTEX_DATA_DIR, 'claude-auth-debug');

// Only servers the app launched write: Electron always passes CORTEX_DATA_DIR,
// verifiers and ad-hoc scripts do not, so they never touch a user's data dir.
const enabled = () => process.env.CORTEX_CLAUDE_AUTH_DIAG !== '0' && !!process.env.CORTEX_DATA_DIR;

export function logClaudeAuthEvent(event: string, details: Record<string, unknown> = {}, extraLines: string[] = []): void {
  if (!enabled()) return;
  try {
    fs.mkdirSync(path.dirname(CLAUDE_AUTH_DIAGNOSTICS_LOG), { recursive: true });
    try {
      if (fs.statSync(CLAUDE_AUTH_DIAGNOSTICS_LOG).size > LOG_MAX_BYTES) {
        fs.renameSync(CLAUDE_AUTH_DIAGNOSTICS_LOG, `${CLAUDE_AUTH_DIAGNOSTICS_LOG}.1`);
      }
    } catch { /* first write */ }
    const header = `\n=== [${new Date().toISOString()}] app pid ${process.pid}: ${event} ${JSON.stringify(details)} ===\n`;
    // One append per event so the installer's entries never interleave with it.
    fs.appendFileSync(CLAUDE_AUTH_DIAGNOSTICS_LOG, header + extraLines.map((line) => `${line}\n`).join(''), { mode: 0o600 });
  } catch { /* diagnostics must never affect Claude work */ }
}

const fingerprint = (value: unknown) => typeof value === 'string' && value
  ? `${value.length}/${createHash('sha256').update(value).digest('hex').slice(0, 8)}`
  : 'absent';

export interface ClaudeCredentialShape {
  /** present = usable tokens; cleared = the CLI emptied them (invalid_grant); missing = no stored login. */
  state: 'present' | 'cleared' | 'missing' | 'unreadable';
  access: string;
  refresh: string;
  expiresAt: number | null;
}

type CredentialLocation = ReturnType<typeof claudeCredentialLocation>;

async function readStoredCredentialJson(location: CredentialLocation = claudeCredentialLocation()): Promise<string | null> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await run('security', ['find-generic-password', '-s', location.service, '-w'], { timeout: 3000, maxBuffer: 1024 * 1024 });
      return stdout;
    } catch (error) {
      // 44: no such item. Anything else (locked, denied) falls through to the file.
      if ((error as { code?: number })?.code !== 44) {
        try { return fs.readFileSync(location.file, 'utf8'); } catch { throw error; }
      }
    }
  }
  try { return fs.readFileSync(location.file, 'utf8'); } catch { return null; }
}

export async function readClaudeCredentialShape(location: CredentialLocation = claudeCredentialLocation()): Promise<ClaudeCredentialShape> {
  let raw: string | null;
  try { raw = await readStoredCredentialJson(location); } catch { return { state: 'unreadable', access: 'absent', refresh: 'absent', expiresAt: null }; }
  if (raw === null) return { state: 'missing', access: 'absent', refresh: 'absent', expiresAt: null };
  try {
    const oauth = JSON.parse(raw)?.claudeAiOauth || {};
    const expiresAt = typeof oauth.expiresAt === 'number' ? oauth.expiresAt : null;
    const usable = !!oauth.accessToken && !!oauth.refreshToken;
    return {
      state: usable ? 'present' : oauth.refreshToken === '' || expiresAt === 0 ? 'cleared' : 'missing',
      access: fingerprint(oauth.accessToken),
      refresh: fingerprint(oauth.refreshToken),
      expiresAt,
    };
  } catch {
    return { state: 'unreadable', access: 'absent', refresh: 'absent', expiresAt: null };
  }
}

/** In-memory only: the refresh token of a stored login, to ask the server about it if a CLI clears the login. */
export async function readStoredRefreshToken(location: CredentialLocation = claudeCredentialLocation()): Promise<string | null> {
  try {
    const token = JSON.parse(await readStoredCredentialJson(location) || '{}')?.claudeAiOauth?.refreshToken;
    return typeof token === 'string' && token ? token : null;
  } catch { return null; }
}

export function describeCredential(shape: ClaudeCredentialShape, now = Date.now()) {
  return {
    state: shape.state,
    access: shape.access,
    refresh: shape.refresh,
    expiresInMin: shape.expiresAt ? Math.round((shape.expiresAt - now) / 60_000) : null,
  };
}

// Flag names (values dropped) and the few subcommands that matter; stops at `--`.
const SUBCOMMANDS = new Set(['auth', 'status', 'login', 'logout', 'mcp', 'update', 'doctor', 'setup-token', '/config']);
export function claudeArgumentSummary(args: string): string {
  const kept: string[] = [];
  for (const token of args.split(/\s+/).slice(1)) {
    if (token === '--') break;
    if (token.startsWith('-')) kept.push(token.replace(/=.*$/, ''));
    else if (SUBCOMMANDS.has(token)) kept.push(token);
  }
  return kept.join(' ');
}

/**
 * Claude CLI processes with their parent chain; executables and flag names only.
 * With `pids`, exactly those processes whatever their executable.
 */
export async function claudeProcessSnapshot(pids?: number[]): Promise<string[]> {
  if (process.platform === 'win32') return ['  (process snapshot unavailable on Windows)'];
  try {
    const [{ stdout: comms }, { stdout: argv }] = await Promise.all([
      run('ps', ['-axo', 'pid=,ppid=,pgid=,etime=,comm='], { timeout: 3000, maxBuffer: 8 * 1024 * 1024 }),
      run('ps', ['-axo', 'pid=,args='], { timeout: 3000, maxBuffer: 8 * 1024 * 1024 }),
    ]);
    const rows = new Map<string, { ppid: string; pgid: string; etime: string; comm: string }>();
    for (const line of comms.split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
      if (match) rows.set(match[1], { ppid: match[2], pgid: match[3], etime: match[4], comm: match[5].trim() });
    }
    const args = new Map<string, string>();
    for (const line of argv.split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(.+)$/);
      if (match) args.set(match[1], match[2]);
    }
    const isClaude = (comm: string) => /(^|\/)claude$/i.test(comm) || /\/claude\/versions\/[^/]+$/.test(comm);
    const name = (pid: string) => rows.get(pid)?.comm.split('/').slice(-3).join('/') || '?';
    const lines: string[] = [];
    const wanted = pids ? new Set(pids.map(String)) : null;
    for (const [pid, row] of rows) {
      if (wanted ? !wanted.has(pid) : !isClaude(row.comm)) continue;
      const parent = rows.get(row.ppid);
      lines.push(`  pid=${pid} ppid=${row.ppid} pgid=${row.pgid} age=${row.etime} exe=${row.comm} flags=[${claudeArgumentSummary(args.get(pid) || '')}]`
        + ` parent=${name(row.ppid)} grandparent=${parent ? name(parent.ppid) : '?'}`);
    }
    return lines.length ? lines.slice(0, 60) : [wanted ? '  (process already exited)' : '  (no Claude CLI processes)'];
  } catch {
    return ['  (process snapshot unavailable)'];
  }
}

/** A fresh debug-log path for one CLI run; keeps the newest few. */
export function claudeAuthDebugFile(label: string): string | null {
  if (!enabled()) return null;
  try {
    fs.mkdirSync(CLAUDE_AUTH_DEBUG_DIR, { recursive: true, mode: 0o700 });
    const old = fs.readdirSync(CLAUDE_AUTH_DEBUG_DIR).filter((file) => file.endsWith('.log')).sort();
    for (const file of old.slice(0, Math.max(0, old.length - (DEBUG_LOGS_KEPT - 1)))) {
      fs.rmSync(path.join(CLAUDE_AUTH_DEBUG_DIR, file), { force: true });
    }
    return path.join(CLAUDE_AUTH_DEBUG_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.log`);
  } catch {
    return null;
  }
}


/** The login every other Claude tool shares (terminal CLI, Claude Desktop, IDEs). */
function sharedCredentialLocation(): CredentialLocation {
  return claudeCredentialLocation({ CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR });
}

/** Keychain creation/modification times (or the file's mtime): when a store was last written, not by whom. */
async function credentialWriteTimes(location: CredentialLocation): Promise<{ created?: string; modified?: string }> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await run('security', ['find-generic-password', '-s', location.service], { timeout: 3000, maxBuffer: 1024 * 1024 });
      const field = (name: string) => stdout.match(new RegExp(`"${name}"<timedate>=0x[0-9A-F]+\\s+"(\\d{14})Z`))?.[1];
      const iso = (value?: string) => value && `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}Z`;
      return { created: iso(field('cdat')), modified: iso(field('mdat')) };
    } catch { /* absent or locked: fall through to the file */ }
  }
  try { return { modified: fs.statSync(location.file).mtime.toISOString() }; } catch { return {}; }
}

export interface ClaudeLoginStores {
  /** The login Cortex's own CLIs use. */
  app: Record<string, unknown>;
  /** The login shared with other tools; null when Cortex's store is the shared one. */
  shared: Record<string, unknown> | null;
}

/** Both stores side by side, so every event can be read against the other. Secret-free. */
export async function describeClaudeLoginStores(): Promise<ClaudeLoginStores> {
  const appLocation = claudeCredentialLocation();
  const sharedLocation = sharedCredentialLocation();
  const one = async (location: CredentialLocation) => ({
    ...describeCredential(await readClaudeCredentialShape(location)), ...(await credentialWriteTimes(location)),
  });
  const isolated = appLocation.service !== sharedLocation.service;
  const [app, shared] = await Promise.all([one(appLocation), isolated ? one(sharedLocation) : Promise.resolve(null)]);
  return { app: { service: appLocation.service, ...app }, shared: shared && { service: sharedLocation.service, ...shared } };
}

/** The lines of a CLI debug log that explain a refresh outcome; tokens are redacted. */
export function claudeAuthDebugExcerpt(file: string | null, limit = 30): string[] {
  if (!file) return [];
  try {
    const wanted = /oauth|refresh|token|credential|keychain|secure.?storage|\b(?:400|401|403|429|5\d\d)\b|invalid|revoked|expired|login/i;
    return fs.readFileSync(file, 'utf8').split('\n').filter((line) => wanted.test(line)).slice(0, limit)
      .map((line) => `  debug: ${line.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[token]').slice(0, 300)}`);
  } catch { return []; }
}

const OAUTH_TOKEN_URL = 'https://platform.claude.com/v1/oauth/token';
// The Claude Code CLI's public OAuth client id (it is sent in every refresh and login).
const OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';

/**
 * The CLI logs only "status code 400" when a refresh is rejected. After it has
 * cleared a login, the refresh token it sent is dead, so sending that same token
 * once more costs nothing and returns the server's own reason (invalid_grant,
 * revoked, rate limit...). Only the error fields and request id are kept, never
 * a token. CORTEX_CLAUDE_AUTH_REPLAY=0 turns it off.
 */
export async function explainRejectedRefresh(refreshToken: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!enabled() || process.env.CORTEX_CLAUDE_AUTH_REPLAY === '0' || !refreshToken) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const clean = (value: unknown) => typeof value === 'string' ? value.replace(/sk-ant-[A-Za-z0-9_-]+/g, '[token]').slice(0, 240) : undefined;
  try {
    const res = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'Cortex auth diagnostics' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: OAUTH_CLIENT_ID }),
      signal: controller.signal,
    });
    const body = await res.json().catch(() => null) as Record<string, unknown> | null;
    const error = body?.error as Record<string, unknown> | string | undefined;
    return {
      status: res.status,
      requestId: res.headers.get('request-id') || res.headers.get('x-request-id') || undefined,
      retryAfter: res.headers.get('retry-after') || undefined,
      errorType: clean(typeof error === 'object' ? error?.type : error),
      errorMessage: clean(typeof error === 'object' ? error?.message : body?.error_description),
      // A 200 would mean the CLI cleared a login the server still accepts.
      accepted: res.ok || undefined,
    };
  } catch (error) {
    return { status: error instanceof Error ? error.name : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

const USAGE_PROBE_URL = 'https://api.anthropic.com/api/oauth/usage';
const PROBE_INTERVAL_MS = Number(process.env.CORTEX_CLAUDE_AUTH_PROBE_MS) || 5 * 60_000;
const HEARTBEAT_INTERVAL_MS = Number(process.env.CORTEX_CLAUDE_AUTH_HEARTBEAT_MS) || 15 * 60_000;

/**
 * Asks the server whether the stored access token is still accepted (the
 * endpoint Cortex already reads quota from). A 401 while the token has not
 * expired means the grant was revoked server-side, and the probe time bounds
 * when. The refresh token is never sent, so this cannot rotate or lose it.
 */
async function probeStoredAccessToken(): Promise<{ status: number | string; expiresInMin: number | null } | null> {
  if (process.env.CORTEX_CLAUDE_AUTH_PROBE === '0') return null;
  const credential = await readClaudeOAuthCredential().catch(() => null);
  if (!credential || credential.source !== 'stored' || !credential.token) return null;
  const expiresInMin = credential.expiresAt ? Math.round((credential.expiresAt - Date.now()) / 60_000) : null;
  if (expiresInMin !== null && expiresInMin < 2) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(USAGE_PROBE_URL, {
      headers: { accept: 'application/json', authorization: `Bearer ${credential.token}`, 'user-agent': 'Cortex auth diagnostics' },
      signal: controller.signal,
    });
    return { status: res.status, expiresInMin };
  } catch (error) {
    return { status: error instanceof Error ? error.name : 'error', expiresInMin };
  } finally {
    clearTimeout(timer);
  }
}

const watcher = globalThis as typeof globalThis & {
  __cortexClaudeAuthWatcher?: NodeJS.Timeout;
  __cortexClaudeAuthHeartbeat?: NodeJS.Timeout;
  __cortexClaudeAuthProbe?: NodeJS.Timeout;
  __cortexClaudeRefreshTracer?: NodeJS.Timeout;
};

/**
 * Every Claude CLI that renews the login holds `.oauth_refresh.lock` in its
 * config directory and records its pid in `.oauth_refresh.lock.owner`. Logging
 * each holder, and whether the stored login rotated when it let go, names the
 * process that refreshed without saving (the rotated grant is then lost and
 * the next CLI clears the login), whichever app started it.
 */
function startRefreshLockTracer(): NodeJS.Timeout {
  const dir = path.dirname(claudeCredentialLocation().file);
  const lockPath = path.join(dir, '.oauth_refresh.lock');
  const ownerPath = path.join(dir, '.oauth_refresh.lock.owner');
  type Holder = { key: string; pid: number; started: number; before: ClaudeCredentialShape; process: string[] };
  let active: Holder | null = null;
  let busy = false;
  const finish = async (holder: Holder) => {
    const after = await readClaudeCredentialShape();
    const rotated = after.state === 'present' && after.refresh !== holder.before.refresh;
    const neededRenewal = holder.before.state !== 'present'
      || holder.before.expiresAt === null || holder.before.expiresAt - holder.started <= CLI_RENEWAL_WINDOW_MS;
    // A holder that found a valid login only checked it; nothing to report.
    if (!rotated && !neededRenewal && after.state === 'present') return;
    const event = rotated ? 'Claude CLI refreshed the login'
      : after.state === 'cleared' ? 'Claude login CLEARED while a CLI held the refresh lock'
        : 'Claude CLI held the refresh lock but saved NO new login (rotation lost?)';
    logClaudeAuthEvent(event, {
      pid: holder.pid, heldMs: Date.now() - holder.started,
      before: describeCredential(holder.before, holder.started), after: describeCredential(after),
      stores: await describeClaudeLoginStores(),
    }, holder.process);
  };
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      let owner: { pid?: unknown; lockBirthtimeMs?: unknown } | null = null;
      if (fs.existsSync(lockPath)) {
        try { owner = JSON.parse(fs.readFileSync(ownerPath, 'utf8')); } catch { owner = null; }
      }
      const pid = typeof owner?.pid === 'number' ? owner.pid : null;
      const key = pid ? `${pid}:${String(owner?.lockBirthtimeMs)}` : null;
      if (key && key !== active?.key) {
        if (active) await finish(active);
        const [before, process] = await Promise.all([readClaudeCredentialShape(), claudeProcessSnapshot([pid!])]);
        active = { key, pid: pid!, started: Date.now(), before, process };
      } else if (!key && active) {
        const holder = active;
        active = null;
        await finish(holder);
      }
    } catch { /* diagnostics must never affect Claude work */ } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, REFRESH_LOCK_POLL_MS);
  timer.unref?.();
  return timer;
}

/** Logs every change of the stored login while the server runs, with the CLIs alive at that moment. */
export function startClaudeAuthWatcher(): void {
  if (!enabled() || watcher.__cortexClaudeAuthWatcher) return;
  let last: string | null = null;
  let lastShared: string | null = null;
  let lastWindowProcesses: string | null = null;
  // The newest refresh token seen per store, so a login a CLI clears can be explained by the server.
  const lastSeen: Record<string, { token: string; at: number }> = {};
  const remember = async (name: 'app' | 'shared', location: CredentialLocation, state: string) => {
    if (state !== 'present') return;
    const token = await readStoredRefreshToken(location);
    if (token) lastSeen[name] = { token, at: Date.now() };
  };
  const replayLastSeen = async (name: 'app' | 'shared') => {
    const seen = lastSeen[name];
    delete lastSeen[name];
    const reply = await explainRejectedRefresh(seen?.token);
    // The CLI may have rotated the token after the last look; say how old the one replayed is.
    return reply && { ...reply, tokenSeenSecAgo: Math.round((Date.now() - seen!.at) / 1000) };
  };
  const check = async () => {
    const shape = await readClaudeCredentialShape();
    const key = `${shape.state}|${shape.access}|${shape.refresh}`;
    if (last !== null && key !== last) {
      const serverReply = shape.state === 'cleared' ? await replayLastSeen('app') : undefined;
      logClaudeAuthEvent(`stored Claude login changed (${shape.state})`,
        { was: last, now: describeCredential(shape), stores: await describeClaudeLoginStores(), ...(serverReply ? { serverReply } : {}) }, await claudeProcessSnapshot());
    } else if (last === null) {
      logClaudeAuthEvent('Claude login watcher started', { ...describeCredential(shape), stores: await describeClaudeLoginStores() });
    }
    last = key;
    await remember('app', claudeCredentialLocation(), shape.state);
    // The shared login is not Cortex's, but it is the prime suspect when Cortex's
    // grant dies untouched: record each time another tool rotates or replaces it.
    if (claudeCredentialLocation().service !== sharedCredentialLocation().service) {
      const shared = await readClaudeCredentialShape(sharedCredentialLocation());
      const sharedKey = `${shared.state}|${shared.access}|${shared.refresh}`;
      if (lastShared !== null && sharedKey !== lastShared) {
        const serverReply = shared.state === 'cleared' ? await replayLastSeen('shared') : undefined;
        logClaudeAuthEvent(`shared Claude login changed (${shared.state})`,
          { was: lastShared, now: describeCredential(shared), stores: await describeClaudeLoginStores(), ...(serverReply ? { serverReply } : {}) }, await claudeProcessSnapshot());
      }
      lastShared = sharedKey;
      await remember('shared', sharedCredentialLocation(), shared.state);
    }
    // Between expiry (minus the CLI's renewal window) and the next rotation, any
    // process that refreshes and loses the reply kills the login. Record every
    // Claude process alive in that window, even ones that bypass the refresh lock.
    const inRenewalWindow = shape.state === 'present' && shape.expiresAt !== null
      && shape.expiresAt - Date.now() <= CLI_RENEWAL_WINDOW_MS;
    if (!inRenewalWindow) { lastWindowProcesses = null; return; }
    const processes = await claudeProcessSnapshot();
    const identity = processes.map((line) => line.replace(/ age=\S+/, '')).sort().join('\n');
    if (identity === lastWindowProcesses) return;
    lastWindowProcesses = identity;
    logClaudeAuthEvent('Claude processes alive while the stored login awaits renewal', describeCredential(shape), processes);
  };
  void check();
  watcher.__cortexClaudeAuthWatcher = setInterval(() => { void check(); }, WATCH_INTERVAL_MS);
  watcher.__cortexClaudeAuthWatcher.unref?.();
  watcher.__cortexClaudeRefreshTracer = startRefreshLockTracer();

  // A periodic line makes the quiet stretches readable: both stores, and which Claude
  // processes were alive, even when nothing changed.
  const heartbeat = async () => logClaudeAuthEvent('Claude login heartbeat',
    { stores: await describeClaudeLoginStores() }, await claudeProcessSnapshot());
  watcher.__cortexClaudeAuthHeartbeat = setInterval(() => { void heartbeat(); }, HEARTBEAT_INTERVAL_MS);
  watcher.__cortexClaudeAuthHeartbeat.unref?.();

  // Server-side validity of the access token, logged when it changes and on every non-200.
  let lastProbe: string | null = null;
  const probe = async () => {
    const result = await probeStoredAccessToken();
    if (!result) return;
    const outcome = String(result.status);
    if (outcome === lastProbe && outcome === '200') return;
    lastProbe = outcome;
    logClaudeAuthEvent(outcome === '200' ? 'Claude access token accepted by the server'
      : result.status === 401 && (result.expiresInMin ?? 0) > 0 ? 'Claude access token REJECTED by the server before it expired (grant revoked?)'
        : `Claude access token probe returned ${outcome}`,
    { ...result, stores: await describeClaudeLoginStores() }, outcome === '200' ? [] : await claudeProcessSnapshot());
  };
  void probe();
  watcher.__cortexClaudeAuthProbe = setInterval(() => { void probe(); }, PROBE_INTERVAL_MS);
  watcher.__cortexClaudeAuthProbe.unref?.();
}

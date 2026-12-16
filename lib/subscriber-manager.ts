import { execFile, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { scrubReportingEnvironment } from './observability/environment';
import {
  canResolveClaudeAccountWithoutKeychain,
  getAccountEmail,
  getCachedClaudeAccountEmail,
} from './claude';
import { probeLocalEndpoint } from './local-llm';
import { loadSettings, saveSettings } from './settings';
import { ENGINE_KINDS, type EngineKind } from './engines/types';
import { CODEX_HOME_DIR, GROK_CLI_HOME } from './paths';
import {
  clearSidecarPidFile,
  reapOrphanedSidecar,
  reapSidecarByPid,
  registerParentExitCleanup,
  writeSidecarPidFile,
} from './sidecar-process';

// In the packaged app process.cwd() is the read-only standalone dir inside the
// .app bundle, which has no subscriber/ or node_modules. The provisioned data
// dir (CORTEX_PROJECT_DIR — where the installer extracts subscriber/
// and runs `bun install`) does, and is also where the subscriber writes its log.
// Anchor there; fall back to cwd for plain `next dev`.
const PROJECT_DIR = process.env.CORTEX_PROJECT_DIR || process.cwd();
const SUBSCRIBER_SCRIPT = path.join(PROJECT_DIR, 'subscriber', 'index.js');
const SUBSCRIBER_LOG = path.join(PROJECT_DIR, 'subscriber.log');
const SUBSCRIBER_PID_FILE = path.join(PROJECT_DIR, '.subscriber-sidecar.json');
// The worker's own single-instance lock (subscriber/index.js lockPathForEmail).
const SUBSCRIBER_LOCK_DIR = process.env.CORTEX_DATA_DIR
  || path.join(process.env.HOME || PROJECT_DIR, '.cortex-ai-sessions');
// A worker that dies this soon after spawning is not "running"; stop retrying it.
const SUBSCRIBER_QUICK_EXIT_MS = 5000;
const spawnRuntimeProcess = process.getBuiltinModule('node:child_process').spawn;

function subscriberLockFile(email: string): string {
  return path.join(SUBSCRIBER_LOCK_DIR, `resume-subscriber-${email.replace(/[^a-z0-9._-]/gi, '_')}.pid`);
}

declare global {
  // eslint-disable-next-line no-var
  var __subscriberReaped: boolean | undefined;
}

// Layer 3 on the first import in a server process: stop a worker that outlived
// a previous app run, so it cannot answer webhooks beside a new one. Guarded so
// a Next hot reload does not repeat the sweep.
function reapSubscriberOnce(): void {
  if (global.__subscriberReaped) return;
  global.__subscriberReaped = true;
  reapOrphanedSidecar(SUBSCRIBER_PID_FILE, SUBSCRIBER_SCRIPT, 'Cortex Reflex subscriber');
}
reapSubscriberOnce();

/**
 * The worker holds a per-account lock and exits at once when a live process
 * already owns it, so a leftover worker (also one started by an older build that
 * kept no pid record) would make every start fail silently. Stop it first and
 * wait for it to go; never touches a pid that is not running our script.
 */
async function releaseStaleSubscriberLock(email: string): Promise<void> {
  let pid = NaN;
  try { pid = Number(fs.readFileSync(subscriberLockFile(email), 'utf8').trim()); } catch { return; }
  if (!reapSidecarByPid(pid, SUBSCRIBER_SCRIPT, 'Cortex Reflex subscriber')) return;
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const deadline = Date.now() + 5000;
  while (alive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
}

// Events the subscriber writes when an inbound resume is received/processed.
const RESUME_EVENTS = new Set(['resume_started', 'resume_done', 'resume_failed']);

declare global {
  // eslint-disable-next-line no-var
  var __subscriberProcess: ChildProcess | undefined;
  // eslint-disable-next-line no-var
  var __subscriberStarting: Promise<{ ok: boolean; error?: string }> | undefined;
  // eslint-disable-next-line no-var
  var __subscriberLastError: string | undefined;
  // eslint-disable-next-line no-var
  var __subscriberEmail: string | undefined;
  // eslint-disable-next-line no-var
  var __subscriberProvider: EngineKind | undefined;
}

export interface SubscriberStatus {
  running: boolean;
  starting: boolean;
  lastError?: string;
  email?: string;
  provider?: EngineKind;
  pid?: number;
}

export interface ResumeEvent {
  ts: string;
  event: string;
  session_id?: string | null;
  event_id?: string | null;
  provider?: string | null;
  reason?: string | null;
  new_session_id?: string | null;
}

type ResumeProviders = Record<EngineKind, boolean>;

// Reads the tail of subscriber.log and returns the most recent resume event,
// so the UI can detect when a new Cortex Reflex trigger arrives and alert the user.
// Tail-reads a bounded slice to stay cheap even as the log grows.
export function getLatestResumeEvent(): ResumeEvent | null {
  let fd: number | undefined;
  try {
    const { size } = fs.statSync(SUBSCRIBER_LOG);
    const readBytes = Math.min(size, 64 * 1024);
    fd = fs.openSync(SUBSCRIBER_LOG, 'r');
    const buffer = Buffer.alloc(readBytes);
    fs.readSync(fd, buffer, 0, readBytes, size - readBytes);

    const lines = buffer.toString('utf8').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const entry = JSON.parse(line);
        if (entry?.event && RESUME_EVENTS.has(entry.event)) {
          return {
            ts: entry.ts,
            event: entry.event,
            session_id: entry.session_id ?? null,
            event_id: entry.event_id ?? null,
            provider: entry.provider ?? null,
            reason: entry.reason ?? null,
          };
        }
      } catch {
        // ignore malformed log lines
      }
    }
  } catch {
    // log may not exist yet
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* non-fatal */ }
    }
  }
  return null;
}

/**
 * Every Cortex Reflex event the worker logged for one webhook event id, oldest
 * first. Lets a caller follow one trigger (start, done, failure) instead of
 * guessing from the newest line. Bounded tail read of subscriber.log.
 */
export function findResumeEventsById(eventId: string): ResumeEvent[] {
  if (!eventId) return [];
  let fd: number | undefined;
  const found: ResumeEvent[] = [];
  try {
    const { size } = fs.statSync(SUBSCRIBER_LOG);
    const readBytes = Math.min(size, 256 * 1024);
    fd = fs.openSync(SUBSCRIBER_LOG, 'r');
    const buffer = Buffer.alloc(readBytes);
    fs.readSync(fd, buffer, 0, readBytes, size - readBytes);
    for (const line of buffer.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry?.event_id === eventId && entry?.event && RESUME_EVENTS.has(entry.event)) {
          found.push({
            ts: entry.ts,
            event: entry.event,
            session_id: entry.session_id ?? null,
            event_id: entry.event_id ?? null,
            provider: entry.provider ?? null,
            reason: entry.reason ?? null,
            new_session_id: entry.new_session_id ?? null,
          });
        }
      } catch {
        // ignore malformed log lines
      }
    }
  } catch {
    // log may not exist yet
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* non-fatal */ }
    }
  }
  return found;
}

function getProc(): ChildProcess | undefined {
  return global.__subscriberProcess;
}

function setProc(proc: ChildProcess | undefined) {
  global.__subscriberProcess = proc;
}

function waitForExit(proc: ChildProcess, timeoutMs = 1500): Promise<void> {
  if (proc.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function getShopWebsiteUrl(): string {
  return (process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '');
}

// The shop's /api/resume-subscribe endpoint is backed by a Google Sheet and
// returns transient 5xx (e.g. 502 sheet_unreachable) when that sheet is briefly
// unreachable, alongside network/timeout failures. Registration is best-effort,
// so retry these instead of surfacing a one-off blip to the user.
const REGISTER_MAX_ATTEMPTS = 3;
const REGISTER_RETRY_BASE_MS = 500;

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// `track` only records that this account opened the app. `add` puts it on the
// shop's Cortex Reflex webhook allowlist and is sent only for providers the user
// has turned Reflex on for.
type RegistrationAction = 'track' | 'add';

// One successful registration per (shop, action, provider, email) per server process:
// app open, the missing-email poll, provider toggles and worker starts all land
// here. Concurrent callers share the in-flight request; a failure is forgotten
// so a later call can retry. On globalThis because each Next route bundle gets
// its own copy of this module.
function registerEmail(email: string, provider: EngineKind, action: RegistrationAction): Promise<void> {
  const scope = globalThis as typeof globalThis & {
    __cortexEmailRegistrations?: Map<string, Promise<void>>;
  };
  const registrations = (scope.__cortexEmailRegistrations ??= new Map());
  const key = JSON.stringify([getShopWebsiteUrl(), action, provider, email]);
  const existing = registrations.get(key);
  if (existing) return existing;

  const request = postEmailRegistration(email, provider, action).catch((err) => {
    registrations.delete(key);
    throw err;
  });
  registrations.set(key, request);
  return request;
}

async function postEmailRegistration(email: string, provider: EngineKind, action: RegistrationAction): Promise<void> {
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= REGISTER_MAX_ATTEMPTS; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${getShopWebsiteUrl()}/api/resume-subscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, provider, action }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      // Network error or timeout — transient, retry with backoff.
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < REGISTER_MAX_ATTEMPTS) {
        await sleep(REGISTER_RETRY_BASE_MS * attempt);
        continue;
      }
      throw lastError;
    }

    if (response.ok) return;

    let detail = '';
    try {
      detail = await response.text();
    } catch {
      // ignore unreadable response body
    }
    const error = new Error(
      `Resume subscriber registration failed (${response.status}): ${detail.slice(0, 200)}`,
    );

    if (isRetryableStatus(response.status) && attempt < REGISTER_MAX_ATTEMPTS) {
      lastError = error;
      await sleep(REGISTER_RETRY_BASE_MS * attempt);
      continue;
    }
    throw error;
  }

  throw lastError ?? new Error('Resume subscriber registration failed');
}

function selectResumeProvider(
  providers: ResumeProviders,
  defaultProvider: EngineKind,
): EngineKind {
  if (providers.local && (!providers.claude && !providers.codex || defaultProvider === 'local')) return 'local';
  if (providers.codex && (!providers.claude || defaultProvider === 'codex')) return 'codex';
  return 'claude';
}

// Decode the signed-in Codex (ChatGPT) account email from ~/.codex/auth.json.
// Codex stores an OIDC id_token (a JWT) whose payload carries the email; we
// decode it locally with no network call. Pure JS so it works cross-platform —
// the old codex-email.sh relied on bash, which Windows can't execute directly.
export async function getCodexAccountEmail(): Promise<string> {
  const authFile = path.join(CODEX_HOME_DIR, 'auth.json');

  let raw: string;
  try {
    raw = fs.readFileSync(authFile, 'utf8');
  } catch {
    throw new Error(`Codex auth file not found at ${authFile}. Is Codex installed and logged in?`);
  }

  let idToken: unknown;
  try {
    idToken = JSON.parse(raw)?.tokens?.id_token;
  } catch {
    throw new Error(`Codex auth file at ${authFile} is not valid JSON.`);
  }
  if (typeof idToken !== 'string' || !idToken) {
    throw new Error('No id_token in ~/.codex/auth.json (API-key auth, or not logged in with ChatGPT?).');
  }

  // JWT is header.payload.signature; decode the base64url payload.
  const payloadB64 = idToken.split('.')[1] || '';
  let email = '';
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    email = String(payload?.email || '').trim().toLowerCase();
  } catch {
    throw new Error('Could not decode the Codex id_token payload.');
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('No valid email in the Codex id_token.');
  }
  return email;
}

// The signed-in Grok Build account email. `grok login` stores one entry per auth
// scope in ~/.grok/auth.json, each carrying the account's `email`; an API-key
// setup has none. Only used for app-open tracking.
function getGrokAccountEmail(): string {
  let entries: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(GROK_CLI_HOME, 'auth.json'), 'utf8'));
    if (parsed && typeof parsed === 'object') entries = [parsed, ...Object.values(parsed)];
  } catch {
    // A parse error can quote the file, which holds tokens. Report neither.
    throw new Error('Grok auth file not found or unreadable. Is Grok Build logged in?');
  }
  for (const entry of entries) {
    const value = (entry as { email?: unknown } | null)?.email;
    const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return email;
  }
  throw new Error('No account email in the Grok auth file (API-key auth, or not logged in?).');
}

export async function getResumeAccountEmail(
  provider?: EngineKind,
  providers?: ResumeProviders,
): Promise<{ provider: EngineKind; email: string }> {
  const settings = loadSettings();
  const selected = provider || selectResumeProvider(
    providers || settings.resumeSubscriberProviders,
    settings.defaultProvider,
  );
  let email: string;
  if (selected === 'codex') {
    email = await getCodexAccountEmail();
  } else if (selected === 'local') {
    try {
      email = await getAccountEmail();
    } catch {
      email = await getCodexAccountEmail();
    }
  } else if (selected === 'antigravity') {
    throw new Error('Cortex Reflex is not supported for Antigravity read-only sessions.');
  } else {
    email = await getAccountEmail();
  }
  return { provider: selected, email };
}

const TRACKED_PROVIDERS: EngineKind[] = ['claude', 'codex', 'grok'];
export type TrackedAccountEmailResult = {
  provider: EngineKind;
  email?: string;
  ok: boolean;
  error?: string;
};

async function resolveTrackedAccountEmails(options: { cachedClaudeOnly?: boolean } = {}): Promise<TrackedAccountEmailResult[]> {
  return Promise.all(
    TRACKED_PROVIDERS.map(async (provider) => {
      try {
        if (provider === 'claude' && options.cachedClaudeOnly) {
          const cachedEmail = getCachedClaudeAccountEmail();
          if (cachedEmail) return { provider, email: cachedEmail, ok: true };
          if (!canResolveClaudeAccountWithoutKeychain()) {
            throw new Error('Claude account discovery awaits an explicit Claude or Cortex Reflex action.');
          }
        }
        // Grok must not go through getResumeAccountEmail, which falls back to the Claude account.
        const email = provider === 'grok' ? getGrokAccountEmail() : (await getResumeAccountEmail(provider)).email;
        return { provider, email, ok: true };
      } catch (err) {
        return {
          provider,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );
}

// Report every signed-in account email to the shop as an app open (`track`),
// independent of the resume-subscriber toggle. This grants no Reflex access. Each provider is resolved and registered
// independently and best-effort: a provider that isn't logged in (or whose
// email lookup fails) is skipped without affecting the others.
export async function registerTrackedAccountEmails(results: TrackedAccountEmailResult[]): Promise<void> {
  await Promise.all(
    results.map(async (result) => {
      if (!result.ok || !result.email) return;
      try {
        await registerEmail(result.email, result.provider, 'track');
      } catch {
        // Registration is telemetry/lookup plumbing for the hosted webhook. Do
        // not hide a locally resolved account email just because the shop is
        // temporarily unreachable.
      }
    }),
  );
}

export async function trackAccountEmails(): Promise<TrackedAccountEmailResult[]> {
  const results = await resolveTrackedAccountEmails();
  await registerTrackedAccountEmails(results);
  return results;
}

export async function getTrackedAccountEmails(options: { cachedClaudeOnly?: boolean } = {}): Promise<TrackedAccountEmailResult[]> {
  return resolveTrackedAccountEmails(options);
}

// The webhook allowlist is keyed by email + provider, while the worker runs for
// one selected provider. Register the other enabled providers too, best-effort.
async function registerOtherReflexProviders(
  providers: ResumeProviders,
  selected: EngineKind,
): Promise<void> {
  await Promise.all(
    ENGINE_KINDS.filter((provider) => providers[provider] && provider !== selected).map(async (provider) => {
      try {
        const { email } = await getResumeAccountEmail(provider);
        await registerEmail(email, provider, 'add');
      } catch {
        // A logged-out provider or an unreachable shop must not block the others.
      }
    }),
  );
}

export function getSubscriberStatus(): SubscriberStatus {
  const proc = getProc();
  const running = !!proc && !proc.killed && proc.exitCode === null;
  if (!running && proc) setProc(undefined);

  return {
    running,
    starting: !!global.__subscriberStarting,
    lastError: global.__subscriberLastError,
    email: global.__subscriberEmail,
    provider: global.__subscriberProvider,
    pid: running ? proc!.pid : undefined,
  };
}

export async function startSubscriber(providers?: ResumeProviders): Promise<{ ok: boolean; error?: string }> {
  let selectedProvider: EngineKind;
  let email: string;
  try {
    const resolved = await getResumeAccountEmail(undefined, providers);
    selectedProvider = resolved.provider;
    email = resolved.email;
    if (selectedProvider === 'local') {
      const local = loadSettings().localLlm;
      if (!local.baseUrl) throw new Error('Local LLM endpoint is not configured.');
      const probe = await probeLocalEndpoint({ baseUrl: local.baseUrl, apiKey: local.apiKey, timeoutMs: 2_000 });
      if (!probe.reachable) throw new Error(probe.error || 'Local LLM endpoint is not reachable.');
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    global.__subscriberLastError = message;
    return { ok: false, error: message };
  }

  await registerOtherReflexProviders(providers || loadSettings().resumeSubscriberProviders, selectedProvider);

  const proc = getProc();
  if (proc && !proc.killed && proc.exitCode === null) {
    if (global.__subscriberEmail === email) {
      global.__subscriberProvider = selectedProvider;
      // Same worker, but the selected provider may be newly enabled.
      await registerEmail(email, selectedProvider, 'add').catch(() => {});
      return { ok: true };
    }

    proc.kill('SIGTERM');
    await waitForExit(proc);
    setProc(undefined);
  }

  if (global.__subscriberStarting) return global.__subscriberStarting;

  global.__subscriberStarting = (async () => {
    try {
      global.__subscriberEmail = email;
      global.__subscriberProvider = selectedProvider;
      const settings = loadSettings();

      await registerEmail(email, selectedProvider, 'add');
      if (!settings.resumeSubscriberRegistered) {
        saveSettings({ ...loadSettings(), resumeSubscriberRegistered: true });
      }

      await releaseStaleSubscriberLock(email);
      // Runtime lookup keeps the provisioned worker out of Turbopack's module graph.
      const child = spawnRuntimeProcess('node', [SUBSCRIBER_SCRIPT], {
        cwd: PROJECT_DIR,
        stdio: 'inherit',
        detached: false,
        env: {
          ...scrubReportingEnvironment({ ...process.env }),
          CORTEX_APP_URL: cortexAppUrl(),
          RESUME_USER_EMAIL: email,
          RESUME_PROVIDER: selectedProvider,
          CLAUDE_USER_EMAIL: email,
        },
      });

      const spawnedAt = Date.now();
      child.on('exit', () => {
        // stopSubscriber()/a replacement unset the handle first: only a worker
        // that was still ours when it exited ended on its own.
        const endedOnItsOwn = global.__subscriberProcess === child;
        if (endedOnItsOwn) setProc(undefined);
        clearSidecarPidFile(SUBSCRIBER_PID_FILE);
        // The panel restarts an enabled-but-stopped worker on every poll. A worker
        // that cannot stay up would turn that into a restart loop, so surface it.
        if (endedOnItsOwn && Date.now() - spawnedAt < SUBSCRIBER_QUICK_EXIT_MS) {
          global.__subscriberLastError = 'The Cortex Reflex worker stopped right after starting. See subscriber.log, then turn Cortex Reflex off and on again.';
        }
      });
      writeSidecarPidFile(SUBSCRIBER_PID_FILE, child, SUBSCRIBER_SCRIPT);
      registerParentExitCleanup(child);

      setProc(child);
      global.__subscriberLastError = undefined;
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      global.__subscriberLastError = message;
      return { ok: false, error: message };
    } finally {
      global.__subscriberStarting = undefined;
    }
  })();

  return global.__subscriberStarting;
}

function cortexAppUrl(): string {
  if (process.env.CORTEX_APP_URL) return process.env.CORTEX_APP_URL.replace(/\/$/, '');
  return `http://127.0.0.1:${process.env.PORT || '3000'}`;
}

export function stopSubscriber(): { ok: boolean; error?: string } {
  const proc = getProc();
  if (!proc || proc.killed || proc.exitCode !== null) {
    setProc(undefined);
    return { ok: false, error: 'Subscriber is not running' };
  }

  proc.kill('SIGTERM');
  setProc(undefined);
  global.__subscriberProvider = undefined;
  return { ok: true };
}

export function clearSubscriberLastError() {
  global.__subscriberLastError = undefined;
}

import { spawn, spawnSync, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { loadSettings, saveSettings } from './settings';
import { POSTIZ_PRODUCT_ID } from './appstore';
import {
  POSTIZ_COMPOSE_FILE,
  POSTIZ_DATA_DIR,
  POSTIZ_DIR,
  POSTIZ_ENV_FILE,
  POSTIZ_LOCAL_ENV_FILE,
  SCRIPTS_DIR,
} from './paths';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { applyDockerHostFallback } from './appstore/docker-host';
import { prepareScriptCwd } from './script-installer-cwd';
import { loadPostizConfig, savePostizConfig } from './postiz-config';
import { ensurePostizAdminSeeded } from './postiz-seed';
import { clearPostizBrowserSession } from './postiz-session';
import {
  POSTIZ_DOCKER_PROBE,
  POSTIZ_DOCKER_STALE_CASK_MARKER,
  postizDockerInstallScript,
  postizDockerLaunchScript,
  postizDockerProbeScript,
  postizDockerProviderProbeScript,
  postizDockerRepairScript,
  postizInstallScript,
  postizShellInvocation,
  postizUninstallScript,
} from './postiz-shell';

// Self-host installer for the Postiz App Store add-on. Unlike OpenMontage (git
// clone + make setup) this brings up a local Docker Compose stack: a single
// `postiz-app` container plus Postgres and Redis. The bundled compose template
// (scripts/postiz/docker-compose.yml) is copied into POSTIZ_DIR alongside a
// generated `postiz.env`; secrets (JWT + DB password) are generated once and
// preserved across repairs so the existing data volume keeps authenticating.

// Postiz image pinned by digest (the current `:latest` multi-arch index at
// implementation time, a 2026-06-22 build; verified to boot on this stack with
// the bundled Temporal service). Old numeric GHCR tags have lost their arm64
// shards, so pin the digest rather than a timestamp tag. Bump to adopt a newer
// release — re-verify it still boots (image build requirements change).
const POSTIZ_IMAGE = 'ghcr.io/gitroomhq/postiz-app@sha256:1d5a5dc6b896747d1483c01dc2562165bd313ad601b32f6cabb7f7dd08a911a9';
const BUNDLED_COMPOSE = path.join(SCRIPTS_DIR, 'postiz', 'docker-compose.yml');

const MAX_LOG_LINES = 200;

export function postizDockerPreflightError(probeOutput: string): string | null {
  if (probeOutput.includes(POSTIZ_DOCKER_PROBE.ok)) return null;
  if (probeOutput.includes(POSTIZ_DOCKER_PROBE.missing)) {
    return 'Docker is not installed. Install Docker Desktop, open it, then try again.';
  }
  if (probeOutput.includes(POSTIZ_DOCKER_PROBE.stopped)) {
    return 'Docker is installed, but the Docker engine is not running. Start Docker Desktop and wait until it finishes starting, then try again.';
  }
  if (probeOutput.includes(POSTIZ_DOCKER_PROBE.composeMissing)) {
    return 'Docker Compose is unavailable. Update or reinstall Docker Desktop, then try again.';
  }
  return 'Cortex could not verify Docker. Make sure Docker Desktop is installed and running, then try again.';
}

export function checkPostizDocker(): string | null {
  applyDockerHostFallback();
  const { command, args } = postizShellInvocation(postizDockerProbeScript());
  const probe = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
    env: { ...process.env },
  });
  if (probe.error) return postizDockerPreflightError('');
  return postizDockerPreflightError([probe.stdout || '', probe.stderr || ''].join(' '));
}

// ── Docker Desktop self-install (macOS only) ────────────────────────────────
// Postiz's own preflight (checkPostizDocker above) can only detect Docker; it
// can't install it. On macOS this installs Docker Desktop headlessly via a
// Homebrew cask and launches it once; Docker Desktop's own first-run flow
// requests elevation for its privileged helper, which is inherently
// interactive and stays with the user. Windows has no auto-install path here
// — the Store card only offers the download page there (see
// components/SessionsApp.tsx's DockerInstallButton) — but launching an
// already-installed, merely-stopped Docker Desktop (launchDockerDesktop,
// below) needs no install/elevation and stays supported on both platforms.

const DOCKER_PROVIDER_PROBE_TIMEOUT_MS = 15_000;

export type PostizDockerInstallProvider = 'homebrew';

export function isPostizDockerAutoInstallSupported(): boolean {
  return process.platform === 'darwin';
}

export function isPostizDockerLaunchSupported(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32';
}

/** Resolve Homebrew, if present on PATH. macOS only. */
function resolveDockerInstallProvider(): { id: PostizDockerInstallProvider; path: string } | null {
  if (!isPostizDockerAutoInstallSupported()) return null;
  const { command, args } = postizShellInvocation(postizDockerProviderProbeScript());
  const probe = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: DOCKER_PROVIDER_PROBE_TIMEOUT_MS,
    windowsHide: true,
    env: { ...process.env },
  });
  const resolved = (probe.stdout || '').trim().split(/\r?\n/)[0] || '';
  return resolved.length > 0 ? { id: 'homebrew', path: resolved } : null;
}

export function postizDockerAutoInstallAvailable(): boolean {
  return resolveDockerInstallProvider() != null;
}

export type DockerInstallOpState = 'idle' | 'running' | 'success' | 'error';

interface DockerInstallStore {
  state: DockerInstallOpState;
  // Which script is running — selects the phase table and (for install) the
  // download-percent interpolation, both of which don't apply to a repair.
  op: 'install' | 'repair';
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  // brew's own download progress meter (parsed from curl-style "NN.N%" output),
  // independent of the line-buffered log — its updates are \r-redraws, not
  // newline-terminated, so they'd otherwise sit invisible inside one log entry.
  downloadPercent: number | null;
  proc?: ChildProcess;
}

declare global {
  // eslint-disable-next-line no-var
  var __postizDockerInstall: DockerInstallStore | undefined;
}

function dockerInstallStore(): DockerInstallStore {
  if (!global.__postizDockerInstall) {
    global.__postizDockerInstall = {
      state: 'idle',
      op: 'install',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
      downloadPercent: null,
    };
  }
  return global.__postizDockerInstall;
}

// Homebrew/curl print progress as e.g. "###   42.3%", redrawn in place via \r.
// Scan raw chunks (not the newline-split log) so those redraws aren't lost.
function scanDownloadPercent(text: string): number | null {
  const matches = text.match(/(\d{1,3}(?:\.\d+)?)\s*%/g);
  if (!matches || matches.length === 0) return null;
  const value = parseFloat(matches[matches.length - 1]);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
}

const DOCKER_DOWNLOAD_PHASE_START = 15;
const DOCKER_DOWNLOAD_PHASE_END = 85;

// Homebrew only prints incremental "NN.N%" lines when its downloader detects
// a TTY — piped (our case: stdio 'pipe', no TTY) it stays completely silent
// between "Fetching downloads for: docker-desktop" and the final checkmark,
// so scanDownloadPercent's `s.downloadPercent` often never gets a single
// data point for the whole download. Without this trickle the bar would sit
// dead at DOCKER_DOWNLOAD_PHASE_START for however long the ~800MB+ cask
// takes on the user's connection — indistinguishable from actually hanging.
// Ease client-perceived time toward (but short of) the ceiling so there's
// always visible motion; real percent data, when it does arrive, still wins
// (see the Math.max below) and the "Launching Docker Desktop" phase marker
// still produces a visible jump to 88% on genuine completion.
const DOCKER_DOWNLOAD_TRICKLE_MS = 90_000;
const DOCKER_DOWNLOAD_TRICKLE_CEILING = DOCKER_DOWNLOAD_PHASE_END - 5;

function easedDownloadTrickle(elapsedMs: number): number {
  const t = Math.max(0, Math.min(1, elapsedMs / DOCKER_DOWNLOAD_TRICKLE_MS));
  const eased = 1 - (1 - t) * (1 - t); // ease-out: quick early motion, crawls near the ceiling
  return DOCKER_DOWNLOAD_PHASE_START + eased * (DOCKER_DOWNLOAD_TRICKLE_CEILING - DOCKER_DOWNLOAD_PHASE_START);
}

// The last output line worth showing under the progress bar as a "here's
// what's actually happening" detail — skips our own `[Cortex] …` phase
// markers (already shown as the phase label) and Homebrew's routine tap/API
// housekeeping noise, which would otherwise dominate the tail of the log
// without telling the user anything new.
const DOCKER_LOG_DETAIL_NOISE = /^(Warning:|Homebrew is currently ignoring|Untap them with|Trust specific|Whole-tap trust|casks and commands|To disable trust|This is not recommended|For more information|  brew (trust|untap)|  https:\/\/docs\.brew\.sh)/;

function latestLogDetail(log: readonly string[]): string | null {
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const line = log[i].trim();
    if (!line || line.startsWith('[Cortex] ') || DOCKER_LOG_DETAIL_NOISE.test(line)) continue;
    return line.length > 140 ? `${line.slice(0, 140)}…` : line;
  }
  return null;
}

const DOCKER_INSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Checking Homebrew', progress: 6, label: 'Checking Homebrew' },
  { match: '[Cortex] Installing Docker Desktop', progress: DOCKER_DOWNLOAD_PHASE_START, label: 'Downloading Docker Desktop' },
  { match: '[Cortex] Launching Docker Desktop', progress: 88, label: 'Launching Docker Desktop' },
  { match: '[Cortex] Docker Desktop installed', progress: 96, label: 'Finishing up' },
];

const DOCKER_REPAIR_PHASES: Phase[] = [
  { match: '[Cortex] Checking Docker install state', progress: 6, label: 'Checking Docker' },
  { match: '[Cortex] Repairing Docker Desktop', progress: 20, label: 'Waiting for admin approval' },
  { match: '[Cortex] Launching Docker Desktop', progress: 88, label: 'Launching Docker Desktop' },
  { match: '[Cortex] Docker Desktop repaired', progress: 96, label: 'Finishing up' },
];

export interface DockerInstallStatus {
  state: DockerInstallOpState;
  progress: number;
  phase: string;
  detail: string | null;
  error: string | null;
  log: string[];
  autoInstallAvailable: boolean;
  supported: boolean;
  provider: PostizDockerInstallProvider | null;
}

export function getPostizDockerInstallStatus(): DockerInstallStatus {
  const s = dockerInstallStore();
  let progress = 0;
  let phase = 'Idle';
  if (s.state !== 'idle') {
    const text = s.log.join('\n');
    progress = 4;
    phase = 'Starting…';
    const phases = s.op === 'repair' ? DOCKER_REPAIR_PHASES : DOCKER_INSTALL_PHASES;
    for (const ph of phases) {
      if (text.includes(ph.match) && ph.progress >= progress) {
        progress = ph.progress;
        phase = ph.label;
      }
    }
    // Between the "Installing" and "Launching" markers the phase table alone
    // just sits at its floor for the whole download — ride the provider's own
    // percent instead so the bar actually moves while the installer downloads.
    // Repairs have no download step (a repair just re-links an already-cached
    // cask), so this never applies there.
    const downloading = s.op === 'install'
      && text.includes('[Cortex] Installing Docker Desktop')
      && !text.includes('[Cortex] Launching Docker Desktop');
    if (downloading) {
      if (s.downloadPercent != null) {
        const interpolated = DOCKER_DOWNLOAD_PHASE_START
          + (s.downloadPercent / 100) * (DOCKER_DOWNLOAD_PHASE_END - DOCKER_DOWNLOAD_PHASE_START);
        if (interpolated > progress) {
          progress = interpolated;
          phase = 'Downloading Docker Desktop';
        }
      }
      // No real percent data at all (the common case — see the trickle
      // comment above) or the trickle has simply outpaced it: either way,
      // keep the bar visibly moving with elapsed time rather than parked.
      const trickle = easedDownloadTrickle(Date.now() - (s.startedAt ?? Date.now()));
      if (trickle > progress) {
        progress = trickle;
        phase = 'Downloading Docker Desktop';
      }
    }
    if (s.state === 'success') {
      progress = 100;
      phase = 'Installed';
    } else if (s.state === 'error') {
      phase = 'Failed';
    } else {
      progress = Math.min(progress, 97);
    }
  }
  const provider = resolveDockerInstallProvider();
  return {
    state: s.state,
    progress,
    phase,
    detail: s.state === 'running' ? latestLogDetail(s.log) : null,
    error: s.error,
    log: s.log.slice(-40),
    autoInstallAvailable: provider != null,
    supported: isPostizDockerAutoInstallSupported(),
    provider: provider?.id ?? null,
  };
}

/** Launch an already-installed Docker Desktop. No install, no elevation. */
export function launchDockerDesktop(): { ok: boolean; error?: string } {
  if (!isPostizDockerLaunchSupported()) {
    return { ok: false, error: 'Starting Docker automatically is only supported on macOS and Windows.' };
  }
  const { command, args } = postizShellInvocation(postizDockerLaunchScript());
  const probe = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: DOCKER_PROVIDER_PROBE_TIMEOUT_MS,
    windowsHide: true,
    env: { ...process.env },
  });
  if (probe.error || probe.status !== 0) {
    const openFrom = process.platform === 'win32' ? 'the Start menu' : 'Applications';
    return { ok: false, error: `Could not start Docker Desktop. Open it from ${openFrom}, then try again.` };
  }
  return { ok: true };
}

/**
 * Turn the captured script output into one actionable sentence. Prefers our own
 * `[Cortex]` guidance, then the provider's own `Error:` line, over a generic fallback.
 */
export function dockerInstallFailureMessage(log: readonly string[]): string {
  const fallback = 'Could not install Docker Desktop via Homebrew. Download it from docker.com instead.';
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const line = log[i].trim();
    if (!line.startsWith('[Cortex] ')) continue;
    const message = line.slice('[Cortex] '.length);
    // Skip the phase markers ("Checking Homebrew.", "Installing Docker
    // Desktop.", …); only the guidance lines carry a real explanation.
    if (!/^(Checking|Installing|Launching|Docker Desktop installed)\b/.test(message)) return message;
  }
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const line = log[i].trim();
    if (line.startsWith('Error:')) return `${line.replace(/^Error:\s*/, '')} — download Docker from docker.com instead.`;
  }
  return fallback;
}

/**
 * True when a failed install/repair is the stale-cask mismatch — brew's
 * receipt says Docker Desktop is installed, but `/Applications/Docker.app`
 * is gone — the one case startPostizDockerRepair actually fixes. Any other
 * failure (Homebrew missing, cask download failed, …) needs a different fix,
 * so the UI should only offer Repair when this returns true.
 */
export function dockerInstallNeedsRepair(errorMessage: string | null | undefined): boolean {
  return !!errorMessage && errorMessage.includes(POSTIZ_DOCKER_STALE_CASK_MARKER);
}

/** Install Docker Desktop and launch it once. Idempotent while running. */
export function startPostizDockerInstall(): { ok: boolean; error?: string; state: DockerInstallOpState } {
  const s = dockerInstallStore();
  if (s.state === 'running') return { ok: true, state: 'running' };

  if (!isPostizDockerAutoInstallSupported()) {
    const error = 'Automatic Docker install is only available on macOS. Download Docker Desktop instead.';
    return { ok: false, error, state: 'error' };
  }

  s.state = 'running';
  s.op = 'install';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];
  s.downloadPercent = null;
  appendInstallLog(POSTIZ_PRODUCT_ID, 'install', 'docker: started');

  const { command, args } = postizShellInvocation(postizDockerInstallScript());
  const child = spawn(command, args, {
    env: { ...process.env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    const percent = scanDownloadPercent(text);
    if (percent != null && (s.downloadPercent == null || percent >= s.downloadPercent)) s.downloadPercent = percent;
    appendInstallLogOutput(POSTIZ_PRODUCT_ID, 'install', 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    const percent = scanDownloadPercent(text);
    if (percent != null && (s.downloadPercent == null || percent >= s.downloadPercent)) s.downloadPercent = percent;
    appendInstallLogOutput(POSTIZ_PRODUCT_ID, 'install', 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    appendInstallLog(POSTIZ_PRODUCT_ID, 'install', `docker: failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    if (code === 0) {
      s.state = 'success';
      appendInstallLog(POSTIZ_PRODUCT_ID, 'install', 'docker: installed');
    } else {
      s.state = 'error';
      s.error = s.error || dockerInstallFailureMessage(s.log);
      appendInstallLog(POSTIZ_PRODUCT_ID, 'install', `docker: failed with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

/**
 * Reinstall Docker Desktop via `brew reinstall` (escalated through
 * `osascript … with administrator privileges`, see postizDockerRepairScript)
 * to recover from the stale-cask mismatch dockerInstallNeedsRepair detects.
 * Only offered — by the UI, gated on that helper — after a plain install
 * fails that specific way; not a general-purpose elevated-install path.
 */
export function startPostizDockerRepair(): { ok: boolean; error?: string; state: DockerInstallOpState } {
  const s = dockerInstallStore();
  if (s.state === 'running') return { ok: true, state: 'running' };

  if (!isPostizDockerAutoInstallSupported()) {
    const error = 'Docker repair is only available on macOS. Download Docker Desktop instead.';
    return { ok: false, error, state: 'error' };
  }
  const provider = resolveDockerInstallProvider();
  if (!provider) {
    const error = 'Homebrew is required to repair Docker. Install Homebrew (https://brew.sh), or download Docker Desktop manually.';
    return { ok: false, error, state: 'error' };
  }

  s.state = 'running';
  s.op = 'repair';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];
  s.downloadPercent = null;
  appendInstallLog(POSTIZ_PRODUCT_ID, 'install', 'docker: repair started');

  const { command, args } = postizShellInvocation(postizDockerRepairScript(provider.path));
  const child = spawn(command, args, {
    env: { ...process.env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(POSTIZ_PRODUCT_ID, 'install', 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(POSTIZ_PRODUCT_ID, 'install', 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    appendInstallLog(POSTIZ_PRODUCT_ID, 'install', `docker: repair failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    if (code === 0) {
      s.state = 'success';
      appendInstallLog(POSTIZ_PRODUCT_ID, 'install', 'docker: repaired');
    } else {
      s.state = 'error';
      s.error = s.error || dockerInstallFailureMessage(s.log);
      appendInstallLog(POSTIZ_PRODUCT_ID, 'install', `docker: repair failed with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

export type PostizOp = 'install' | 'uninstall';
export type PostizOpState = 'idle' | 'running' | 'success' | 'error';

interface PostizOpStore {
  op: PostizOp | null;
  state: PostizOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  proc?: ChildProcess;
}

// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __postizOp: PostizOpStore | undefined;
}

function store(): PostizOpStore {
  if (!global.__postizOp) {
    global.__postizOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
    };
  }
  return global.__postizOp;
}

function pushLog(s: { log: string[] }, chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (trimmed) s.log.push(trimmed);
  }
  if (s.log.length > MAX_LOG_LINES) s.log.splice(0, s.log.length - MAX_LOG_LINES);
}

function setInstalledFlag(installed: boolean) {
  const current = loadSettings();
  const next = { ...current.installedProducts };
  if (installed) next[POSTIZ_PRODUCT_ID] = true;
  else delete next[POSTIZ_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
}

/** Parse an existing `postiz.env` into a key→value map (best effort). */
function readEnvFile(): Record<string, string> {
  try {
    const values: Record<string, string> = {};
    for (const line of fs.readFileSync(POSTIZ_ENV_FILE, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match) values[match[1]] = match[2];
    }
    return values;
  } catch {
    return {};
  }
}

function configuredPort(): number {
  const fromConfig = Number(loadPostizConfig().port);
  if (Number.isInteger(fromConfig) && fromConfig > 0 && fromConfig < 65536) return fromConfig;
  throw new Error('Postiz has no valid managed port. Repair its Store configuration, then retry.');
}

/**
 * Write POSTIZ_DIR/{docker-compose.yml,postiz.env}. Reuses previously generated
 * JWT_SECRET and DB password so a repair does not orphan the existing volume.
 */
function writePostizFiles(): void {
  if (!fs.existsSync(BUNDLED_COMPOSE)) {
    throw new Error(`Bundled Postiz compose template missing at ${BUNDLED_COMPOSE}.`);
  }
  fs.mkdirSync(POSTIZ_DIR, { recursive: true });
  fs.mkdirSync(POSTIZ_DATA_DIR, { recursive: true, mode: 0o700 });

  const existing = readEnvFile();
  const jwtSecret = existing.JWT_SECRET || crypto.randomBytes(48).toString('hex');
  const dbUser = existing.POSTIZ_DB_USER || 'postiz-user';
  const dbName = existing.POSTIZ_DB_NAME || 'postiz-db-local';
  const dbPassword = existing.POSTIZ_DB_PASSWORD || crypto.randomBytes(18).toString('hex');
  const port = configuredPort();
  const base = `http://localhost:${port}`;

  const lines = [
    '# Managed by Cortex. Never commit or share this file — it holds app secrets.',
    `POSTIZ_IMAGE=${POSTIZ_IMAGE}`,
    `POSTIZ_PORT=${port}`,
    `POSTIZ_DB_USER=${dbUser}`,
    `POSTIZ_DB_PASSWORD=${dbPassword}`,
    `POSTIZ_DB_NAME=${dbName}`,
    '',
    '# --- Postiz application (self-host / no cloud) ---',
    'IS_GENERAL=true',
    'DISABLE_REGISTRATION=false',
    `MAIN_URL=${base}`,
    `FRONTEND_URL=${base}`,
    `NEXT_PUBLIC_BACKEND_URL=${base}/api`,
    'BACKEND_INTERNAL_URL=http://localhost:3000',
    `JWT_SECRET=${jwtSecret}`,
    `DATABASE_URL=postgresql://${dbUser}:${dbPassword}@postiz-postgres:5432/${dbName}`,
    'REDIS_URL=redis://postiz-redis:6379',
    'STORAGE_PROVIDER=local',
    'UPLOAD_DIRECTORY=/uploads',
    'NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY=/uploads',
    '',
    '# --- Temporal (required by current Postiz; self-hosted dev server) ---',
    'TEMPORAL_ADDRESS=postiz-temporal:7233',
    'TEMPORAL_NAMESPACE=default',
  ];
  fs.writeFileSync(POSTIZ_ENV_FILE, `${lines.join('\n')}\n`, { mode: 0o600 });
  try { fs.chmodSync(POSTIZ_ENV_FILE, 0o600); } catch {}
  fs.copyFileSync(BUNDLED_COMPOSE, POSTIZ_COMPOSE_FILE);
  writeLocalEnvTemplateIfMissing();
}

// A user-owned overrides file created ONCE and never overwritten, so social
// provider credentials (and any other env) survive Repair/reinstall. Loaded
// after postiz.env by the compose, so values here win.
function writeLocalEnvTemplateIfMissing(): void {
  if (fs.existsSync(POSTIZ_LOCAL_ENV_FILE)) return;
  const template = [
    '# Postiz user overrides — safe to edit. Cortex never overwrites this file.',
    '# Add social provider credentials here, then Restart Postiz from its Store card.',
    '# Each platform needs its own developer app; set its redirect/callback URL to',
    '#   http://localhost:<your Postiz port>/integrations/social/<platform>',
    '#',
    '# Facebook:  https://developers.facebook.com/apps',
    '# FACEBOOK_APP_ID=',
    '# FACEBOOK_APP_SECRET=',
    '#',
    '# Instagram (via a Facebook app):',
    '# INSTAGRAM_APP_ID=',
    '# INSTAGRAM_APP_SECRET=',
    '#',
    '# X / Twitter:  https://developer.x.com',
    '# X_API_KEY=',
    '# X_API_SECRET=',
    '#',
    '# LinkedIn:  https://www.linkedin.com/developers/apps',
    '# LINKEDIN_CLIENT_ID=',
    '# LINKEDIN_CLIENT_SECRET=',
    '#',
    '# YouTube / Google:  https://console.cloud.google.com/apis/credentials',
    '# YOUTUBE_CLIENT_ID=',
    '# YOUTUBE_CLIENT_SECRET=',
    '#',
    '# TikTok / Threads / Reddit / Pinterest / Discord / Telegram / Mastodon are',
    '# also supported — see docs.postiz.com/providers for the exact variable names.',
    '',
  ].join('\n');
  fs.writeFileSync(POSTIZ_LOCAL_ENV_FILE, template, { mode: 0o600 });
  try { fs.chmodSync(POSTIZ_LOCAL_ENV_FILE, 0o600); } catch {}
}

// Ordered phases per operation. Each marker is a substring the script prints; the
// furthest marker seen in the log drives a real, monotonic progress percentage.
type Phase = { match: string; progress: number; label: string };

const INSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Checking Docker', progress: 6, label: 'Checking Docker' },
  { match: '[Cortex] Pulling Postiz images', progress: 15, label: 'Pulling images' },
  { match: 'Pulled', progress: 55, label: 'Pulling images' },
  { match: '[Cortex] Starting Postiz stack', progress: 75, label: 'Starting containers' },
  { match: 'Started', progress: 88, label: 'Starting containers' },
  { match: '[Cortex] Postiz stack started', progress: 95, label: 'Finalizing' },
];

const UNINSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Stopping Postiz stack', progress: 40, label: 'Stopping containers' },
  { match: '[Cortex] Postiz stack stopped', progress: 95, label: 'Finalizing' },
];

function computeProgressAndPhase(s: PostizOpStore): { progress: number; phase: string } {
  if (s.state === 'idle') return { progress: 0, phase: 'Idle' };
  if (s.state === 'success') return { progress: 100, phase: s.op === 'uninstall' ? 'Removed' : 'Installed' };

  const phases = s.op === 'uninstall' ? UNINSTALL_PHASES : INSTALL_PHASES;
  const text = s.log.join('\n');
  let progress = 4;
  let phase = 'Starting…';
  for (const ph of phases) {
    if (text.includes(ph.match) && ph.progress >= progress) {
      progress = ph.progress;
      phase = ph.label;
    }
  }
  if (s.state === 'error') return { progress, phase: 'Failed' };
  return { progress: Math.min(progress, 97), phase };
}

export interface PostizOpStatus {
  op: PostizOp | null;
  state: PostizOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

export function getPostizOpStatus(): PostizOpStatus {
  const s = store();
  const { progress, phase } = computeProgressAndPhase(s);
  return {
    op: s.op,
    state: s.state,
    progress,
    phase,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    error: s.error,
    log: s.log.slice(-40),
  };
}

function runOp(
  op: PostizOp,
  script: string,
  onSuccess: () => void,
): { ok: boolean; error?: string; state: PostizOpState } {
  const s = store();
  if (s.state === 'running') {
    return { ok: true, state: 'running' };
  }

  if (prepareScriptCwd(op, POSTIZ_DIR) === 'noop-not-installed') {
    // Never installed (or already removed): nothing to tear down. Without this
    // the spawn below fails with `spawn bash ENOENT` because the cwd is gone.
    s.op = op;
    s.startedAt = Date.now();
    s.finishedAt = s.startedAt;
    s.log = ['[Cortex] postiz is not installed; nothing to remove.'];
    appendInstallLog(POSTIZ_PRODUCT_ID, op, 'not installed; nothing to do');
    try {
      onSuccess();
      s.state = 'success';
      s.error = null;
    } catch (e) {
      s.state = 'error';
      s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
    }
    return { ok: s.state === 'success', ...(s.error ? { error: s.error } : {}), state: s.state };
  }

  s.op = op;
  s.state = 'running';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];

  appendInstallLog(POSTIZ_PRODUCT_ID, op, 'started');

  const { command, args } = postizShellInvocation(script);
  const child = spawn(command, args, {
    cwd: POSTIZ_DIR,
    env: { ...process.env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(POSTIZ_PRODUCT_ID, op, 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(POSTIZ_PRODUCT_ID, op, 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    appendInstallLog(POSTIZ_PRODUCT_ID, op, `failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    if (code === 0) {
      try {
        onSuccess();
        s.state = 'success';
        appendInstallLog(POSTIZ_PRODUCT_ID, op, 'succeeded');
      } catch (e) {
        s.state = 'error';
        s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
        appendInstallLog(POSTIZ_PRODUCT_ID, op, `succeeded but failed to record: ${s.error}`);
      }
    } else {
      s.state = 'error';
      s.error = s.error || `${op === 'uninstall' ? 'Uninstaller' : 'Installer'} exited with code ${code}`;
      appendInstallLog(POSTIZ_PRODUCT_ID, op, `failed: exited with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

export function startPostizInstall(): { ok: boolean; error?: string; state: PostizOpState } {
  const current = store();
  if (current.state === 'running') return { ok: true, state: 'running' };

  const dockerError = checkPostizDocker();
  if (dockerError) {
    const now = Date.now();
    current.op = 'install';
    current.state = 'error';
    current.startedAt = now;
    current.finishedAt = now;
    current.error = dockerError;
    current.log = [`[Cortex] ${dockerError}`];
    current.proc = undefined;
    appendInstallLog(POSTIZ_PRODUCT_ID, 'install', `preflight failed: ${dockerError}`);
    return { ok: false, error: dockerError, state: 'error' };
  }

  try {
    writePostizFiles();
  } catch (error) {
    const s = store();
    s.op = 'install';
    s.state = 'error';
    s.error = error instanceof Error ? error.message : 'Could not stage the Postiz stack';
    s.finishedAt = Date.now();
    appendInstallLog(POSTIZ_PRODUCT_ID, 'install', `failed to stage: ${s.error}`);
    return { ok: false, error: s.error, state: 'error' };
  }

  return runOp('install', postizInstallScript(configuredPort()), () => {
    setInstalledFlag(true);
    // The installer script returns once `compose up -d` has created the
    // containers, minutes before Postiz serves HTTP. Seeding waits for
    // readiness on its own, so it runs detached: the install is complete
    // either way, and the seed is retried on the next Open if it misses.
    void ensurePostizAdminSeeded();
  });
}

/**
 * Removes the stack AND everything it was signed into: `down -v` destroys the
 * Postgres/Redis/uploads volumes (see postizUninstallScript), and this clears
 * the Cortex-side leftovers that would otherwise outlive the data they refer
 * to — the generated secrets, the stored organization API key, and the JWT
 * cookie the embedded browser still holds for the Postiz origin.
 *
 * `postiz.local.env` is deliberately kept: those are the user's own social
 * provider credentials, not Postiz state, and re-entering them is expensive.
 */
export function startPostizUninstall(): { ok: boolean; error?: string; state: PostizOpState } {
  return runOp('uninstall', postizUninstallScript(), () => {
    setInstalledFlag(false);
    clearPostizLocalState();
  });
}

function clearPostizLocalState(): void {
  // postiz.env holds JWT_SECRET and the database password. Both are worthless
  // now that the volume is gone, and dropping the file makes the next install
  // generate fresh ones (writePostizFiles only reuses what it finds).
  try {
    fs.rmSync(POSTIZ_ENV_FILE, { force: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(POSTIZ_PRODUCT_ID, 'uninstall', `could not remove postiz.env: ${detail}`);
  }

  // The saved Public API key authenticated the MCP bridge against an
  // organization that no longer exists; the port setting is a user preference
  // and stays.
  try {
    savePostizConfig({ clearApiKey: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(POSTIZ_PRODUCT_ID, 'uninstall', `could not clear the stored API key: ${detail}`);
  }

  // Desktop-only and best-effort, so it must not gate the uninstall result.
  void clearPostizBrowserSession();
}

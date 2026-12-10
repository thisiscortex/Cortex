import { spawn, spawnSync, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { loadSettings, saveSettings } from './settings';
import { OPENBOT_PRODUCT_ID } from './appstore';
import {
  OPENBOT_COMPOSE_FILE,
  OPENBOT_TENANT_DIR,
  OPENBOT_DATA_DIR,
  OPENBOT_DIR,
  OPENBOT_ENV_FILE,
  OPENBOT_REPO_DIR,
  SCRIPTS_DIR,
} from './paths';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { applyDockerHostFallback } from './appstore/docker-host';
import { prepareScriptCwd } from './script-installer-cwd';
import { intelligenceConfigured, loadOpenbotConfig, readOpenbotEnv, saveOpenbotConfig } from './openbot-config';
import {
  OPENBOT_DOCKER_PROBE,
  OPENBOT_PINNED_COMMIT,
  openbotDockerProbeScript,
  openbotInstallScript,
  openbotIntelligenceDownScript,
  openbotIntelligenceUpScript,
  openbotPlatformError,
  openbotShellInvocation,
  openbotStartAllScript,
  openbotStopAllScript,
  openbotUninstallScript,
} from './openbot-shell';

// Installer for the OpenBot App Store app.
//
// Unlike Postiz — which pulls a published image — OpenBot publishes none, so
// this clones CopilotKit/openbot at a pinned commit and builds two images from
// it. That makes the first install slow (the computer image is Playwright's
// Chromium base) and makes `git` a requirement alongside Docker. Both are
// checked before anything is written.
//
// Nothing about OpenBot's own `server`, `app`, Postgres or CopilotKit
// Intelligence is installed; see scripts/openbot/docker-compose.yml for why.

const BUNDLED_COMPOSE = path.join(SCRIPTS_DIR, 'openbot', 'docker-compose.yml');
/**
 * Cortex's tenant package for the OpenBot app.
 *
 * Without one the app loads upstream's `examples/fintech` — the default in
 * their own server/src/config.ts — and every Cortex user is handed a fintech
 * demo roster. scripts/openbot/tenant/README.md says what this replaces it
 * with and why the coworker is declared there rather than typed in by hand.
 */
const BUNDLED_TENANT = path.join(SCRIPTS_DIR, 'openbot', 'tenant');
/** Every file upstream's loadTenantPackage() insists on. */
const TENANT_FILES = ['brand.yaml', 'agents.yaml', 'channels.yaml', 'model.yaml', 'knowledge.yaml'];
const MAX_LOG_LINES = 200;

export function openbotDockerPreflightError(probeOutput: string): string | null {
  if (probeOutput.includes(OPENBOT_DOCKER_PROBE.ok)) return null;
  if (probeOutput.includes(OPENBOT_DOCKER_PROBE.missing)) {
    return 'Docker is not installed. Install Docker Desktop, open it, then try again.';
  }
  if (probeOutput.includes(OPENBOT_DOCKER_PROBE.stopped)) {
    return 'Docker is installed, but the Docker engine is not running. Start Docker Desktop and wait until it finishes starting, then try again.';
  }
  if (probeOutput.includes(OPENBOT_DOCKER_PROBE.composeMissing)) {
    return 'Docker Compose was not found. Update Docker Desktop, then try again.';
  }
  return 'Docker could not be checked. Make sure Docker Desktop is installed and running, then try again.';
}

/** Non-null when the host cannot run an install right now, with what to do about it. */
export function checkOpenbotPrerequisites(): string | null {
  const platform = openbotPlatformError();
  if (platform) return platform;
  applyDockerHostFallback();

  const git = spawnSync('bash', ['-lc', 'command -v git >/dev/null 2>&1 && echo ok'], {
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (!git.stdout?.includes('ok')) {
    return 'git is required to fetch the OpenBot source. Install the Xcode command line tools (xcode-select --install), then try again.';
  }

  const probe = spawnSync('bash', ['-lc', openbotDockerProbeScript()], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  return openbotDockerPreflightError(`${probe.stdout ?? ''}${probe.stderr ?? ''}`);
}

export type OpenbotOp = 'install' | 'uninstall' | 'intelligence-up' | 'intelligence-down' | 'stack-up' | 'stack-down';
export type OpenbotOpState = 'idle' | 'running' | 'success' | 'error';

export interface OpenbotOpStore {
  op: OpenbotOp | null;
  state: OpenbotOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  /**
   * The furthest phase this run has reached.
   *
   * Tracked rather than recomputed from `log`, because `log` is a rolling
   * window of the last 200 lines and the image build emits thousands. The
   * "Building bot images" marker is pushed out of the buffer long before the
   * build ends, so recomputing from what is left sends the bar BACKWARDS —
   * measured on the first real install: 25%, then 2%, then 93%.
   */
  peak: { progress: number; phase: string } | null;
  /**
   * How many BuildKit steps have finished during the current build phase.
   *
   * The build is most of the wall clock and emits nothing the phase list
   * matches, so the bar sat on its first value for ten minutes and was
   * reported as a hang. Counted rather than read from the log for the same
   * reason `peak` is: the lines scroll out of the window.
   */
  buildSteps: number;
  proc?: ChildProcess;
}

// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __openbotOp: OpenbotOpStore | undefined;
}

function store(): OpenbotOpStore {
  if (!global.__openbotOp) {
    global.__openbotOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
      peak: null,
      buildSteps: 0,
    };
  }
  return global.__openbotOp;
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
  if (installed) next[OPENBOT_PRODUCT_ID] = true;
  else delete next[OPENBOT_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
}

/**
 * Write OPENBOT_DIR/{docker-compose.yml,openbot.env}.
 *
 * Both tokens are generated once and then REUSED on every repair. Regenerating
 * them would leave running per-bot containers holding the old computer token,
 * so every existing bot would answer 401 until it was individually recreated —
 * a repair that breaks exactly the thing it was run to fix.
 */
/**
 * Where the app container should dial the CLI-backed coworker.
 *
 * A Next route rather than a service of its own: it needs Cortex's engines and
 * Cortex's sign-in, both of which already live in this process, and a second
 * process would be a second thing to start, supervise and find a port for.
 *
 * host.docker.internal, NOT 127.0.0.1 — the caller is inside a container,
 * where loopback is the container. Measured: a listener on the host answers
 * 200 on host.docker.internal and is refused outright on 127.0.0.1.
 */
function defaultAgentAgUiUrl(): string {
  const port = process.env.PORT || '3000';
  return `http://host.docker.internal:${port}/api/openbot/ag-ui`;
}

/**
 * Keep an endpoint somebody chose; own the one we wrote.
 *
 * Earlier installs wrote a loopback address, and this value is preserved
 * across repairs, so those deployments would carry it forever. Rather than
 * patch strings, anything pointing at this machine is treated as ours to keep
 * current — the port and path have both changed once already. A genuinely
 * remote endpoint is left alone.
 */
function agentEndpoint(existing: string | undefined): string {
  if (!existing) return defaultAgentAgUiUrl();
  let host: string;
  try {
    host = new URL(existing).hostname;
  } catch {
    return defaultAgentAgUiUrl();
  }
  const ours = ['127.0.0.1', 'localhost', '::1', '[::1]', 'host.docker.internal'];
  return ours.includes(host) ? defaultAgentAgUiUrl() : existing;
}

/**
 * Copy the tenant package next to the compose file.
 *
 * Named files rather than a directory copy: this is mounted into a container
 * that reads whatever it finds, so the set is stated here and a stray file in
 * the source tree cannot ride along. A missing one is an error rather than a
 * partial package — upstream refuses to start on an incomplete one, and it is
 * better to fail here, where the message can name the file, than there.
 */
function writeTenantPackage(): void {
  fs.mkdirSync(OPENBOT_TENANT_DIR, { recursive: true, mode: 0o700 });
  for (const name of TENANT_FILES) {
    const source = path.join(BUNDLED_TENANT, name);
    if (!fs.existsSync(source)) {
      throw new Error(`Bundled OpenBot tenant package is missing ${name} (looked in ${BUNDLED_TENANT}).`);
    }
    fs.copyFileSync(source, path.join(OPENBOT_TENANT_DIR, name));
  }
}

function writeOpenbotFiles(): void {
  if (!fs.existsSync(BUNDLED_COMPOSE)) {
    throw new Error(`Bundled OpenBot compose template missing at ${BUNDLED_COMPOSE}.`);
  }
  fs.mkdirSync(OPENBOT_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(OPENBOT_DATA_DIR, { recursive: true, mode: 0o700 });
  fs.copyFileSync(BUNDLED_COMPOSE, OPENBOT_COMPOSE_FILE);
  writeTenantPackage();

  const existing = readOpenbotEnv();
  const config = loadOpenbotConfig();
  const token = (name: string) => existing[name] || crypto.randomBytes(32).toString('base64url');

  const intelligence = config.intelligence;
  const lines = [
    '# Generated by Cortex (lib/openbot-installer.ts). Edited by hand at your own risk:',
    '# this file is rewritten on every install and repair.',
    '#',
    '# The two tokens below are the only thing standing between a local process',
    '# and a browser holding your logins, plus a service holding the Docker',
    '# socket. They are generated once and preserved across repairs so running',
    '# containers keep authenticating.',
    `SUPERVISOR_TOKEN=${token('SUPERVISOR_TOKEN')}`,
    `COMPUTER_TOKEN=${token('COMPUTER_TOKEN')}`,
    '',
    `SUPERVISOR_PORT=${config.supervisorPort}`,
    `COMPUTER_MEMORY_BYTES=${config.memoryBytes}`,
    `COMPUTER_NAMESPACE=${config.namespace}`,
    '',
    '# Tagged by pinned commit so a bumped pin builds a new image rather than',
    '# silently reusing the previous one under the same tag.',
    `COMPUTER_IMAGE=cortex-openbot-computer:${OPENBOT_PINNED_COMMIT.slice(0, 12)}`,
    `SUPERVISOR_IMAGE=cortex-openbot-supervisor:${OPENBOT_PINNED_COMMIT.slice(0, 12)}`,
    `OPENBOT_APP_IMAGE=cortex-openbot-app:${OPENBOT_PINNED_COMMIT.slice(0, 12)}`,
    `OPENBOT_APP_PORT=${config.appPort}`,
    '',
    '# Everything below is read only by the optional `openbot-app` container.',
    '# It is written whether or not that container runs, so enabling it later',
    '# needs no second pass over this file.',
    '#',
    '# The vault key for stored credentials. Generated once and preserved, like',
    '# the tokens above: rotating it would make every credential already in the',
    '# database undecryptable.',
    `KEY_ENCRYPTION_KEY=${existing.KEY_ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64')}`,
    '',
    '# The AG-UI endpoint for coworkers, and the secret sent only to it. This',
    '# is Cortex itself: a coworker pointed here answers with the CLI the user',
    '# is already signed in to, and needs no model credential of its own.',
    `MANAGED_AGENT_AG_UI_URL=${agentEndpoint(existing.MANAGED_AGENT_AG_UI_URL)}`,
    `MANAGED_AGENT_TOKEN=${token('MANAGED_AGENT_TOKEN')}`,
    '',
    '# The model the bots think with. CopilotKit Intelligence supplies threads,',
    '# memory and realtime but NO model — upstream ships none — so without this',
    '# the full app starts and then answers every message with "Model credential',
    '# is not configured".',
    `OPENAI_API_KEY=${intelligence.modelApiKey}`,
    '',
    '# Where that key is spent. Empty is OpenAI itself; any endpoint speaking the',
    '# same /v1/chat/completions API works, so one line moves the whole',
    '# deployment. Omitted entirely when unset, because an empty value is not the',
    '# same as absent to the code that reads it.',
    ...(intelligence.modelBaseUrl ? [`OPENAI_BASE_URL=${intelligence.modelBaseUrl}`] : []),
    '',
    '# CopilotKit Intelligence. Empty here means the full OpenBot app is simply',
    '# not started; Cortex runs the two services that need none of it.',
    `INTELLIGENCE_API_URL=${intelligence.apiUrl}`,
    `INTELLIGENCE_GATEWAY_WS_URL=${intelligence.gatewayWsUrl}`,
    `INTELLIGENCE_API_KEY=${intelligence.apiKey}`,
    `COPILOTKIT_LICENSE_TOKEN=${intelligence.licenseToken}`,
    '',
  ];
  fs.writeFileSync(OPENBOT_ENV_FILE, lines.join('\n'), { mode: 0o600 });
  try { fs.chmodSync(OPENBOT_ENV_FILE, 0o600); } catch { /* best effort */ }
}

interface Phase { match: string; progress: number; label: string }

const INSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Checking Docker', progress: 4, label: 'Checking Docker' },
  { match: '[Cortex] Fetching OpenBot source', progress: 12, label: 'Fetching source' },
  // The build is most of the wall clock on a first install — Chromium and its
  // system libraries — so it owns most of the bar.
  { match: '[Cortex] Building bot images', progress: 25, label: 'Building bot images' },
  { match: '[Cortex] Starting supervisor', progress: 88, label: 'Starting supervisor' },
  { match: '[Cortex] Waiting for supervisor', progress: 93, label: 'Waiting for supervisor' },
  { match: '[Cortex] OpenBot stack started', progress: 99, label: 'Finishing up' },
];

const INTELLIGENCE_PHASES: Phase[] = [
  { match: '[Cortex] Checking Docker', progress: 3, label: 'Checking Docker' },
  // The image is ~5 GB and this is nearly all of the wall clock.
  { match: '[Cortex] Building the OpenBot app', progress: 10, label: 'Building the OpenBot app' },
  { match: '[Cortex] Starting the OpenBot app', progress: 85, label: 'Starting' },
  { match: '[Cortex] Waiting for the OpenBot app', progress: 92, label: 'Waiting for it to answer' },
  { match: '[Cortex] OpenBot app started', progress: 99, label: 'Finishing up' },
];

const UNINSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Stopping bot computers', progress: 20, label: 'Stopping bots' },
  { match: '[Cortex] Removing bot volumes', progress: 50, label: 'Removing bot data' },
  { match: '[Cortex] Stopping supervisor', progress: 75, label: 'Stopping supervisor' },
  { match: '[Cortex] OpenBot stack removed', progress: 95, label: 'Finishing up' },
];

/**
 * How an op is written into the shared install log.
 *
 * `InstallLogAction` is common to every App Store product, so the two
 * Intelligence ops are mapped onto the vocabulary that already exists rather
 * than widening a type eleven other installers depend on. `runtime` is what it
 * is: starting and stopping something already installed.
 */
function logActionFor(op: OpenbotOp): 'install' | 'uninstall' | 'runtime' {
  if (op === 'install') return 'install';
  if (op === 'uninstall') return 'uninstall';
  return 'runtime';
}

/** Script output is only ever filed under the two the log knows. */
function logStreamFor(op: OpenbotOp): 'install' | 'uninstall' {
  return op === 'uninstall' || op === 'intelligence-down' || op === 'stack-down' ? 'uninstall' : 'install';
}

function phasesFor(op: OpenbotOp | null): Phase[] {
  if (op === 'uninstall' || op === 'intelligence-down' || op === 'stack-down') return UNINSTALL_PHASES;
  if (op === 'intelligence-up') return INTELLIGENCE_PHASES;
  // stack-up reuses install's tail end verbatim ("Starting supervisor",
  // "Waiting for supervisor", "OpenBot stack started"), so it slots into the
  // same phase list without a rebuild step ever needing to match.
  return INSTALL_PHASES;
}

/** Advance the run's high-water mark from a line the script just printed. */
function notePhase(s: OpenbotOpStore, chunk: string): void {
  const phases = phasesFor(s.op);
  for (const ph of phases) {
    if (!chunk.includes(ph.match)) continue;
    if (!s.peak || ph.progress > s.peak.progress) {
      s.peak = { progress: ph.progress, phase: ph.label };
      // A new phase owns its own step budget.
      s.buildSteps = 0;
    }
  }
  for (const _ of chunk.matchAll(/#\d+ DONE/g)) noteBuildStep(s);
}

/**
 * Move the bar while a build is running.
 *
 * BuildKit numbers each step it finishes, but how many there will be is not
 * known until it ends, so this approaches the next phase without ever
 * reaching it — the bar keeps moving, and it still cannot claim a phase that
 * has not started. Only applies while the build phase is the furthest one
 * reached; every other phase has a real marker of its own.
 */
function noteBuildStep(s: OpenbotOpStore): void {
  const phases = phasesFor(s.op);
  const index = phases.findIndex((ph) => ph.label.startsWith('Building'));
  if (index < 0 || !s.peak) return;
  const build = phases[index];
  const next = phases[index + 1];
  if (!next || s.peak.phase !== build.label) return;

  const ceiling = next.progress - 1;
  const room = ceiling - build.progress;
  if (room <= 0) return;
  s.buildSteps += 1;
  const advanced = build.progress + Math.round(room * (1 - Math.exp(-s.buildSteps / 20)));
  if (advanced > s.peak.progress) s.peak = { progress: Math.min(advanced, ceiling), phase: build.label };
}

function computeProgressAndPhase(s: OpenbotOpStore): { progress: number; phase: string } {
  if (s.state === 'idle') return { progress: 0, phase: 'Idle' };
  if (s.state === 'success') {
    if (s.op === 'uninstall') return { progress: 100, phase: 'Removed' };
    if (s.op === 'intelligence-up') return { progress: 100, phase: 'OpenBot app running' };
    if (s.op === 'intelligence-down') return { progress: 100, phase: 'OpenBot app stopped' };
    if (s.op === 'stack-down') return { progress: 100, phase: 'Stopped' };
    if (s.op === 'stack-up') return { progress: 100, phase: 'Running' };
    return { progress: 100, phase: 'Installed' };
  }

  const { progress, phase } = s.peak ?? { progress: 2, phase: 'Starting…' };
  if (s.state === 'error') return { progress, phase: 'Failed' };
  return { progress: Math.min(progress, 97), phase };
}

export interface OpenbotOpStatus {
  op: OpenbotOp | null;
  state: OpenbotOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

export function getOpenbotOpStatus(): OpenbotOpStatus {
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
  op: OpenbotOp,
  script: string,
  onSuccess: () => void,
): { ok: boolean; error?: string; state: OpenbotOpState } {
  const s = store();
  if (s.state === 'running') return { ok: true, state: 'running' };

  if (prepareScriptCwd(op, OPENBOT_DIR) === 'noop-not-installed') {
    // Never installed (or already removed): nothing to tear down. Without this
    // the spawn below fails with `spawn bash ENOENT` because the cwd is gone.
    s.op = op;
    s.startedAt = Date.now();
    s.finishedAt = s.startedAt;
    s.log = ['[Cortex] openbot is not installed; nothing to remove.'];
    appendInstallLog(OPENBOT_PRODUCT_ID, logActionFor(op), 'not installed; nothing to do');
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
  s.peak = null;
  s.buildSteps = 0;

  appendInstallLog(OPENBOT_PRODUCT_ID, logActionFor(op), 'started');

  const { command, args } = openbotShellInvocation(script);
  const child = spawn(command, args, {
    cwd: OPENBOT_DIR,
    env: { ...process.env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    notePhase(s, text);
    pushLog(s, text);
    appendInstallLogOutput(OPENBOT_PRODUCT_ID, logStreamFor(op), 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(OPENBOT_PRODUCT_ID, logStreamFor(op), 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    appendInstallLog(OPENBOT_PRODUCT_ID, logActionFor(op), `failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    if (code === 0) {
      try {
        onSuccess();
        s.state = 'success';
        appendInstallLog(OPENBOT_PRODUCT_ID, logActionFor(op), 'succeeded');
      } catch (e) {
        s.state = 'error';
        s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
        appendInstallLog(OPENBOT_PRODUCT_ID, logActionFor(op), `succeeded but failed to record: ${s.error}`);
      }
    } else {
      s.state = 'error';
      s.error = s.error || `That step exited with code ${code}`;
      appendInstallLog(OPENBOT_PRODUCT_ID, logActionFor(op), `failed: exited with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

/**
 * Test seams for the progress high-water mark.
 *
 * Exported rather than reached through a spawned install, because the bug they
 * exist to catch only shows up after thousands of build lines have pushed the
 * phase markers out of the rolling log window — which is not something a test
 * should have to produce for real.
 */
export function __notePhaseForTest(store: OpenbotOpStore, chunk: string): void {
  notePhase(store, chunk);
}

export function __progressForTest(store: OpenbotOpStore): number {
  return computeProgressAndPhase(store).progress;
}

export function startOpenbotInstall(): { ok: boolean; error?: string; state: OpenbotOpState } {
  const current = store();
  if (current.state === 'running') return { ok: true, state: 'running' };

  const blocker = checkOpenbotPrerequisites();
  if (blocker) {
    const now = Date.now();
    current.op = 'install';
    current.state = 'error';
    current.startedAt = now;
    current.finishedAt = now;
    current.error = blocker;
    current.log = [`[Cortex] ${blocker}`];
    current.peak = null;
    current.proc = undefined;
    appendInstallLog(OPENBOT_PRODUCT_ID, 'install', `preflight failed: ${blocker}`);
    return { ok: false, error: blocker, state: 'error' };
  }

  try {
    writeOpenbotFiles();
  } catch (error) {
    const s = store();
    s.op = 'install';
    s.state = 'error';
    s.error = error instanceof Error ? error.message : 'Could not stage the OpenBot stack';
    s.finishedAt = Date.now();
    appendInstallLog(OPENBOT_PRODUCT_ID, 'install', `failed to stage: ${s.error}`);
    return { ok: false, error: s.error, state: 'error' };
  }

  const config = loadOpenbotConfig();
  return runOp('install', openbotInstallScript(config.supervisorPort), () => setInstalledFlag(true));
}

/**
 * Removes the stack and everything every bot accumulated.
 *
 * A bot's container, browser profile and `/workspace` are the bot — logins it
 * signed into and files it produced — so the uninstall says so plainly in the
 * product description rather than quietly leaving gigabytes of Docker volumes
 * behind. The pinned checkout goes too; it is a build input, re-fetchable, and
 * the largest thing on disk after the images.
 */
export function startOpenbotUninstall(): { ok: boolean; error?: string; state: OpenbotOpState } {
  const config = loadOpenbotConfig();
  return runOp('uninstall', openbotUninstallScript(config.namespace), () => {
    setInstalledFlag(false);
    clearOpenbotLocalState();
  });
}

/**
 * Build and start the full OpenBot app, once somebody has supplied a key.
 *
 * Gated on the key rather than merely offered, because the container exits
 * without one — upstream's server refuses a partial Intelligence contract on
 * purpose, and a five-gigabyte build that ends in that refusal is the worst
 * possible way to find out.
 */
export function startOpenbotIntelligence(): { ok: boolean; error?: string; state: OpenbotOpState } {
  const current = store();
  if (current.state === 'running') return { ok: true, state: 'running' };

  if (!openbotInstalledOnDisk()) {
    return { ok: false, error: 'Install OpenBot first.', state: 'error' };
  }
  const config = loadOpenbotConfig();
  if (!intelligenceConfigured(config)) {
    return {
      ok: false,
      error: 'Add a CopilotKit Intelligence API key and licence token first. Both are needed: OpenBot refuses to start on half of them.',
      state: 'error',
    };
  }
  // The env file carries the key, and it is rewritten from the saved config —
  // so a key pasted after the install still reaches the container.
  try {
    writeOpenbotFiles();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not stage the stack', state: 'error' };
  }
  return runOp('intelligence-up', openbotIntelligenceUpScript(config.appPort), () => {});
}

/** Stop it, keeping its database. The uninstall is what discards that. */
export function stopOpenbotIntelligence(): { ok: boolean; error?: string; state: OpenbotOpState } {
  return runOp('intelligence-down', openbotIntelligenceDownScript(), () => {});
}

/**
 * Stop every bot's computer and the supervisor, keeping every login and file.
 *
 * Distinct from uninstall in exactly the way "Stop browser" on a single bot is
 * distinct from "Reset": this is reversible. Nothing is removed, nothing is
 * rebuilt when it comes back — see `openbotStopAllScript`.
 */
export function startOpenbotStackDown(): { ok: boolean; error?: string; state: OpenbotOpState } {
  const config = loadOpenbotConfig();
  return runOp('stack-down', openbotStopAllScript(config.namespace), () => {});
}

/** Bring the supervisor back. Bots stay stopped until a session asks for one. */
export function startOpenbotStackUp(): { ok: boolean; error?: string; state: OpenbotOpState } {
  if (!openbotInstalledOnDisk()) {
    return { ok: false, error: 'Install OpenBot first.', state: 'error' };
  }
  const config = loadOpenbotConfig();
  return runOp('stack-up', openbotStartAllScript(config.supervisorPort), () => {});
}

function openbotInstalledOnDisk(): boolean {
  return fs.existsSync(OPENBOT_COMPOSE_FILE);
}

function clearOpenbotLocalState(): void {
  /*
   * The product choice goes with the product.
   *
   * `surface` records which of the two OpenBots this deployment is, and the
   * dashboard shows its first-run question only while nobody has answered.
   * Left behind, a reinstall would silently inherit a decision made about an
   * installation that no longer exists — and somebody who uninstalled to start
   * over would never be asked again. Nulling it is what makes "uninstall" mean
   * back to the beginning.
   *
   * Only that field. The bot ceiling, the memory ceiling and the port are
   * settings about this machine rather than about the install, and they are
   * the same answers next time.
   */
  try {
    saveOpenbotConfig({ surface: null });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(OPENBOT_PRODUCT_ID, 'uninstall', `could not clear the product choice: ${detail}`);
  }

  // The tokens authenticated containers that no longer exist. Dropping the file
  // makes the next install generate fresh ones (writeOpenbotFiles only reuses
  // what it finds).
  try {
    fs.rmSync(OPENBOT_ENV_FILE, { force: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(OPENBOT_PRODUCT_ID, 'uninstall', `could not remove openbot.env: ${detail}`);
  }
  try {
    fs.rmSync(OPENBOT_REPO_DIR, { recursive: true, force: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(OPENBOT_PRODUCT_ID, 'uninstall', `could not remove the source checkout: ${detail}`);
  }
  // The compose file is what `openbotInstalled()` checks, so it goes last and
  // its removal is what makes the uninstall visible to the rest of Cortex.
  try {
    fs.rmSync(OPENBOT_COMPOSE_FILE, { force: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(OPENBOT_PRODUCT_ID, 'uninstall', `could not remove docker-compose.yml: ${detail}`);
  }
}

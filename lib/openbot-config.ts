import fs from 'fs';
import {
  OPENBOT_COMPOSE_FILE,
  OPENBOT_CONFIG_FILE,
  OPENBOT_DATA_DIR,
  OPENBOT_DIR,
  OPENBOT_ENV_FILE,
} from './paths';
import { loadSettings } from './settings';
import { OPENBOT_PRODUCT_ID } from './appstore';
import { appendInstallLog } from './install-log';
import { openbotRestartScript, openbotShellInvocation } from './openbot-shell';
import { spawn } from 'child_process';
import { managedAppServicePorts } from './appstore/port-leases';

// Owner-only local configuration for the OpenBot app.
//
// The two secrets — SUPERVISOR_TOKEN and COMPUTER_TOKEN — are NOT here. They
// are generated once by the installer into `openbot.env`, which is the file
// Docker Compose already has to read, and are surfaced from there rather than
// copied into a second place that could drift out of step with the containers.

// Fresh installs use the active product's production Store block. Existing
// generated environments retain their recorded ports instead of moving a live
// Compose stack without a rollback transaction.

/**
 * How many bot computers may run at once.
 *
 * Five, because each one is a container holding its own Chromium: a few
 * hundred megabytes idle, well over a gigabyte with real pages open — so this
 * is a real commitment of host memory, not a free dial. The ceiling is
 * enforced in Cortex rather than in the supervisor, which has no opinion on
 * how many bots a host can afford — see `openbot-client.ts`. Still adjustable
 * from Settings (1-8) for a host that can't afford five, or wants more.
 */
const DEFAULT_CONTAINER_CAP = 5;

/** Per-container memory ceiling handed to the supervisor. 2 GiB. */
const DEFAULT_MEMORY_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * Namespaces every container and volume the supervisor derives.
 *
 * Deliberately not upstream's `openbot` default: a hand-run OpenBot on the same
 * Docker host would otherwise derive the same names for the same bot id, and
 * each stack would treat the other's containers as its own — including on
 * uninstall, which removes by label.
 */
const DEFAULT_NAMESPACE = 'cortexopenbot';

function managedDefaultPorts(): { supervisor: number; app: number } {
  return managedAppServicePorts(OPENBOT_PRODUCT_ID, ['supervisor', 'app']);
}

const DEFAULT_INTELLIGENCE_API_URL = 'https://api.intelligence.copilotkit.ai';
const DEFAULT_INTELLIGENCE_WS_URL = 'wss://realtime.intelligence.copilotkit.ai';

/**
 * CopilotKit Intelligence, when somebody supplies it.
 *
 * OpenBot's own server refuses to boot without all four of these
 * (server/src/config.ts: "CopilotKit Intelligence is required and is not
 * configured"), which is why Cortex runs the two services that do not need it
 * by default. Fill these in and the full OpenBot — its channels, its agent
 * roster, its chat — becomes available as a second container alongside them.
 *
 * The two URLs have defaults because upstream's own .env.example says to leave
 * them alone: they point at the managed service, and self-hosting Intelligence
 * is an Enterprise Helm deployment rather than something to type here.
 */
export interface IntelligenceConfig {
  apiUrl: string;
  gatewayWsUrl: string;
  /** `cpk-…`, from the CopilotKit CLI or the project's API Keys page. Secret. */
  apiKey: string;
  /** Also from the CLI (`copilotkit license --write`). Secret. */
  licenseToken: string;
  /**
   * The key the bots actually think with. Secret.
   *
   * Separate from the two above and easy to mistake for them: CopilotKit
   * Intelligence supplies threads, memory and realtime, but NO model —
   * upstream says so plainly ("no model ships in the box"). Without this the
   * full OpenBot starts, accepts a message, and answers "Model credential is
   * not configured", which reads like a broken install rather than a missing
   * setting. Written out as OPENAI_API_KEY.
   */
  modelApiKey: string;
  /**
   * Where that key is spent. Empty means OpenAI itself; set it to any endpoint
   * speaking the same `/v1/chat/completions` API — a gateway, a proxy, or a
   * model on your own hardware. Not a secret, so it is echoed back.
   */
  modelBaseUrl: string;
}

export interface OpenbotConfig {
  supervisorPort: number;
  containerCap: number;
  memoryBytes: number;
  namespace: string;
  /** Where the full OpenBot app answers, when it is running. */
  appPort: number;
  /**
   * Which of the two products this deployment is. Chosen once, changeable.
   *
   * `null` means nobody has been asked yet, which is what the dashboard's
   * first-run screen keys off. It is NOT a synonym for 'cortex': the two look
   * the same in the window and differ in whether the person has decided.
   *
   * This used to be inferred — a deployment with a CopilotKit key got the full
   * OpenBot, one without got Cortex's dashboard. That made saving a key a
   * silent, un-undoable swap of the whole window, and left somebody who wanted
   * both a key and this dashboard with no way to say so.
   */
  surface: OpenbotSurface;
  intelligence: IntelligenceConfig;
}

/** `null` until the first-run screen has been answered. */
export type OpenbotSurface = 'cortex' | 'copilot' | null;

export interface OpenbotConfigView extends Omit<OpenbotConfig, 'intelligence'> {
  installed: boolean;
  supervisorUrl: string;
  tokens: { configured: boolean; storage: 'owner-only-local-file' };
  /** The secrets are never echoed back — only whether they are there. */
  intelligence: {
    apiUrl: string;
    gatewayWsUrl: string;
    apiKeyConfigured: boolean;
    licenseTokenConfigured: boolean;
    modelApiKeyConfigured: boolean;
    modelBaseUrl: string;
    /** True when the full OpenBot app can be started. */
    available: boolean;
    appUrl: string;
  };
  /**
   * The AG-UI endpoint a coworker can be pointed at to think with Cortex's own
   * CLI instead of a model credential. Shown so it can be pasted into
   * OpenBot's "Agent endpoint" field, and host-qualified for the container
   * that dials it rather than for this page.
   */
  agUi: { url: string; tokenConfigured: boolean };
}

function defaultIntelligence(): IntelligenceConfig {
  return {
    apiUrl: DEFAULT_INTELLIGENCE_API_URL,
    gatewayWsUrl: DEFAULT_INTELLIGENCE_WS_URL,
    apiKey: '',
    licenseToken: '',
    modelApiKey: '',
    modelBaseUrl: '',
  };
}

function defaultConfig(): OpenbotConfig {
  const managed = managedDefaultPorts();
  const existing = readOpenbotEnv();
  const existingSupervisor = Number(existing.SUPERVISOR_PORT);
  const existingApp = Number(existing.OPENBOT_APP_PORT);
  return {
    supervisorPort: Number.isInteger(existingSupervisor) && existingSupervisor > 0 && existingSupervisor < 65536
      ? existingSupervisor : managed.supervisor,
    containerCap: DEFAULT_CONTAINER_CAP,
    memoryBytes: DEFAULT_MEMORY_BYTES,
    namespace: DEFAULT_NAMESPACE,
    appPort: Number.isInteger(existingApp) && existingApp > 0 && existingApp < 65536
      ? existingApp : managed.app,
    surface: null,
    intelligence: defaultIntelligence(),
  };
}

/** Anything that is not one of the two names is "not asked yet". */
function normalizeSurface(value: unknown): OpenbotSurface {
  return value === 'cortex' || value === 'copilot' ? value : null;
}

function normalizeUrl(value: unknown, fallback: string, protocols: string[]): string {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    const url = new URL(value.trim());
    if (!protocols.includes(url.protocol)) return fallback;
    return url.toString().replace(/\/$/, '');
  } catch {
    return fallback;
  }
}

function normalizeIntelligence(raw: unknown): IntelligenceConfig {
  const record = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
  return {
    apiUrl: normalizeUrl(record.apiUrl, DEFAULT_INTELLIGENCE_API_URL, ['http:', 'https:']),
    gatewayWsUrl: normalizeUrl(record.gatewayWsUrl, DEFAULT_INTELLIGENCE_WS_URL, ['ws:', 'wss:']),
    apiKey: typeof record.apiKey === 'string' ? record.apiKey.trim() : '',
    licenseToken: typeof record.licenseToken === 'string' ? record.licenseToken.trim() : '',
    modelApiKey: typeof record.modelApiKey === 'string' ? record.modelApiKey.trim() : '',
    modelBaseUrl: typeof record.modelBaseUrl === 'string' ? record.modelBaseUrl.trim() : '',
  };
}

function ensureDataDir(): void {
  fs.mkdirSync(OPENBOT_DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(OPENBOT_DATA_DIR, 0o700); } catch { /* best effort */ }
}

function normalizePort(value: unknown): number {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : managedDefaultPorts().supervisor;
}

/**
 * The cap is clamped rather than validated away.
 *
 * A zero would make the product inert with no way to tell from the dashboard
 * why nothing starts, and there is no host on which twelve Chromium containers
 * is a setting somebody meant.
 */
function normalizeCap(value: unknown): number {
  const cap = Number(value);
  if (!Number.isInteger(cap)) return DEFAULT_CONTAINER_CAP;
  return Math.min(Math.max(cap, 1), 8);
}

function normalizeMemory(value: unknown): number {
  const bytes = Number(value);
  if (!Number.isInteger(bytes)) return DEFAULT_MEMORY_BYTES;
  // Below 512 MiB Chromium does not start; above 16 GiB the ceiling is not one.
  return Math.min(Math.max(bytes, 512 * 1024 * 1024), 16 * 1024 * 1024 * 1024);
}

/** Same character rule the supervisor holds its namespace to, applied before it gets there. */
function normalizeAppPort(value: unknown): number {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : managedDefaultPorts().app;
}

function normalizeNamespace(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_NAMESPACE;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(trimmed) || trimmed.length > 64) return DEFAULT_NAMESPACE;
  return trimmed;
}

export function loadOpenbotConfig(): OpenbotConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(OPENBOT_CONFIG_FILE, 'utf8'));
    return {
      supervisorPort: normalizePort(raw?.supervisorPort),
      containerCap: normalizeCap(raw?.containerCap),
      memoryBytes: normalizeMemory(raw?.memoryBytes),
      namespace: normalizeNamespace(raw?.namespace),
      appPort: normalizeAppPort(raw?.appPort),
      surface: normalizeSurface(raw?.surface),
      intelligence: normalizeIntelligence(raw?.intelligence),
    };
  } catch {
    return defaultConfig();
  }
}

export function saveOpenbotConfig(input: unknown): OpenbotConfigView {
  const current = loadOpenbotConfig();
  const record = (input && typeof input === 'object') ? input as Record<string, unknown> : {};
  const config: OpenbotConfig = {
    supervisorPort: record.supervisorPort === undefined ? current.supervisorPort : normalizePort(record.supervisorPort),
    containerCap: record.containerCap === undefined ? current.containerCap : normalizeCap(record.containerCap),
    memoryBytes: record.memoryBytes === undefined ? current.memoryBytes : normalizeMemory(record.memoryBytes),
    // The namespace names containers and volumes that already exist. Changing
    // it would orphan every running bot rather than rename it, so it is read
    // from disk and never taken from a request.
    namespace: current.namespace,
    appPort: record.appPort === undefined ? current.appPort : normalizeAppPort(record.appPort),
    // An absent field leaves the choice alone; only an explicit 'cortex' or
    // 'copilot' sets it. That means a form saving the bot ceiling cannot
    // accidentally un-answer the first-run question by omitting this.
    surface: record.surface === undefined ? current.surface : normalizeSurface(record.surface),
    intelligence: mergeIntelligence(current.intelligence, record.intelligence),
  };
  ensureDataDir();
  fs.writeFileSync(OPENBOT_CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(OPENBOT_CONFIG_FILE, 0o600); } catch { /* best effort */ }
  return getOpenbotConfigView();
}

/**
 * Apply an Intelligence patch without ever needing the secrets sent back.
 *
 * The view below reports the two keys as `{configured}` and never their value,
 * so a form editing anything else has nothing to send for them. An absent field
 * therefore means "leave it alone", and clearing one is an explicit act.
 */
function mergeIntelligence(current: IntelligenceConfig, patch: unknown): IntelligenceConfig {
  if (!patch || typeof patch !== 'object') return current;
  const record = patch as Record<string, unknown>;
  const secret = (key: 'apiKey' | 'licenseToken' | 'modelApiKey') => {
    if (record[`clear${key[0].toUpperCase()}${key.slice(1)}`] === true) return '';
    const supplied = typeof record[key] === 'string' ? (record[key] as string).trim() : '';
    return supplied || current[key];
  };
  return {
    apiUrl: record.apiUrl === undefined ? current.apiUrl : normalizeUrl(record.apiUrl, DEFAULT_INTELLIGENCE_API_URL, ['http:', 'https:']),
    gatewayWsUrl: record.gatewayWsUrl === undefined ? current.gatewayWsUrl : normalizeUrl(record.gatewayWsUrl, DEFAULT_INTELLIGENCE_WS_URL, ['ws:', 'wss:']),
    apiKey: secret('apiKey'),
    licenseToken: secret('licenseToken'),
    modelApiKey: secret('modelApiKey'),
    // Cleared by sending an empty string, unlike the secrets: "back to
    // OpenAI" has to be expressible, and there is nothing to protect here.
    modelBaseUrl: record.modelBaseUrl === undefined
      ? current.modelBaseUrl
      : String(record.modelBaseUrl ?? '').trim(),
  };
}

/**
 * Is the full OpenBot available at all?
 *
 * Both secrets, or neither. Upstream refuses to boot on a partial contract on
 * the grounds that somebody meant to configure it and got it wrong, and there
 * is no reason for Cortex to start a container that will exit saying so.
 */
export function intelligenceConfigured(config: OpenbotConfig = loadOpenbotConfig()): boolean {
  return config.intelligence.apiKey.length > 0 && config.intelligence.licenseToken.length > 0;
}

/** Where the full OpenBot app answers. */
export function openbotAppUrl(config: OpenbotConfig = loadOpenbotConfig()): string {
  return `http://127.0.0.1:${config.appPort}`;
}

export function supervisorUrl(config: OpenbotConfig = loadOpenbotConfig()): string {
  return `http://127.0.0.1:${config.supervisorPort}`;
}

/** Installed once the flag is set and the compose file is staged. */
export function openbotInstalled(): boolean {
  return loadSettings().installedProducts[OPENBOT_PRODUCT_ID] === true
    && fs.existsSync(OPENBOT_COMPOSE_FILE);
}

const ENV_LINE_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/** Parse `openbot.env` into a key→value map. Best effort: a missing file is an empty map. */
export function readOpenbotEnv(): Record<string, string> {
  try {
    const values: Record<string, string> = {};
    for (const line of fs.readFileSync(OPENBOT_ENV_FILE, 'utf8').split(/\r?\n/)) {
      const match = line.match(ENV_LINE_RE);
      if (match) values[match[1]] = match[2];
    }
    return values;
  } catch {
    return {};
  }
}

/**
 * The two secrets the running containers were started with.
 *
 * Read from `openbot.env` on every call rather than cached: a Repair rewrites
 * that file, and a cached token would authenticate against containers that no
 * longer accept it, which presents as every bot being unreachable at once.
 */
export function openbotTokens(): { supervisor: string; computer: string } {
  const env = readOpenbotEnv();
  return {
    supervisor: env.SUPERVISOR_TOKEN ?? '',
    computer: env.COMPUTER_TOKEN ?? '',
  };
}

export function getOpenbotConfigView(): OpenbotConfigView {
  const config = loadOpenbotConfig();
  const tokens = openbotTokens();
  const { intelligence, ...rest } = config;
  return {
    ...rest,
    installed: openbotInstalled(),
    supervisorUrl: supervisorUrl(config),
    tokens: {
      configured: tokens.supervisor.length > 0 && tokens.computer.length > 0,
      storage: 'owner-only-local-file',
    },
    intelligence: {
      apiUrl: intelligence.apiUrl,
      gatewayWsUrl: intelligence.gatewayWsUrl,
      apiKeyConfigured: intelligence.apiKey.length > 0,
      licenseTokenConfigured: intelligence.licenseToken.length > 0,
      modelApiKeyConfigured: intelligence.modelApiKey.length > 0,
      modelBaseUrl: intelligence.modelBaseUrl,
      available: intelligenceConfigured(config),
      appUrl: openbotAppUrl(config),
    },
    agUi: {
      url: `http://host.docker.internal:${process.env.PORT || '3000'}/api/openbot/ag-ui`,
      tokenConfigured: Boolean(readOpenbotEnv().MANAGED_AGENT_TOKEN),
    },
  };
}

/**
 * Apply changed settings to the running stack.
 *
 * `up -d` rather than `restart`, because a changed memory ceiling or port is in
 * the compose environment and `restart` would start the same container again
 * with the old values.
 */
export function restartOpenbotStack(): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    if (!fs.existsSync(OPENBOT_COMPOSE_FILE)) {
      resolve({ ok: false, error: 'OpenBot is not installed.' });
      return;
    }
    appendInstallLog(OPENBOT_PRODUCT_ID, 'restart', 'restarting supervisor');
    const { command, args } = openbotShellInvocation(openbotRestartScript());
    const child = spawn(command, args, {
      cwd: OPENBOT_DIR,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let errorOutput = '';
    child.stderr?.on('data', (chunk) => { errorOutput += chunk.toString(); });
    child.on('error', (error) => resolve({ ok: false, error: error.message }));
    child.on('close', (code) => {
      if (code === 0) {
        appendInstallLog(OPENBOT_PRODUCT_ID, 'restart', 'supervisor restarted');
        resolve({ ok: true });
        return;
      }
      const message = errorOutput.trim().split('\n').pop() || `Restart exited with code ${code}`;
      appendInstallLog(OPENBOT_PRODUCT_ID, 'restart', `failed: ${message}`);
      resolve({ ok: false, error: message });
    });
  });
}

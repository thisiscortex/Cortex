import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { W3I_HEDGE_FUND_PRODUCT_ID } from './appstore';
import { loadSettings } from './settings';
import type { EngineKind } from './engines/types';
import { codexGet } from './codex-web';
import { fetchCodexPluginCatalog, type CodexCatalogPlugin } from './codex-plugin-catalog';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { metaApiSecretEnvKeys, scrubMetaApiSecrets } from './meta-model-api/config';
import { CLAUDE_NO_AUTO_UPDATE_ENV, CODEX_HOME_DIR, CORTEX_DATA_DIR, DOPAMINE_CURRENT_DIR, DOPAMINE_INSTALL_STATE_FILE, findClaudeBin, findCodexBin, META_CODEX_HOME } from './paths';
import { listAntigravityMcpServers } from './antigravity-mcp-manager';
import { localMcpRuntimeAvailable } from './mcp-local-runtime';
import { aiTraderMcpInstallAvailable } from './ai-trader-mcp';

/**
 * Manages each provider's MCP servers by delegating to the CLI's own `mcp`
 * subcommands (`claude mcp …` / `codex mcp …`) rather than hand-editing
 * ~/.claude.json / ~/.codex/config.toml. The CLIs own the config format
 * (there is no TOML parser in this repo) and `list` health-checks servers, so
 * shelling out gives correct status for free. Backs the composer's `/mcp`
 * manager modal (see components/McpManagerModal.tsx).
 */
export type McpTransport = 'stdio' | 'http';
export type McpStatus = 'connected' | 'failed' | 'pending' | 'disabled' | 'needs_auth' | 'unknown';

export interface McpServer {
  name: string;
  transport: McpTransport;
  // stdio: command (+ args joined for display); http: the endpoint url.
  command?: string;
  url?: string;
  status: McpStatus;
  provider: EngineKind;
  // False for plugin-provided servers, which the plugin system owns — they
  // appear in `mcp list` but can't be removed via `mcp remove`. The UI hides
  // the delete button for these to avoid a guaranteed-to-fail action.
  removable: boolean;
  // For plugin-provided servers: the owning plugin's id (`name@marketplace`),
  // so the UI can offer disabling/uninstalling that plugin instead. Undefined
  // for regular servers.
  pluginId?: string;
  // Set for servers the local CLI can't remove because something else owns them:
  // 'claude.ai' connectors are synced from the claude.ai account (managed on the
  // web). The UI shows an explanatory note instead of a dead Disconnect button.
  managedBy?: 'claude.ai';
}

// A Claude plugin can be re-enabled, turned off (reversible), or uninstalled.
export type PluginAction = 'enable' | 'disable' | 'uninstall';
export type PluginManageAction = PluginAction | 'install';

export interface PluginEntry {
  id: string;
  name: string;
  marketplace: string;
  version?: string;
  description?: string;
  installed: boolean;
  enabled: boolean;
  installPolicy?: string;
  authPolicy?: string;
  appId?: string;
  appUrl?: string;
  appAccessible?: boolean;
  appConnected?: boolean;
  appConnectionError?: string;
  logoUrl?: string;
  // Catalog metadata (Codex): human name, long text, publisher, category, and
  // whether the server features it.
  displayName?: string;
  longDescription?: string;
  developerName?: string;
  category?: string;
  featured?: boolean;
  // Claude marketplace popularity (install count); sorts the Available list.
  installCount?: number;
  provider: EngineKind;
}

export interface McpServerInput {
  name: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
}

// Charset for a *new* server name entered by the user. Kept conservative.
const NEW_NAME_RE = /^[A-Za-z0-9_-]+$/;
// Accepted when referencing an *existing* server (e.g. remove). The CLIs mint
// names with colons (`plugin:telegram:telegram`), dots, and even spaces
// (`claude.ai Gmail`), so allow any non-control, non-empty string. The name is
// passed as its own execFile argv token (no shell), so this only rejects
// control-char junk — it isn't an injection gate.
// eslint-disable-next-line no-control-regex
const EXISTING_NAME_RE = /^[^\x00-\x1f]+$/;
const CACHE_TTL_MS = 5000;
const cache = new Map<EngineKind, { at: number; aiTraderInstalled: boolean; w3iHedgeFundInstalled: boolean; servers: McpServer[] }>();
const pluginCache = new Map<EngineKind, { at: number; plugins: PluginEntry[] }>();
const pluginInflight = new Map<EngineKind, Promise<PluginEntry[]>>();
const PLUGIN_LIST_TIMEOUT_MS = 8_000;
const CHATGPT_APP_LOOKUP_TIMEOUT_MS = 5_000;
const AI_TRADER_MCP_NAMES = ['ai_trader', 'aiTrader', 'ai-trader'];
const W3I_HEDGE_FUND_MCP_NAMES = ['w3i_hedge_fund', 'w3iHedgeFund', 'w3i-hedge-fund'];

function unsupportedProviderLabel(provider: EngineKind): string {
  if (provider === 'meta') return 'Meta';
  if (provider === 'grok') return 'Grok';
  if (provider === 'antigravity') return 'Antigravity';
  if (provider === 'kimi') return 'Kimi';
  return provider;
}

export interface McpProviderCliContext {
  binPath: string;
  env: NodeJS.ProcessEnv;
  flavor: 'claude' | 'codex';
  /** Meta intentionally has no ChatGPT app-directory/auth integration. */
  chatgptApps: boolean;
  codexHome?: string;
}

export function mcpProviderCliContext(provider: EngineKind): McpProviderCliContext {
  if (provider === 'antigravity' || provider === 'grok' || provider === 'kimi') {
    throw new Error(`${unsupportedProviderLabel(provider)} does not expose Cortex-managed MCP commands.`);
  }
  if (provider === 'meta') {
    const env: NodeJS.ProcessEnv = scrubLocalConciergeProviderEnvironment({ ...process.env });
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'CODEX_HOME') delete env[key];
    env.CODEX_HOME = META_CODEX_HOME;
    for (const key of metaApiSecretEnvKeys()) delete env[key];
    return {
      binPath: findCodexBin(),
      env,
      flavor: 'codex',
      chatgptApps: false,
      codexHome: META_CODEX_HOME,
    };
  }
  if (provider === 'codex') {
    const env = scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets<NodeJS.ProcessEnv>({ ...process.env }));
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'CODEX_HOME') delete env[key];
    env.CODEX_HOME = CODEX_HOME_DIR;
    return {
      binPath: findCodexBin(),
      env,
      flavor: 'codex',
      chatgptApps: true,
    };
  }
  return {
    binPath: findClaudeBin(),
    env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets<NodeJS.ProcessEnv>({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV })),
    flavor: 'claude',
    chatgptApps: false,
  };
}

// Removes ANSI SGR/color escape sequences the CLIs emit in error output.
function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

function mcpArgSecrets(args: string[]): string[] {
  const secrets: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--env' && typeof args[index + 1] === 'string') {
      const separator = args[index + 1].indexOf('=');
      if (separator >= 0) secrets.push(args[index + 1].slice(separator + 1));
    }
    if (args[index] !== 'add-json' || typeof args[index + 2] !== 'string') continue;
    try {
      const parsed = JSON.parse(args[index + 2]);
      if (parsed?.env && typeof parsed.env === 'object' && !Array.isArray(parsed.env)) {
        for (const value of Object.values(parsed.env)) if (typeof value === 'string') secrets.push(value);
      }
    } catch { /* The provider CLI owns malformed JSON errors; there are no parsed secrets to redact. */ }
  }
  return secrets.filter(Boolean).sort((left, right) => right.length - left.length);
}

function redactMcpCliMessage(message: string, args: string[]): string {
  let redacted = message;
  for (const secret of mcpArgSecrets(args)) redacted = redacted.replaceAll(secret, '••••');
  return redacted;
}

function normalizeMcpName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// `codex plugin list --available --json` alone is already ~1.5MB and grows with
// the marketplace catalog, so Node's 1MB default fails these calls with ENOBUFS
// and silently empties the plugin list.
const CLI_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

// Runs a provider CLI subcommand, returning stdout. Throws with the CLI's own
// stderr on non-zero exit so callers can surface a useful message.
function runCli(provider: EngineKind, args: string[], timeout = 30_000): string {
  try {
    const context = mcpProviderCliContext(provider);
    return execFileSync(context.binPath, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
      maxBuffer: CLI_MAX_BUFFER_BYTES,
      env: context.env,
    });
  } catch (err: any) {
    const stderr = typeof err?.stderr === 'string' ? err.stderr : '';
    // CLIs color their errors; strip ANSI escapes so the modal shows clean text.
    const message = redactMcpCliMessage(
      stripAnsi(stderr).trim() || err?.message || `${provider} mcp command failed`,
      args,
    );
    throw new Error(message);
  }
}

// Async twin of runCli for the list path. `claude mcp list` health-checks every
// server and takes seconds; run synchronously it froze the whole Next server
// (every other route, including the My MCPs popup) while the manager loaded.
function runCliAsync(provider: EngineKind, args: string[], timeout = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let context: McpProviderCliContext;
    try {
      context = mcpProviderCliContext(provider);
    } catch (err) {
      reject(err);
      return;
    }
    execFile(context.binPath, args, {
      encoding: 'utf8',
      timeout,
      maxBuffer: CLI_MAX_BUFFER_BYTES,
      env: context.env,
    }, (err, stdout, stderr) => {
      if (!err) {
        resolve(stdout);
        return;
      }
      const message = redactMcpCliMessage(
        stripAnsi(typeof stderr === 'string' ? stderr : '').trim() || err.message || `${provider} mcp command failed`,
        args,
      );
      reject(new Error(message));
    });
  });
}

// Concurrent callers (the manager's initial load and a refresh) share one CLI run.
// A mutation bumps the generation so a list started before it can neither be
// shared with later callers nor write its stale result into the cache.
const inflight = new Map<EngineKind, Promise<McpServer[]>>();
const listGeneration = new Map<EngineKind, number>();

function invalidateMcpList(provider: EngineKind): void {
  cache.delete(provider);
  inflight.delete(provider);
  listGeneration.set(provider, (listGeneration.get(provider) ?? 0) + 1);
}

function readLegacyJson(file: string): any {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size <= 16 * 1024 * 1024) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* Missing or ambiguous evidence is ineligible for migration. */ }
  return null;
}

function matchesLegacyComputerMcp(entry: any): boolean {
  const env = entry?.env;
  if (typeof entry?.command !== 'string' || !/^node(?:\.exe)?$/i.test(path.basename(entry.command))
    || !Array.isArray(entry.args) || entry.args.length !== 1 || typeof entry.args[0] !== 'string'
    || !path.isAbsolute(entry.args[0]) || !env || Object.keys(env).length !== 1
    || env.ELECTRON_RUN_AS_NODE !== '1') return false;
  const roots = [CORTEX_DATA_DIR, path.join(os.homedir(), '.cortex-ai-sessions'), path.join(os.homedir(), '.claude-sessions')];
  const canonical = (value: string) => process.platform === 'win32' ? path.normalize(value).toLowerCase() : path.normalize(value);
  return roots.some(root => canonical(path.join(root, 'scripts', 'computer-mcp', 'server.mjs')) === canonical(entry.args[0]));
}

/** Packaged startup retries failed legacy cleanup without blocking the UI. */
export async function migrateLegacyMcpRegistrations(): Promise<void> {
  const name = 'computer_control';
  const claudeFile = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
  const claudeEntry = () => readLegacyJson(claudeFile)?.mcpServers?.[name];
  const attempt = async (provider: 'claude' | 'codex', run: () => Promise<void>) => {
    try { await run(); }
    catch { console.warn(`[legacy-mcp] ${provider} cleanup could not be verified; will retry on startup.`); }
  };
  await Promise.all([
    attempt('claude', async () => {
      if (!matchesLegacyComputerMcp(claudeEntry())) return;
      await runCliAsync('claude', ['mcp', 'remove', '-s', 'user', name], 8_000);
      if (matchesLegacyComputerMcp(claudeEntry())) throw new Error('Legacy registration remains');
      invalidateMcpList('claude');
    }),
    attempt('codex', async () => {
      const list = async () => JSON.parse(await runCliAsync('codex', ['mcp', 'list', '--json'], 8_000));
      if (fs.existsSync(path.join(CODEX_HOME_DIR, 'config.toml'))) {
        const obsolete = (entries: any[]) => entries.some(entry => entry?.name === name && matchesLegacyComputerMcp(entry.transport));
        if (obsolete(await list())) {
          await runCliAsync('codex', ['mcp', 'remove', name], 8_000);
          if (obsolete(await list())) throw new Error('Legacy registration remains');
          invalidateMcpList('codex');
        }
      }
      const receipt = readLegacyJson(DOPAMINE_INSTALL_STATE_FILE);
      if (receipt?.installed !== false || receipt?.providers?.codex?.state !== 'removed'
        || fs.existsSync(DOPAMINE_CURRENT_DIR)) return;
      const pluginId = 'dopamine-hyperliquid@dopamine-trading';
      const configFile = path.join(CODEX_HOME_DIR, 'config.toml');
      if (!fs.existsSync(configFile)) return;
      const readConfig = () => fs.readFileSync(configFile, 'utf8').replace(/\r\n/g, '\n');
      const config = readConfig();
      // Codex cannot list plugins when the recorded marketplace vanished.
      // Accept only its canonical local marketplace block, avoiding TOML
      // literals or alternate syntax that could make a text match ambiguous.
      const marketplaceHeader = '[marketplaces.dopamine-trading]';
      const marketplace = `${marketplaceHeader}\nsource_type = "local"\nsource = ${JSON.stringify(DOPAMINE_CURRENT_DIR)}`;
      const lines = config.split('\n');
      const at = lines.indexOf(marketplaceHeader);
      if (/"""|'''/.test(config) || at < 0 || at !== lines.lastIndexOf(marketplaceHeader)
        || lines.slice(at, at + 3).join('\n') !== marketplace || (lines[at + 3] || '').trim()) return;
      const pluginHeader = `[plugins."${pluginId}"]`;
      if (lines.includes(pluginHeader)) {
        await runCliAsync('codex', ['plugin', 'remove', pluginId, '--json'], 8_000);
        if (readConfig().split('\n').includes(pluginHeader)) throw new Error('Legacy plugin remains');
      }
      if (!readConfig().split('\n').some(line => /^\s*\[plugins\..*@dopamine-trading/.test(line))) {
        await runCliAsync('codex', ['plugin', 'marketplace', 'remove', 'dopamine-trading'], 8_000);
        if (readConfig().split('\n').includes(marketplaceHeader)) throw new Error('Legacy marketplace remains');
      }
      invalidateMcpList('codex');
    }),
  ]);
}

export async function listMcpServers(provider: EngineKind, options: { refresh?: boolean } = {}): Promise<McpServer[]> {
  if (provider === 'antigravity') return listAntigravityMcpServers();
  if (provider === 'grok' || provider === 'kimi') return [];
  if (options.refresh) cache.delete(provider);
  const aiTraderInstalled = isAiTraderInstalled();
  const w3iHedgeFundInstalled = isW3iHedgeFundInstalled();
  const cached = cache.get(provider);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS && cached.aiTraderInstalled === aiTraderInstalled && cached.w3iHedgeFundInstalled === w3iHedgeFundInstalled) return cached.servers;
  const pending = inflight.get(provider);
  if (pending && !options.refresh) return pending;
  const generation = listGeneration.get(provider) ?? 0;
  const run = (async () => {
    let servers: McpServer[];
    try {
      servers = provider === 'codex' || provider === 'meta' ? await listCodex(provider) : await listClaude();
    } catch {
      // A missing/broken binary shouldn't crash the picker — show an empty list.
      servers = [];
    }
    servers = maybeAppendAiTraderServer(provider, servers, aiTraderInstalled);
    servers = maybeAppendW3iHedgeFundServer(provider, servers, w3iHedgeFundInstalled);
    if ((listGeneration.get(provider) ?? 0) === generation) {
      cache.set(provider, { at: Date.now(), aiTraderInstalled, w3iHedgeFundInstalled, servers });
    }
    return servers;
  })();
  inflight.set(provider, run);
  try {
    return await run;
  } finally {
    if (inflight.get(provider) === run) inflight.delete(provider);
  }
}

function isW3iHedgeFundInstalled(): boolean {
  try {
    return loadSettings().installedProducts?.[W3I_HEDGE_FUND_PRODUCT_ID] === true;
  } catch {
    return false;
  }
}

function isAiTraderInstalled(): boolean {
  try {
    return aiTraderMcpInstallAvailable();
  } catch {
    return false;
  }
}

function maybeAppendAiTraderServer(provider: EngineKind, servers: McpServer[], aiTraderInstalled: boolean): McpServer[] {
  if (!aiTraderInstalled) return servers;
  const seen = new Set(servers.map((server) => normalizeMcpName(server.name)));
  if (AI_TRADER_MCP_NAMES.some((name) => seen.has(normalizeMcpName(name)))) return servers;
  const name = mcpProviderCliContext(provider).flavor === 'codex' ? 'aiTrader' : 'ai_trader';
  return [
    ...servers,
    {
      name,
      transport: 'stdio',
      command: 'App Store installed',
      status: 'unknown',
      provider,
      removable: false,
    },
  ];
}

function maybeAppendW3iHedgeFundServer(provider: EngineKind, servers: McpServer[], installed: boolean): McpServer[] {
  if (!installed) return servers;
  const seen = new Set(servers.map((server) => normalizeMcpName(server.name)));
  if (W3I_HEDGE_FUND_MCP_NAMES.some((name) => seen.has(normalizeMcpName(name)))) return servers;
  const name = mcpProviderCliContext(provider).flavor === 'codex' ? 'w3iHedgeFund' : 'w3i_hedge_fund';
  return [
    ...servers,
    {
      name,
      transport: 'stdio',
      command: 'App Store installed (read-only)',
      status: 'unknown',
      provider,
      removable: false,
    },
  ];
}

interface CodexPluginMcpOwner {
  pluginId: string;
  root: string;
  config: { command?: string; args?: string[]; url?: string };
}

function codexPluginMcpOwners(parsed: any): Map<string, CodexPluginMcpOwner> {
  const owners = new Map<string, CodexPluginMcpOwner>();
  if (!Array.isArray(parsed?.installed)) return owners;
  for (const plugin of parsed.installed) {
    const pluginId = typeof plugin?.pluginId === 'string' ? plugin.pluginId : '';
    const root = typeof plugin?.source?.path === 'string' ? plugin.source.path : '';
    if (!pluginId || !root || plugin?.installed === false) continue;
    let manifest: any;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    } catch {
      continue;
    }
    const servers = manifest?.mcpServers && typeof manifest.mcpServers === 'object'
      ? manifest.mcpServers
      : manifest;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) continue;
    for (const [name, config] of Object.entries(servers)) {
      if (config && typeof config === 'object' && !Array.isArray(config)) {
        owners.set(name, { pluginId, root, config });
      }
    }
  }
  return owners;
}

async function installedCodexPluginMcpOwners(
  provider: Extract<EngineKind, 'codex' | 'meta'>,
): Promise<Map<string, CodexPluginMcpOwner>> {
  try {
    return codexPluginMcpOwners(JSON.parse(await runCliAsync(provider, ['plugin', 'list', '--json'])));
  } catch {
    return new Map();
  }
}

function matchingCodexPluginOwner(transport: any, owner?: CodexPluginMcpOwner): CodexPluginMcpOwner | undefined {
  if (!owner) return undefined;
  const config = owner.config;
  if (typeof config.url === 'string') return config.url === transport.url ? owner : undefined;
  if (typeof config.command !== 'string') return undefined;
  const args = Array.isArray(config.args) ? config.args : [];
  const effectiveArgs = Array.isArray(transport.args) ? transport.args : [];
  const command = transport.command;
  const pluginRelativeCommand = config.command.startsWith('./') && typeof command === 'string'
    && typeof transport.cwd === 'string' && path.isAbsolute(transport.cwd)
    && path.resolve(transport.cwd, config.command) === command
    && transport.cwd.includes(`${path.sep}plugins${path.sep}cache${path.sep}`);
  return (config.command === command || expandPluginRoot(config.command, owner) === command || pluginRelativeCommand)
    && args.length === effectiveArgs.length
    && args.every((arg, i) => typeof arg === 'string' && (arg === effectiveArgs[i] || expandPluginRoot(arg, owner) === effectiveArgs[i]))
    ? owner : undefined;
}

function expandPluginRoot(value: string, owner?: CodexPluginMcpOwner): string | null {
  if (!value.includes('${PLUGIN_ROOT}')) return value;
  return owner ? value.replaceAll('${PLUGIN_ROOT}', owner.root) : null;
}

function codexStdioServerAvailable(transport: any, owner?: CodexPluginMcpOwner): boolean {
  const rawCommand = typeof transport?.command === 'string' ? transport.command : '';
  const rawCwd = typeof transport?.cwd === 'string' ? transport.cwd : '';
  const rawTransportText = [rawCommand, rawCwd, ...(Array.isArray(transport?.args) ? transport.args : [])]
    .filter((value): value is string => typeof value === 'string')
    .join('\n');
  if (!owner && rawTransportText.includes(`${path.sep}plugins${path.sep}cache${path.sep}`)) return false;
  const command = expandPluginRoot(rawCommand, owner);
  if (!command) return false;
  const rawArgs: string[] = Array.isArray(transport?.args)
    ? transport.args.filter((value: unknown): value is string => typeof value === 'string')
    : [];
  const args = rawArgs.map((value: string) => expandPluginRoot(value, owner));
  if (args.some((value: string | null) => value === null)) return false;
  const cwd = typeof transport?.cwd === 'string' && transport.cwd && transport.cwd !== '.'
    ? transport.cwd
    : owner?.root;
  const resolveCandidate = (value: string) => path.isAbsolute(value)
    ? value
    : path.resolve(cwd || process.cwd(), value);

  if (!localMcpRuntimeAvailable(command, args as string[], cwd || process.cwd(), typeof transport?.env?.PATH === 'string'
    ? { ...process.env, PATH: transport.env.PATH } : process.env)) return false;
  for (const value of args as string[]) {
    if (path.isAbsolute(value) && !fs.existsSync(value)) return false;
    if ((value.startsWith('./') || value.startsWith('../'))
      && /\.(?:c?js|mjs|py)$/i.test(value)
      && !fs.existsSync(resolveCandidate(value))) return false;
  }
  return true;
}

// `codex mcp list --json` → array of { name, enabled, transport: { type, command, args, url }, ... }.
async function listCodex(provider: Extract<EngineKind, 'codex' | 'meta'>): Promise<McpServer[]> {
  const [raw, pluginOwners] = await Promise.all([
    runCliAsync(provider, ['mcp', 'list', '--json']),
    installedCodexPluginMcpOwners(provider),
  ]);
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: any): McpServer[] => {
    const t = entry?.transport ?? {};
    const transport = normalizeTransport(t.type);
    const args = Array.isArray(t.args) ? t.args.filter((a: unknown) => typeof a === 'string') : [];
    const name = String(entry?.name ?? '');
    const pluginOwner = matchingCodexPluginOwner(t, pluginOwners.get(name));
    if (!name) return [];
    if (transport === 'stdio' && !codexStdioServerAvailable(t, pluginOwner)) return [];
    return [{
      name,
      transport,
      command: transport === 'stdio' ? [t.command, ...args].filter(Boolean).join(' ') : undefined,
      url: transport === 'stdio' ? undefined : (typeof t.url === 'string' ? t.url : undefined),
      status: entry?.enabled === false ? 'disabled' : 'unknown',
      provider,
      removable: !pluginOwner,
      pluginId: pluginOwner?.pluginId,
    }];
  });
}

function claudeStdioServerAvailable(target: string): boolean {
  try {
    const [command, ...args] = parseShellCommand(target);
    if (!command) return true;
    // Claude flattens argv. Try the longer executable prefixes when an
    // absolute command path containing spaces was printed without quotes.
    if (path.isAbsolute(command) && target.startsWith(command + ' ') && !fs.existsSync(command)) {
      return [...target.matchAll(/\s+/g)].some(({ index }) =>
        index > command.length && localMcpRuntimeAvailable(target.slice(0, index), [], process.cwd()));
    }
    return localMcpRuntimeAvailable(command, args, process.cwd());
  } catch {
    return true;
  }
}

// `claude mcp list` prints `Checking MCP server health…` then one line per
// server: `name: <command-or-url> - <status>`. No --json flag exists, so parse
// the text. Health status: ✔ Connected / ✗ Failed / ⏸ Pending approval.
async function listClaude(): Promise<McpServer[]> {
  const [raw, pluginByServer] = await Promise.all([runCliAsync('claude', ['mcp', 'list']), claudePluginServerMap()]);
  const servers: McpServer[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    // `<name>: <command-or-url> - <status>`. The name itself can contain colons
    // (e.g. `plugin:telegram:telegram`), so match lazily up to the first
    // colon-followed-by-whitespace — the real separator — not the first colon.
    const m = /^(.+?):\s+(.*?)\s+-\s+(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, rawName, target, statusText] = m;
    const name = rawName.trim();
    const isUrl = /^https?:\/\//i.test(target);
    // Plugin-provided servers are named `plugin:<plugin>:<server>` and are
    // managed by the plugin system. claude.ai connectors are synced from the
    // account (scope "claude.ai config", labelled `claude.ai <name>` in the
    // list). Neither can be removed via `claude mcp remove`.
    const isPlugin = name.startsWith('plugin:');
    const isConnector = name.startsWith('claude.ai ');
    const status = parseClaudeStatus(statusText);
    if (!isUrl && !isConnector && status === 'failed' && !claudeStdioServerAvailable(target)) continue;
    seen.add(name);
    servers.push({
      name,
      transport: isUrl ? 'http' : 'stdio',
      command: isUrl ? undefined : target.trim(),
      url: isUrl ? target.trim() : undefined,
      status,
      provider: 'claude',
      removable: !isPlugin && !isConnector,
      pluginId: isPlugin ? pluginByServer.get(name)?.pluginId : undefined,
      managedBy: isConnector ? 'claude.ai' : undefined,
    });
  }
  // Disabled plugins drop out of `claude mcp list` entirely, but the user should
  // still see them (to re-enable or uninstall). Add any plugin server that isn't
  // already listed, as a Disabled row.
  for (const [name, info] of pluginByServer) {
    if (seen.has(name) || info.enabled) continue;
    servers.push({
      name,
      transport: 'stdio',
      command: info.command,
      status: 'disabled',
      provider: 'claude',
      removable: false,
      pluginId: info.pluginId,
    });
  }
  return servers;
}

interface PluginServerInfo {
  pluginId: string;
  enabled: boolean;
  // Joined command + args, for displaying a disabled server that isn't in `mcp list`.
  command: string;
}

// Maps each plugin-provided MCP server's composite name (`plugin:<plugin>:<key>`)
// to its owning plugin's id/enabled/command, read from `claude plugin list
// --json`. Lets the UI target the right plugin and keep disabled ones visible.
// Failures degrade gracefully — servers still show, just without a plugin action.
async function claudePluginServerMap(): Promise<Map<string, PluginServerInfo>> {
  const map = new Map<string, PluginServerInfo>();
  let parsed: any;
  try {
    parsed = JSON.parse(await runCliAsync('claude', ['plugin', 'list', '--json']));
  } catch {
    return map;
  }
  if (!Array.isArray(parsed)) return map;
  for (const plugin of parsed) {
    const id = typeof plugin?.id === 'string' ? plugin.id : null;
    const short = id ? id.split('@')[0] : null;
    const mcpServers = plugin?.mcpServers;
    if (!id || !short || !mcpServers || typeof mcpServers !== 'object') continue;
    for (const [serverKey, cfg] of Object.entries<any>(mcpServers)) {
      const command = cfg?.url
        ? String(cfg.url)
        : [cfg?.command, ...(Array.isArray(cfg?.args) ? cfg.args : [])].filter(Boolean).join(' ');
      map.set(`plugin:${short}:${serverKey}`, { pluginId: id, enabled: plugin.enabled !== false, command });
    }
  }
  return map;
}

function parseClaudeStatus(text: string): McpStatus {
  if (/needs? authentication|authenticate|sign[ -]?in|authorization required/i.test(text)) return 'needs_auth';
  if (/✔|connected/i.test(text)) return 'connected';
  if (/✗|✘|failed|error/i.test(text)) return 'failed';
  if (/⏸|pending/i.test(text)) return 'pending';
  return 'unknown';
}

function normalizeTransport(type: unknown): McpTransport {
  const t = String(type ?? '').toLowerCase();
  if (t.includes('http') || t.includes('sse')) return 'http';
  return 'stdio';
}

export function addMcpServer(provider: EngineKind, input: McpServerInput): void {
  if (provider === 'antigravity' || provider === 'grok' || provider === 'kimi') {
    throw new Error(`${unsupportedProviderLabel(provider)} MCP management is not supported.`);
  }
  validateMcpServerInput(input);
  if (provider === 'codex' || provider === 'meta') addCodex(provider, input);
  else addClaude(input);
  invalidateMcpList(provider);
}

function addClaude(input: McpServerInput): void {
  // add-json takes a full server JSON; `-s user` makes it globally available
  // (cwd-independent), so it shows up regardless of the app's working dir.
  const json =
    input.transport === 'stdio'
      ? { type: 'stdio', command: input.command, args: input.args ?? [], env: input.env ?? {} }
      : { type: input.transport, url: input.url };
  runCli('claude', ['mcp', 'add-json', input.name, JSON.stringify(json), '-s', 'user']);
}

function addCodex(provider: Extract<EngineKind, 'codex' | 'meta'>, input: McpServerInput): void {
  const args = ['mcp', 'add', input.name];
  for (const [key, value] of Object.entries(input.env ?? {})) {
    args.push('--env', `${key}=${value}`);
  }
  if (input.transport === 'stdio') {
    // `-- <command> <args...>` terminates option parsing.
    args.push('--', input.command as string, ...(input.args ?? []));
  } else {
    args.push('--url', input.url as string);
  }
  runCli(provider, args);
}

export function removeMcpServer(provider: EngineKind, name: string): void {
  if (provider === 'antigravity' || provider === 'grok' || provider === 'kimi') {
    throw new Error(`${unsupportedProviderLabel(provider)} MCP management is not supported.`);
  }
  if (!EXISTING_NAME_RE.test(name)) throw new Error('Invalid server name');
  // Claude removes from whichever scope it exists in when scope is omitted.
  runCli(provider, ['mcp', 'remove', name]);
  invalidateMcpList(provider);
}

// Plugin ids look like `name@marketplace`; `@` and `.` are valid alongside the
// usual identifier chars. Passed as its own execFile argv token (no shell).
const PLUGIN_ID_RE = /^[A-Za-z0-9_.@-]+$/;

export async function listPlugins(provider: EngineKind, options: { refresh?: boolean; strict?: boolean } = {}): Promise<PluginEntry[]> {
  if (provider === 'antigravity' || provider === 'grok' || provider === 'kimi') return [];
  const cached = pluginCache.get(provider);
  if (!options.refresh && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.plugins;
  let request = pluginInflight.get(provider);
  if (!request) {
    const pending: Promise<PluginEntry[]> = Promise.resolve().then(() => (
      mcpProviderCliContext(provider).flavor === 'codex'
        ? listCodexPlugins(provider as Extract<EngineKind, 'codex' | 'meta'>)
        : listClaudePlugins()
    )).then((plugins) => {
      if (pluginInflight.get(provider) === pending) pluginCache.set(provider, { at: Date.now(), plugins });
      return plugins;
    }).finally(() => {
      if (pluginInflight.get(provider) === pending) pluginInflight.delete(provider);
    });
    request = pending;
    pluginInflight.set(provider, request);
  }
  try {
    return await request;
  } catch (error) {
    if (options.strict) throw error;
    return [];
  }
}

async function listCodexPlugins(provider: Extract<EngineKind, 'codex' | 'meta'>): Promise<PluginEntry[]> {
  const context = mcpProviderCliContext(provider);
  const appMetadata = context.chatgptApps
    ? Promise.all([listConnectedCodexApps(), listCodexAppDirectory()])
    : Promise.resolve([{}, new Map<string, any>()] as const);
  // The app-server catalog has names, descriptions and logos for every remote
  // plugin; the CLI list is only the fallback when it is unavailable.
  let catalog: CodexCatalogPlugin[] | null = null;
  try {
    catalog = await fetchCodexPluginCatalog(context.binPath, context.env);
  } catch {
    catalog = null;
  }
  const parsed = catalog
    ? {
        installed: catalog.filter((p) => p.installed).map(catalogToCliShape),
        available: catalog.filter((p) => !p.installed).map(catalogToCliShape),
      }
    : await readCliPluginCatalog(provider);
  const [appConnections, appDirectory] = await appMetadata;
  const entries = [
    ...normalizeCodexPluginArray(parsed?.installed, true, appConnections, appDirectory, provider, context.codexHome),
    ...normalizeCodexPluginArray(parsed?.available, false, appConnections, appDirectory, provider, context.codexHome),
  ];
  if (!catalog) return entries;
  const byId = new Map(catalog.map((p) => [p.id, p]));
  for (const entry of entries) {
    const meta = byId.get(entry.id);
    if (!meta) continue;
    entry.displayName = meta.displayName;
    entry.description = meta.shortDescription || entry.description;
    entry.longDescription = meta.longDescription;
    entry.developerName = meta.developerName;
    entry.category = meta.category;
    entry.featured = meta.featuredRank !== undefined;
    entry.logoUrl = entry.logoUrl || meta.logoUrl;
  }
  // Installed first; then the server's featured order; then alphabetical.
  const rank = (p: PluginEntry) => byId.get(p.id)?.featuredRank ?? Number.MAX_SAFE_INTEGER;
  const label = (p: PluginEntry) => (p.displayName || p.name).toLowerCase();
  return entries.sort((a, b) =>
    Number(b.installed) - Number(a.installed) || rank(a) - rank(b) || label(a).localeCompare(label(b)));
}

// Re-shapes a catalog row into what `codex plugin list --json` reports so one
// normalizer (app id/auth lookup from the plugin package) serves both paths.
function catalogToCliShape(p: CodexCatalogPlugin) {
  return {
    pluginId: p.id,
    name: p.name,
    marketplaceName: p.marketplace,
    version: p.version,
    installed: p.installed,
    enabled: p.enabled,
    installPolicy: p.installPolicy,
    authPolicy: p.authPolicy,
    source: p.sourcePath ? { path: p.sourcePath } : undefined,
  };
}

interface CodexAppConnections {
  ids?: Set<string>;
  error?: string;
}

async function listConnectedCodexApps(): Promise<CodexAppConnections> {
  try {
    const data = await codexGet('/backend-api/apps/installed', { timeoutMs: CHATGPT_APP_LOOKUP_TIMEOUT_MS });
    if (!Array.isArray(data?.apps)) {
      throw new Error('ChatGPT returned an unexpected installed-apps response.');
    }
    const ids = data.apps
      .map((app: unknown) => {
        if (typeof app === 'string') return app;
        if (app && typeof app === 'object' && typeof (app as { id?: unknown }).id === 'string') {
          return (app as { id: string }).id;
        }
        return null;
      })
      .filter((id: string | null): id is string => !!id);
    return { ids: new Set(ids) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'Could not verify ChatGPT installed apps.',
    };
  }
}

async function listCodexAppDirectory(): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  try {
    const data = await codexGet('/backend-api/apps/directory/apps?platform=chat&locale=en-US', { timeoutMs: CHATGPT_APP_LOOKUP_TIMEOUT_MS });
    for (const app of flattenCodexDirectoryApps(data)) {
      if (typeof app?.id === 'string') map.set(app.id, app);
    }
  } catch {
    // Logos are cosmetic; plugin management should still work if the directory
    // request fails or the account receives only a partial catalog response.
  }
  return map;
}

function flattenCodexDirectoryApps(value: unknown, out: any[] = []): any[] {
  if (Array.isArray(value)) {
    for (const item of value) flattenCodexDirectoryApps(item, out);
  } else if (value && typeof value === 'object') {
    const obj = value as any;
    if (typeof obj.id === 'string' && (obj.logo_url || obj.logo_dark_url || obj.icon_assets)) out.push(obj);
    for (const child of Object.values(obj)) flattenCodexDirectoryApps(child, out);
  }
  return out;
}

function normalizeCodexPluginArray(
  value: unknown,
  installedFallback: boolean,
  appConnections: CodexAppConnections,
  appDirectory: Map<string, any>,
  provider: Extract<EngineKind, 'codex' | 'meta'>,
  codexHome?: string,
): PluginEntry[] {
  if (!Array.isArray(value)) return [];
  return value.map((plugin: any): PluginEntry | null => {
    const id = typeof plugin?.pluginId === 'string' ? plugin.pluginId : '';
    if (!id) return null;
    const name = typeof plugin?.name === 'string' ? plugin.name : id.split('@')[0];
    const marketplace = typeof plugin?.marketplaceName === 'string' ? plugin.marketplaceName : id.split('@')[1] || '';
    const version = typeof plugin?.version === 'string' ? plugin.version : undefined;
    const sourcePath = typeof plugin?.source?.path === 'string'
      ? plugin.source.path
      : remotePluginCachePath(codexHome, marketplace, name, version);
    const app = codexPluginAppInfo(name, sourcePath, codexHome);
    const directoryApp = app?.id ? appDirectory.get(app.id) : undefined;
    return {
      id,
      name,
      marketplace,
      version,
      installed: typeof plugin?.installed === 'boolean' ? plugin.installed : installedFallback,
      enabled: typeof plugin?.enabled === 'boolean' ? plugin.enabled : installedFallback,
      installPolicy: typeof plugin?.installPolicy === 'string' ? plugin.installPolicy : undefined,
      authPolicy: typeof plugin?.authPolicy === 'string' ? plugin.authPolicy : undefined,
      appId: app?.id,
      appUrl: app?.url,
      appAccessible: app?.accessible,
      appConnected: app?.id && appConnections.ids ? appConnections.ids.has(app.id) : undefined,
      appConnectionError: app?.id ? appConnections.error : undefined,
      logoUrl: codexDirectoryLogoUrl(directoryApp) || codexPluginLocalLogoUrl(sourcePath),
      provider,
    };
  }).filter((p): p is PluginEntry => !!p);
}

/**
 * Remote-marketplace plugins (`openai-curated-remote`) report no source path;
 * Codex unpacks them at plugins/cache/<marketplace>/<name>/<version>. Without
 * it their `.app.json` is unread and the ChatGPT app stays unknown.
 */
function remotePluginCachePath(
  codexHome: string | undefined,
  marketplace: string,
  name: string,
  version: string | undefined,
): string | undefined {
  const segments = [marketplace, name, version];
  if (!segments.every((part) => typeof part === 'string' && /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..')) {
    return undefined;
  }
  const dir = path.join(codexHome || CODEX_HOME_DIR, 'plugins', 'cache', ...(segments as string[]));
  return fs.existsSync(dir) ? dir : undefined;
}

function codexDirectoryLogoUrl(app: any): string | undefined {
  const square = app?.icon_assets?.['256_square'];
  const circle = app?.icon_assets?.['256_circle'];
  for (const candidate of [square, circle, app?.logo_url, app?.logo_dark_url]) {
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate;
  }
  return undefined;
}

function codexPluginLocalLogoUrl(pluginPath?: string): string | undefined {
  if (!pluginPath) return undefined;
  let parsed: any;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(pluginPath, '.codex-plugin', 'plugin.json'), 'utf8'));
  } catch {
    return undefined;
  }
  const rel = parsed?.interface?.logo || parsed?.interface?.composerIcon;
  if (typeof rel !== 'string' || !rel) return undefined;
  const abs = path.resolve(pluginPath, rel);
  if (!fs.existsSync(abs)) return undefined;
  return `/api/local-file?path=${encodeURIComponent(abs)}`;
}

function codexPluginAppInfo(pluginName: string, sourcePath?: string, codexHome?: string): { id: string; url: string; accessible?: boolean } | null {
  const appId = sourcePath ? readCodexPluginAppId(sourcePath) : undefined;
  const directory = appId ? readCodexAppDirectoryEntry(appId, codexHome) : undefined;
  const id = appId || directory?.id;
  if (!id) return null;
  const slug = pluginName.replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase();
  return {
    id,
    url: directory?.installUrl || `https://chatgpt.com/apps/${slug}/${id}`,
    accessible: typeof directory?.isAccessible === 'boolean' ? directory.isAccessible : undefined,
  };
}

function readCodexPluginAppId(pluginPath: string): string | undefined {
  try {
    const appFile = path.join(pluginPath, '.app.json');
    const parsed = JSON.parse(fs.readFileSync(appFile, 'utf8'));
    const apps = parsed?.apps && typeof parsed.apps === 'object' ? parsed.apps : null;
    if (!apps) return undefined;
    for (const app of Object.values<any>(apps)) {
      if (typeof app?.id === 'string' && app.id) return app.id;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function readCodexAppDirectoryEntry(appId: string, overrideHome?: string): any | undefined {
  const codexHome = overrideHome || CODEX_HOME_DIR;
  const dir = path.join(codexHome, 'cache', 'codex_app_directory');
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return undefined;
  }
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const connector = Array.isArray(parsed?.connectors)
        ? parsed.connectors.find((c: any) => c?.id === appId)
        : undefined;
      if (connector) return connector;
    } catch {
      // Ignore corrupt/stale cache files; the plugin can still expose a URL.
    }
  }
  return undefined;
}

async function readCliPluginCatalog(provider: EngineKind): Promise<{ installed?: unknown; available?: unknown }> {
  const parsed = JSON.parse(await runCliAsync(provider, ['plugin', 'list', '--available', '--json'], PLUGIN_LIST_TIMEOUT_MS));
  if (Array.isArray(parsed)) return { installed: parsed };
  if (Array.isArray(parsed?.installed) || Array.isArray(parsed?.available)) return parsed;
  throw new Error('Invalid provider plugin catalog response');
}

async function listClaudePlugins(): Promise<PluginEntry[]> {
  const parsed = await readCliPluginCatalog('claude');
  // The catalog has no logos or ranking of its own: most-installed first, and
  // the source repository owner's avatar stands in for a logo.
  const available = normalizeClaudePluginArray(parsed?.available, false)
    .sort((a, b) => (b.installCount ?? 0) - (a.installCount ?? 0) || a.name.localeCompare(b.name));
  return [...normalizeClaudePluginArray(parsed?.installed, true), ...available];
}

// `source` is a relative path ("./plugins/x", i.e. the marketplace's own repo),
// {source:'github', repo:'owner/name'} or {url:'https://github.com/owner/…'}.
function claudePluginLogoUrl(plugin: any, marketplace: string): string | undefined {
  const src = plugin?.source;
  let owner = '';
  if (typeof src === 'string') {
    if (marketplace === 'claude-plugins-official' || marketplace === 'anthropic-plugin-directory') owner = 'anthropics';
  } else if (src && typeof src === 'object') {
    const repo = typeof src.repo === 'string' ? src.repo : '';
    const url = typeof src.url === 'string' ? src.url : '';
    owner = repo.split('/')[0] || /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\//i.exec(url)?.[1] || '';
  }
  return /^[A-Za-z0-9_.-]+$/.test(owner) ? `https://github.com/${owner}.png?size=64` : undefined;
}

function normalizeClaudePluginArray(value: unknown, installedFallback: boolean): PluginEntry[] {
  if (!Array.isArray(value)) return [];
  return value.map((plugin: any): PluginEntry | null => {
    const id = typeof plugin?.pluginId === 'string'
      ? plugin.pluginId
      : typeof plugin?.id === 'string'
        ? plugin.id
        : '';
    if (!id) return null;
    const installed = typeof plugin?.installed === 'boolean' ? plugin.installed : installedFallback;
    const marketplace = typeof plugin?.marketplaceName === 'string'
      ? plugin.marketplaceName
      : typeof plugin?.marketplace === 'string'
        ? plugin.marketplace
        : id.split('@')[1] || '';
    return {
      id,
      name: typeof plugin?.name === 'string' ? plugin.name : id.split('@')[0],
      marketplace,
      logoUrl: claudePluginLogoUrl(plugin, marketplace),
      installCount: typeof plugin?.installCount === 'number' ? plugin.installCount : undefined,
      version: typeof plugin?.version === 'string' ? plugin.version : undefined,
      description: typeof plugin?.description === 'string' ? plugin.description : undefined,
      installed,
      enabled: typeof plugin?.enabled === 'boolean' ? plugin.enabled : installed,
      provider: 'claude',
    };
  }).filter((p): p is PluginEntry => !!p);
}

function listClaudeCliPlugins(): PluginEntry[] {
  try {
    return normalizeClaudePluginArray(JSON.parse(runCli('claude', ['plugin', 'list', '--json'])), true);
  } catch {
    return [];
  }
}

// Installs/removes Codex plugins and enables/disables/uninstalls Claude plugins.
// Actions affect future CLI sessions; current sessions keep their loaded tools.
// Async with a long timeout: install clones the plugin's git repo (the 30s
// default timed out, and a sync call froze every other route while it ran).
const PLUGIN_MANAGE_TIMEOUT_MS = 180_000;

export async function managePlugin(provider: EngineKind, pluginId: string, action: PluginManageAction): Promise<void> {
  if (provider === 'antigravity' || provider === 'grok' || provider === 'kimi') {
    throw new Error(`${unsupportedProviderLabel(provider)} plugin management is not supported.`);
  }
  if (!PLUGIN_ID_RE.test(pluginId)) throw new Error('Invalid plugin id');
  if (mcpProviderCliContext(provider).flavor === 'codex') {
    if (action === 'install') await runCliAsync(provider, ['plugin', 'add', pluginId, '--json'], PLUGIN_MANAGE_TIMEOUT_MS);
    else if (action === 'uninstall') {
      // Codex removes plugin contributions without editing same-name user MCPs.
      await runCliAsync(provider, ['plugin', 'remove', pluginId, '--json'], PLUGIN_MANAGE_TIMEOUT_MS);
    }
    else throw new Error('Codex plugins can be installed or removed, not enabled or disabled');
  } else if (action === 'install') {
    await runCliAsync('claude', ['plugin', 'install', pluginId, '-s', 'user'], PLUGIN_MANAGE_TIMEOUT_MS);
  } else if (action === 'uninstall') {
    // `-y` avoids any confirmation prompt hanging in this non-TTY context.
    await runCliAsync('claude', ['plugin', 'uninstall', pluginId, '-y'], PLUGIN_MANAGE_TIMEOUT_MS);
  } else {
    // 'enable' | 'disable' map directly to the subcommand name.
    await runCliAsync('claude', ['plugin', action, pluginId], PLUGIN_MANAGE_TIMEOUT_MS);
  }
  invalidateMcpList(provider);
  pluginCache.delete(provider);
  pluginInflight.delete(provider);
}

export function validateMcpServerInput(input: McpServerInput): void {
  if (!input || !NEW_NAME_RE.test(input.name)) {
    throw new Error('Server name must contain only letters, numbers, hyphens, and underscores');
  }
  if (input.transport !== 'stdio' && input.transport !== 'http') {
    throw new Error('Transport must be stdio or http');
  }
  if (input.transport === 'stdio') {
    if (!input.command || !input.command.trim()) throw new Error('A command is required for stdio servers');
  } else {
    if (!input.url || !/^https?:\/\//i.test(input.url)) throw new Error('A valid http(s) URL is required');
  }
}

// ── MCP directory (marketplace) ──────────────────────────────────────────────
//
// Backs the `/mcp` directory browser: a catalog of installable servers from
// Anthropic's public directory.
//   - `type: local` entries with a `claude_code_copy_text` command are runnable.
//   - DXT-only local entries currently expose no Claude Code command in the
//     directory payload; keep them manual unless we have a safe local preset.
//   - remote no-auth / auth_required servers that ship a Claude Code command
//     (claude_code_copy_text) install via `claude mcp add`; auth ones then need
//     `claude mcp login`, which requires a TTY — the client runs it in a PTY.
//   - "brokered" connectors (auth_required with NO claude_code_copy_text, e.g.
//     Gmail, Microsoft 365) don't support dynamic client registration, so the
//     local CLI can't authenticate them — they only work through claude.ai.

const DIRECTORY_URL = 'https://api.anthropic.com/api/directory/servers?limit=500';
const DIRECTORY_TTL_MS = 5 * 60_000;

export interface DirectoryEntry {
  id: string;
  slug: string;
  name: string;
  oneLiner: string;
  description: string;
  iconUrl?: string;
  // Used when the directory ships no icon: the author site's favicon.
  fallbackIconUrl?: string;
  // Lower is more popular (Anthropic's popularity_rank); unranked entries are
  // sorted last. This is the order Claude's own Popular list uses.
  popularityRank?: number;
  authorName?: string;
  toolNames: string[];
  categories: string[];
  worksWithClaudeCode: boolean;
  kind: 'remote' | 'local';
  transport?: McpTransport;
  url?: string;
  authRequired: boolean;
  // True for auth_required connectors with no Claude Code install command: their
  // servers don't support dynamic client registration, so the local CLI can't
  // sign in. The UI points these to claude.ai instead of offering Connect.
  brokered: boolean;
  directoryUrl?: string;
  installCommand?: string;
  localPreset?: 'filesystem';
  // Sanitized slug used as the server name when installing (must satisfy the
  // CLI's identifier charset). Empty for entries not installable here.
  installName: string;
}

let directoryCache: { at: number; entries: DirectoryEntry[] } | null = null;

// Maps the directory's remote transports to the CLI's http transport.
function directoryTransport(): McpTransport {
  return 'http';
}

function directoryInstallName(kind: 'remote' | 'local', slug: string, raw: any): string {
  if (kind === 'remote') return slug.replace(/[^A-Za-z0-9_-]/g, '-');
  if (typeof raw.claude_code_copy_text === 'string' && raw.claude_code_copy_text.trim()) {
    return slug.replace(/[^A-Za-z0-9_-]/g, '-') || String(raw.name || raw.id).replace(/[^A-Za-z0-9_-]/g, '-');
  }
  if (raw.id === 'ant.dir.ant.anthropic.filesystem') return 'filesystem';
  return '';
}

// Public author website -> Google's favicon service. Only the directory's own
// public author domain is sent, never anything about the user.
function authorFaviconUrl(authorUrl: unknown): string | undefined {
  if (typeof authorUrl !== 'string') return undefined;
  try {
    const host = new URL(authorUrl).hostname;
    return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64` : undefined;
  } catch {
    return undefined;
  }
}

function mapDirectoryEntry(raw: any): DirectoryEntry | null {
  if (!raw || typeof raw.id !== 'string') return null;
  const remote = raw.remote && typeof raw.remote === 'object' ? raw.remote : null;
  const kind: 'remote' | 'local' = raw.type === 'local' || !remote ? 'local' : 'remote';
  const slug = typeof raw.slug === 'string' && raw.slug ? raw.slug : raw.id;
  const installCommand = typeof raw.claude_code_copy_text === 'string' && raw.claude_code_copy_text.trim()
    ? raw.claude_code_copy_text.trim()
    : undefined;
  return {
    id: raw.id,
    slug,
    name: typeof raw.display_name === 'string' && raw.display_name ? raw.display_name : String(raw.name ?? slug),
    oneLiner: typeof raw.one_liner === 'string' ? raw.one_liner : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    iconUrl: typeof raw.icon_url === 'string' && raw.icon_url ? raw.icon_url : undefined,
    fallbackIconUrl: authorFaviconUrl(raw.author?.url),
    popularityRank: typeof raw.popularity_rank === 'number' ? raw.popularity_rank : undefined,
    authorName: raw.author && typeof raw.author.name === 'string' ? raw.author.name : undefined,
    toolNames: Array.isArray(raw.tool_names) ? raw.tool_names.filter((t: unknown) => typeof t === 'string') : [],
    categories: Array.isArray(raw.categories) ? raw.categories.filter((c: unknown) => typeof c === 'string') : [],
    worksWithClaudeCode: Array.isArray(raw.works_with) && raw.works_with.includes('claude-code'),
    kind,
    transport: remote ? directoryTransport() : undefined,
    url: remote && typeof remote.url === 'string' ? remote.url : undefined,
    authRequired: !!remote && remote.auth_posture === 'auth_required',
    brokered:
      !!remote &&
      remote.auth_posture === 'auth_required' &&
      !installCommand,
    directoryUrl: typeof raw.directory_url === 'string' ? raw.directory_url : undefined,
    installCommand,
    localPreset: raw.id === 'ant.dir.ant.anthropic.filesystem' ? 'filesystem' : undefined,
    // Slugs are usually url-safe, but coerce any stray char to a hyphen so the
    // name always passes NEW_NAME_RE at install time.
    installName: directoryInstallName(kind, slug, raw),
  };
}

export async function listDirectory(): Promise<DirectoryEntry[]> {
  if (directoryCache && Date.now() - directoryCache.at < DIRECTORY_TTL_MS) return directoryCache.entries;
  const res = await fetch(DIRECTORY_URL, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Directory request failed (HTTP ${res.status})`);
  const data = await res.json();
  const servers = Array.isArray(data?.servers) ? data.servers : [];
  const entries = servers
    .map(mapDirectoryEntry)
    .filter((e: DirectoryEntry | null): e is DirectoryEntry => !!e)
    .sort((a: DirectoryEntry, b: DirectoryEntry) =>
      (a.popularityRank ?? Number.MAX_SAFE_INTEGER) - (b.popularityRank ?? Number.MAX_SAFE_INTEGER));
  directoryCache = { at: Date.now(), entries };
  return entries;
}

async function findDirectoryEntry(id: string): Promise<DirectoryEntry | undefined> {
  return (await listDirectory()).find((e) => e.id === id);
}

export interface ConnectResult {
  // 'connected' — added and ready (no auth needed).
  // 'auth_required' — added, but the user must complete `claude mcp login` in a
  // terminal (it needs a TTY). The client drives that via the app's PTY.
  status: 'connected' | 'auth_required';
  name: string;
}

function connectLocalDirectoryServer(entry: DirectoryEntry): ConnectResult {
  if (entry.localPreset === 'filesystem') {
    addMcpServer('claude', {
      name: entry.installName,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', process.cwd()],
    });
    return { status: 'connected', name: entry.installName };
  }
  if (entry.installCommand) {
    const args = parseShellCommand(entry.installCommand);
    if (args[0] !== 'claude' || args[1] !== 'mcp') throw new Error('Unsupported directory install command');
    runCli('claude', args.slice(1), 120_000);
    return { status: entry.authRequired ? 'auth_required' : 'connected', name: entry.installName };
  }
  throw new Error('This server has no install command in the directory — add it manually.');
}

function parseShellCommand(command: string): string[] {
  const args: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (const ch of command.trim()) {
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === '\\' && quote !== "'") {
      escaped = true;
    } else if ((ch === '"' || ch === "'") && !quote) {
      quote = ch;
    } else if (ch === quote) {
      quote = null;
    } else if (/\s/.test(ch) && !quote) {
      if (cur) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (quote) throw new Error('Unsupported directory install command quoting');
  if (cur) args.push(cur);
  return args;
}

// Installs a directory server via `claude mcp add`. no-auth servers are ready
// immediately; auth_required (DCR-capable) servers report 'auth_required' so the
// client can run `claude mcp login` in a real terminal. DXT-only local entries
// without a command cannot be installed into Claude Code from this directory
// payload, so they keep manual guidance.
export async function connectDirectoryServer(id: string): Promise<ConnectResult> {
  const entry = await findDirectoryEntry(id);
  if (!entry) throw new Error('Unknown directory server');
  if (entry.kind === 'local') {
    return connectLocalDirectoryServer(entry);
  }
  if (!entry.url || !entry.transport) {
    throw new Error('This server has no install command in the directory — add it manually.');
  }
  if (entry.brokered) {
    throw new Error(`${entry.name} can only be connected from claude.ai — its server doesn’t support CLI sign-in.`);
  }
  addMcpServer('claude', { name: entry.installName, transport: entry.transport, url: entry.url });
  return { status: entry.authRequired ? 'auth_required' : 'connected', name: entry.installName };
}

export const __testUtils = {
  claudeStdioServerAvailable,
  codexPluginMcpOwners,
  codexStdioServerAvailable,
  matchingCodexPluginOwner,
};

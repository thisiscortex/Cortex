import fs from 'fs';
import os from 'os';
import path from 'path';
import { addGeminiUserMcp, geminiUserServerNames, removeGeminiUserMcp } from './gemini-user-mcp';
import { addAntigravityUserMcp, antigravityUserServerNames, removeAntigravityUserMcp } from './antigravity-user-mcp';
import { assertAntigravityMcpConfigIdle } from './antigravity-mcp-config-lock';
import { addMcpServer, removeMcpServer } from './mcp';
import { CODEX_HOME_DIR, USER_MCPS_DIR } from './paths';

/**
 * MCP servers the user created with the mcp-creator skill. The skill writes one
 * folder per server (scripts/mcp-creator/skills/mcp-creator/scripts/mcp-tool.mjs
 * owns the layout); the provider CLIs own the registration. This module joins
 * the two so the My MCPs tab can show which providers actually have each server, and
 * removes both halves together. Keep the manifest shape in sync with mcp-tool.mjs.
 *
 * Registration is read from the provider config files (read-only) instead of
 * `claude|codex|gemini mcp list`: those health-check every server and
 * held the My MCPs list on "Loading…" for 30s+. Mutations still go through the CLIs.
 */
export const USER_MCP_MANIFEST = 'cortex-mcp.json';
export const USER_MCP_PROVIDERS = ['claude', 'codex', 'gemini', 'antigravity'] as const;
export type UserMcpProvider = (typeof USER_MCP_PROVIDERS)[number];

const NAME_RE = /^[A-Za-z0-9_-]{1,48}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface UserMcpRegistration {
  provider: UserMcpProvider;
  // 'unknown' when the provider config could not be read.
  status: 'registered' | 'not_registered' | 'unknown';
}

export interface UserMcp {
  name: string;
  description: string;
  createdAt: string;
  path: string;
  // What the provider will launch, shown before the user registers it.
  command: string;
  args: string[];
  envKeys: string[];
  registrations: UserMcpRegistration[];
}

export function isValidUserMcpName(name: unknown): name is string {
  return typeof name === 'string' && NAME_RE.test(name);
}

// Never trust the name: resolve inside the root and refuse anything else.
function userMcpDir(name: string, root = USER_MCPS_DIR): string {
  if (!isValidUserMcpName(name)) throw new Error('Invalid MCP name');
  const dir = path.join(root, name);
  if (path.dirname(dir) !== root) throw new Error('Invalid MCP name');
  return dir;
}

type UserMcpManifest = Pick<UserMcp, 'name' | 'description' | 'createdAt' | 'command' | 'args' | 'envKeys'>;

function readManifest(dir: string): UserMcpManifest | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, USER_MCP_MANIFEST), 'utf8'));
    if (!isValidUserMcpName(raw?.name) || raw.name !== path.basename(dir)) return null;
    return {
      name: raw.name,
      description: typeof raw.description === 'string' ? raw.description : '',
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
      command: typeof raw.command === 'string' ? raw.command : '',
      args: Array.isArray(raw.args) ? raw.args.filter((arg: unknown): arg is string => typeof arg === 'string') : [],
      envKeys: Array.isArray(raw.envKeys) ? raw.envKeys.filter((key: unknown): key is string => ENV_KEY_RE.test(String(key))) : [],
    };
  } catch {
    return null;
  }
}

// `claude mcp add-json -s user` writes the top-level mcpServers of ~/.claude.json.
function claudeUserServerNames(): Set<string> {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  const file = configDir ? path.join(configDir, '.claude.json') : path.join(os.homedir(), '.claude.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Set(Object.keys(raw?.mcpServers ?? {}));
}

// `codex mcp add` writes a [mcp_servers.<name>] table; user MCP names never need quoting.
function codexServerNames(): Set<string> {
  const home = CODEX_HOME_DIR;
  const toml = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
  const names = new Set<string>();
  for (const match of toml.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]\s*$/gm)) {
    names.add(match[1] ?? match[2]);
  }
  return names;
}

const REGISTERED_NAMES: Record<UserMcpProvider, () => Set<string>> = {
  claude: claudeUserServerNames,
  codex: codexServerNames,
  gemini: geminiUserServerNames,
  antigravity: antigravityUserServerNames,
};

const REMOVE: Record<UserMcpProvider, (name: string) => void> = {
  claude: (name) => removeMcpServer('claude', name),
  codex: (name) => removeMcpServer('codex', name),
  gemini: removeGeminiUserMcp,
  antigravity: removeAntigravityUserMcp,
};
const ADD: Record<UserMcpProvider, typeof addGeminiUserMcp> = {
  claude: (name, command, args, env) => addMcpServer('claude', { name, transport: 'stdio', command, args, env }),
  codex: (name, command, args, env) => addMcpServer('codex', { name, transport: 'stdio', command, args, env }),
  gemini: addGeminiUserMcp,
  antigravity: addAntigravityUserMcp,
};

function registeredNames(provider: UserMcpProvider): Set<string> | null {
  try {
    return REGISTERED_NAMES[provider]();
  } catch (error) {
    // A provider that was never configured has no config file: nothing registered.
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return new Set();
    console.warn('[user-mcps] could not read provider MCP config', { provider, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export function listUserMcps(options: { root?: string } = {}): UserMcp[] {
  const root = options.root ?? USER_MCPS_DIR;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const servers = new Map(USER_MCP_PROVIDERS.map((provider) => [provider, registeredNames(provider)] as const));
  const result: UserMcp[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const manifest = readManifest(dir);
    if (!manifest) continue;
    result.push({
      ...manifest,
      path: dir,
      registrations: USER_MCP_PROVIDERS.map((provider) => {
        const names = servers.get(provider);
        return { provider, status: !names ? 'unknown' : names.has(manifest.name) ? 'registered' : 'not_registered' };
      }),
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Unregisters from every provider that has it, then deletes the folder. If a
 * provider removal fails the folder is kept, so the My MCPs tab still lists the
 * server and the user can retry instead of ending up with an orphaned entry.
 */
export function removeUserMcp(name: string, options: { root?: string } = {}): void {
  const root = options.root ?? USER_MCPS_DIR;
  const dir = userMcpDir(name, root);
  if (!readManifest(dir)) throw new Error('Not a user-created MCP');
  const agyNames = registeredNames('antigravity');
  if (!agyNames || agyNames.has(name)) assertAntigravityMcpConfigIdle();
  const failures: string[] = [];
  for (const provider of USER_MCP_PROVIDERS) {
    // Unknown (unreadable config) still attempts removal; the CLI decides.
    const names = registeredNames(provider);
    if (names && !names.has(name)) continue;
    try {
      REMOVE[provider](name);
    } catch (error) {
      failures.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length) throw new Error(`Could not unregister ${name} (${failures.join('; ')})`);
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Registers a user MCP with a provider from the host process. Agent sessions are
 * often sandboxed and cannot write the provider config, so the My MCPs tab
 * offers this as the reliable path. The command comes from the manifest and
 * env values from the user (only for the keys the manifest declares); success
 * is decided by re-reading the provider config, not by the CLI exit code.
 */
export function registerUserMcp(
  name: string,
  provider: string,
  env: Record<string, unknown> = {},
  options: { root?: string } = {},
): void {
  const root = options.root ?? USER_MCPS_DIR;
  const dir = userMcpDir(name, root);
  if (!(USER_MCP_PROVIDERS as readonly string[]).includes(provider)) throw new Error('Unsupported provider');
  const target = provider as UserMcpProvider;
  const manifest = readManifest(dir);
  if (!manifest) throw new Error('Not a user-created MCP');
  if (!path.isAbsolute(manifest.command)) throw new Error('Manifest command must be an absolute path');
  const values: Record<string, string> = {};
  for (const key of manifest.envKeys) {
    const value = env[key];
    if (typeof value !== 'string' || !value) throw new Error(`Missing value for ${key}`);
    values[key] = value;
  }
  ADD[target](name, manifest.command, manifest.args, values);
  if (!registeredNames(target)?.has(name)) throw new Error(`${target} did not save ${name} to its config`);
  try {
    const file = path.join(dir, USER_MCP_MANIFEST);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.providers = [...new Set([...(Array.isArray(raw.providers) ? raw.providers : []), target])];
    fs.writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  } catch (error) {
    console.warn('[user-mcps] registered but could not update manifest', { name, error: error instanceof Error ? error.message : String(error) });
  }
}

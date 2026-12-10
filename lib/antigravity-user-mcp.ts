import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { AGY_NO_AUTO_UPDATE_ENV, findAgyBin } from './paths';
import { assertAntigravityMcpConfigIdle } from './antigravity-mcp-config-lock';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';

function readConfig(): any {
  try {
    const file = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid configuration');
    const content = fs.readFileSync(file, 'utf8').trim();
    if (!content) return {};
    const raw = JSON.parse(content);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw.mcpServers !== undefined && (!raw.mcpServers || typeof raw.mcpServers !== 'object' || Array.isArray(raw.mcpServers)))) throw new Error('Invalid configuration');
    return raw;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error('Could not read Antigravity MCP configuration');
  }
}

export function antigravityUserServerNames(): Set<string> {
  return new Set(Object.keys(readConfig().mcpServers ?? {}));
}

function runAgy(args: string[]): void {
  try {
    execFileSync(findAgyBin(), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets<NodeJS.ProcessEnv>({ ...process.env, ...AGY_NO_AUTO_UPDATE_ENV })),
    });
  } catch (error) {
    // Both Node's message and provider diagnostics can echo env credentials.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Antigravity CLI (agy) could not be found. Install agy or set AGY_BIN.');
    throw new Error('Antigravity MCP command failed. Check agy installation and retry.');
  }
}

export function addAntigravityUserMcp(name: string, command: string, args: string[], env: Record<string, string>): void {
  // This whole operation is synchronous. No queued turn can acquire the file
  // between the idle check, CLI write and readback in this host process.
  assertAntigravityMcpConfigIdle();
  readConfig();
  const flags = Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
  runAgy(['mcp', 'add', '--type', 'stdio', ...flags, name, '--', command, ...args]);
  const saved = readConfig().mcpServers?.[name];
  if (saved?.command !== command || JSON.stringify(saved.args ?? []) !== JSON.stringify(args)
    || Object.entries(env).some(([key, value]) => saved.env?.[key] !== value)) throw new Error(`Antigravity did not save ${name} with the requested command, args and env`);
}

export function removeAntigravityUserMcp(name: string): void {
  assertAntigravityMcpConfigIdle();
  readConfig();
  runAgy(['mcp', 'remove', name]);
  if (antigravityUserServerNames().has(name)) throw new Error(`Antigravity did not remove ${name} from its config`);
}

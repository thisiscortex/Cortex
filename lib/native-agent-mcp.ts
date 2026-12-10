import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { findAgyBin, AGY_NO_AUTO_UPDATE_ENV } from './paths';
import { findMuseCodeBin } from './meta-model-api/muse-code-cli';
import { antigravityPersistentConfigText, mutateAntigravityPersistentConfig } from './antigravity-mcp-config-lock';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import type { McpServer, McpServerInput } from './mcp';

export type NativeMcpRuntime = 'antigravity' | 'muse';
const state = globalThis as typeof globalThis & { __cortexMuseMcpSessions?: Set<string> };
const museSessions = state.__cortexMuseMcpSessions ??= new Set<string>();
export function markMuseMcpSession(sessionId: string): void { museSessions.add(sessionId); }
export function isMuseMcpSession(sessionId: string): boolean { return museSessions.has(sessionId); }

function file(runtime: NativeMcpRuntime): string {
  return runtime === 'antigravity' ? path.join(os.homedir(), '.gemini/config/mcp_config.json')
    : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'muse/settings.json');
}
function read(runtime: NativeMcpRuntime, persistent = true): any {
  try {
    const overlay = runtime === 'antigravity' && persistent ? antigravityPersistentConfigText() : null;
    const raw = overlay ?? fs.readFileSync(file(runtime), 'utf8');
    const config = JSON.parse(raw || '{}');
    if (!config || typeof config !== 'object' || Array.isArray(config) || (config.mcpServers && (typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers)))) throw new Error('invalid config');
    return config.mcpServers || {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`Could not read ${runtime} MCP configuration`);
  }
}
export function listNativeAgentMcps(runtime: NativeMcpRuntime): McpServer[] {
  return Object.entries(read(runtime)).map(([name, value]) => {
    const entry = value as any;
    const url = entry.serverUrl || entry.url || entry.httpUrl;
    return { name, provider: runtime === 'muse' ? 'meta' : 'antigravity', transport: url ? 'http' : 'stdio',
      status: entry.disabled === true || entry.enabled === false ? 'disabled' : 'unknown',
      removable: !['cortex', 'cortex_mcp_management'].includes(name.toLowerCase()),
    };
  });
}
function cli(runtime: NativeMcpRuntime, args: string[]) {
  const bin = runtime === 'muse' ? findMuseCodeBin() : findAgyBin();
  if (!bin) throw new Error(`${runtime} CLI unavailable`);
  try {
    execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({ ...process.env, ...AGY_NO_AUTO_UPDATE_ENV })) });
  } catch { throw new Error(`${runtime} MCP command failed; no provider diagnostics were exposed`); }
}
export function changeNativeAgentMcp(runtime: NativeMcpRuntime, change: { add: McpServerInput } | { remove: string }): void {
  const mutate = () => {
    const servers = read(runtime, false);
    const name = 'add' in change ? change.add.name : change.remove;
    if ('remove' in change) {
      if (!servers[name]) throw new Error('MCP server no longer exists');
      cli(runtime, ['mcp', 'remove', name, ...(runtime === 'muse' ? ['--user'] : [])]);
      if (read(runtime, false)[name]) throw new Error('MCP removal did not persist');
      return;
    }
    if (servers[name]) throw new Error('MCP server already exists');
    const input = change.add;
    if (runtime === 'muse') {
      const entry = input.transport === 'stdio' ? { type: 'stdio', command: input.command, args: input.args || [], env: input.env || {} }
        : { type: 'http', url: input.url };
      cli(runtime, ['mcp', 'add-json', name, JSON.stringify(entry), '--user']);
    } else {
      const env = Object.entries(input.env || {}).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
      cli(runtime, input.transport === 'http' ? ['mcp', 'add', '--type', 'http', name, input.url!]
        : ['mcp', 'add', '--type', 'stdio', ...env, name, '--', input.command!, ...(input.args || [])]);
    }
    const saved = read(runtime, false)[name];
    if (!saved || (input.transport === 'stdio' ? saved.command !== input.command || JSON.stringify(saved.args || []) !== JSON.stringify(input.args || [])
      || Object.entries(input.env || {}).some(([key, value]) => saved.env?.[key] !== value)
      : (saved.url || saved.serverUrl) !== input.url)) throw new Error('Provider did not save exact MCP configuration');
  };
  if (runtime === 'antigravity') mutateAntigravityPersistentConfig(mutate); else mutate();
}

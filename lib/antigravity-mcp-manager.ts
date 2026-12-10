import fs from 'fs';
import path from 'path';
import os from 'os';
import { SCRIPTS_DIR } from './paths';
import type { McpServer } from './mcp';
import { localMcpRuntimeAvailable } from './mcp-local-runtime';

// This is agy's config, not Gemini CLI's ~/.gemini/settings.json.
export function listAntigravityMcpServers(file = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json')): McpServer[] {
  let raw: any;
  try {
    const content = fs.readFileSync(file, 'utf8').trim();
    if (!content) return [];
    raw = JSON.parse(content);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    // Parser diagnostics can include credentials from the config.
    throw new Error('Could not read Antigravity MCP configuration');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || (raw.mcpServers !== undefined && (!raw.mcpServers || typeof raw.mcpServers !== 'object' || Array.isArray(raw.mcpServers)))) {
    throw new Error('Invalid Antigravity MCP configuration');
  }
  return Object.entries(raw.mcpServers ?? {}).flatMap(([name, value]): McpServer[] => {
    const server = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const remote = server.serverUrl ?? server.url ?? server.httpUrl;
    if (typeof remote !== 'string' && typeof server.command === 'string') {
      const args = Array.isArray(server.args) ? server.args.filter((arg): arg is string => typeof arg === 'string') : [];
      const env = server.env as Record<string, unknown> | undefined;
      const cwd = typeof server.cwd === 'string' ? server.cwd : process.cwd();
      if (!localMcpRuntimeAvailable(server.command, args, cwd, typeof env?.PATH === 'string'
        ? { ...process.env, PATH: env.PATH } : process.env)) return [];
    }
    return [{
      name, provider: 'antigravity', transport: typeof remote === 'string' ? 'http' : 'stdio',
      // Command args and URL queries may contain secrets. This read-only view
      // deliberately projects names/status only, never provider credentials.
      status: server.disabled === true ? 'disabled' : 'unknown', removable: false,
    }];
  });
}

export function antigravityMcpCreatorGuidance(prompt: string): string | null {
  if (!/^\/(?:mcp-creator|mcp\s+creator)(?:\s|$)/i.test(prompt.trim())
    && !/^Use the mcp-creator skill to help me create a new MCP server\./.test(prompt)) return null;
  const skill = path.join(SCRIPTS_DIR, 'mcp-creator', 'skills', 'mcp-creator', 'SKILL.md');
  return `The user is invoking the Cortex mcp-creator workflow. Read and follow the bundled skill at ${JSON.stringify(skill)}. `
    + 'Use the scripts and templates beside that file. Ask what the server should do first. '
    + 'For this Antigravity session, register the created server with Antigravity (agy CLI) using MCP manager -> My MCPs after this turn finishes. '
    + 'Do not register with Gemini CLI: it is a separate provider. Do not edit Antigravity MCP config during this turn because temporary entries will be restored.';
}

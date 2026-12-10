import fs from 'fs';
import path from 'path';
import { findNodeBin, SCRIPTS_DIR } from './paths';
import { openbotInstalled } from './openbot-config';
import { actionLogEnv } from './action-log';

export interface OpenbotMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export const OPENBOT_MCP_NAME = 'openbot';

/**
 * Resolves the OpenBot MCP launcher.
 *
 * Like the Builder's, there is no second process to discover: the tools call
 * Cortex's own /api/openbot over loopback, which is where the policy and the
 * audit trail are. The child is given no computer or supervisor token on
 * purpose — a bot tool that could reach a container directly would be a bot
 * tool that walked around the policy.
 */
export function openbotMcpSpawnSpec(): OpenbotMcpSpawnSpec | null {
  if (!openbotInstalled()) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'openbot-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  const port = process.env.PORT;
  if (!port) return null;
  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }
  return {
    nodeBin,
    serverPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CORTEX_OPENBOT_BRIDGE_URL: `http://127.0.0.1:${port}`,
    },
  };
}

export function codexOpenbotMcpArgs(spec: OpenbotMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${OPENBOT_MCP_NAME}.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.${OPENBOT_MCP_NAME}.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.${OPENBOT_MCP_NAME}.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

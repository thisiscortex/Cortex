import fs from 'fs';
import path from 'path';
import { findNodeBin, SCRIPTS_DIR } from './paths';
import { loadPostizConfig, postizInstalled, postizMcpUrl, postizOrgApiKey } from './postiz-config';
import { actionLogEnv } from './action-log';

export interface PostizMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

/**
 * Product-scoped MCP server for the self-hosted Postiz add-on. Returns null
 * unless the stack is installed AND a Public API key is available. The key is
 * auto-read from the local Postiz database (generated at registration), so
 * users never configure one; a manually-saved key in the config overrides it.
 */
export function postizMcpSpawnSpec(): PostizMcpSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'postiz-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath) || !postizInstalled()) return null;

  const config = loadPostizConfig();
  const apiKey = config.apiKey || postizOrgApiKey();
  if (!apiKey) return null;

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
      POSTIZ_MCP_URL: postizMcpUrl(config),
      POSTIZ_API_KEY: apiKey,
    },
  };
}

export function codexPostizMcpArgs(spec: PostizMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.postiz.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.postiz.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.postiz.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

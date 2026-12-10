import fs from 'fs';
import path from 'path';
import { findNodeBin, SCRIPTS_DIR } from './paths';

export interface W3iHedgeFundMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

/** Read-only public-chain research capability for the installed Hedge Fund app. */
export function w3iHedgeFundMcpSpawnSpec(): W3iHedgeFundMcpSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'w3i-hedge-fund-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  try {
    return {
      nodeBin: findNodeBin(),
      serverPath,
      env: { ELECTRON_RUN_AS_NODE: '1' },
    };
  } catch {
    return null;
  }
}

export function codexW3iHedgeFundMcpArgs(spec: W3iHedgeFundMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.w3i_hedge_fund.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.w3i_hedge_fund.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.w3i_hedge_fund.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

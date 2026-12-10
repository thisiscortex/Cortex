import fs from 'fs';
import path from 'path';
import { findNodeBin, SCRIPTS_DIR } from './paths';

export const REPORT_WEB_MCP_NAME = 'web3_accountant';
export const REPORT_WEB_MCP_BASE_URL = 'https://report-web-mu.vercel.app';

export interface ReportWebMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

/** Read-only public-wallet reporting capability for the installed Web3 Accountant app. */
export function reportWebMcpSpawnSpec(): ReportWebMcpSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'report-web-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  try {
    return {
      nodeBin: findNodeBin(),
      serverPath,
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        CORTEX_REPORT_WEB_BASE_URL: REPORT_WEB_MCP_BASE_URL,
      },
    };
  } catch {
    return null;
  }
}

export function codexReportWebMcpArgs(spec: ReportWebMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${REPORT_WEB_MCP_NAME}.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.${REPORT_WEB_MCP_NAME}.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.${REPORT_WEB_MCP_NAME}.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

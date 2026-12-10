import fs from 'node:fs';
import path from 'node:path';
import { findNodeBin, SCRIPTS_DIR } from '@/lib/paths';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import { sweetWalletDashboardMcpToken } from '@/lib/sweet-wallet-dashboard/config';

export interface SweetWalletDashboardMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export const SWEET_WALLET_DASHBOARD_MCP_NAME = 'sweet_wallet_dashboard';

export function sweetWalletDashboardMcpSpawnSpec(): SweetWalletDashboardMcpSpawnSpec | null {
  // A free W3I core feature: every W3I session gets the tools, no install.
  if (ACTIVE_PRODUCT_ID !== 'w3i') return null;
  const serverPath = path.join(SCRIPTS_DIR, 'sweet-wallet-dashboard-mcp', 'server.mjs');
  const port = process.env.PORT;
  if (!port || !fs.existsSync(serverPath)) return null;
  try {
    return {
      nodeBin: findNodeBin(),
      serverPath,
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        CORTEX_SWEET_DASHBOARD_MCP_URL: `http://127.0.0.1:${port}/api/appstore/sweet-wallet-dashboard/mcp`,
        CORTEX_SWEET_DASHBOARD_MCP_TOKEN: sweetWalletDashboardMcpToken(),
      },
    };
  } catch {
    return null;
  }
}

export function codexSweetWalletDashboardMcpArgs(spec: SweetWalletDashboardMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${SWEET_WALLET_DASHBOARD_MCP_NAME}.command=${JSON.stringify(spec.nodeBin)}`,
    '-c', `mcp_servers.${SWEET_WALLET_DASHBOARD_MCP_NAME}.args=[${JSON.stringify(spec.serverPath)}]`,
    '-c', `mcp_servers.${SWEET_WALLET_DASHBOARD_MCP_NAME}.env={${env}}`,
  ];
}

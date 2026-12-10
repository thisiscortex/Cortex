import fs from 'fs';
import path from 'path';
import { mentionsTradingSkill } from './trading-skill-activation';
import { findNodeBin, SCRIPTS_DIR } from './paths';
import { appPaths } from './appstore/paths';
import { createAiTraderPackage } from '../electron/ai-trader-package';
import { actionLogEnv } from './action-log';

export function aiTraderMcpInstallAvailable(): boolean {
  return createAiTraderPackage(appPaths('ai-trader').root).status().installed;
}

export interface AiTraderMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

/**
 * Product-scoped MCP server for the native AI Trader app.
 *
 * The loopback URL alone is intentionally insufficient: Electron requires a
 * per-launch token for every AI Trader action because this bridge can cause
 * real exchange orders. The token is inherited by the Next server, then passed
 * only to the MCP child process—never to renderer JavaScript.
 */
export function aiTraderMcpSpawnSpec(prompt: string): AiTraderMcpSpawnSpec | null {
  if (!mentionsTradingSkill(prompt) || !aiTraderMcpInstallAvailable()) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'ai-trader-mcp', 'server.mjs');
  const bridgeUrl = process.env.ELECTRON_INTERNAL_BROWSER_URL || '';
  const bridgeToken = process.env.ELECTRON_AI_TRADER_TOKEN || '';
  if (!fs.existsSync(serverPath) || !bridgeUrl || !bridgeToken) return null;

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
      AI_TRADER_BRIDGE_URL: bridgeUrl,
      AI_TRADER_BRIDGE_TOKEN: bridgeToken,
    },
  };
}

export function codexAiTraderMcpArgs(spec: AiTraderMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.ai_trader.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.ai_trader.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.ai_trader.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

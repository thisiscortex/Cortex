import fs from 'node:fs';
import path from 'node:path';
import { actionLogEnv } from './action-log';
import type { AppMcpSpec } from './appstore/engine/mcp';
import { DOPAMINE_CURRENT_DIR, DOPAMINE_DATA_DIR, DOPAMINE_EXECUTION_ENV_FILE, findNodeBin } from './paths';

/** The user turns agent trading on by writing the policy; absent or unreadable is off. */
function tradingEnabled(dataDir: string): boolean {
  try {
    const { mode } = JSON.parse(fs.readFileSync(path.join(dataDir, 'agent-trading.json'), 'utf8'));
    return mode === 'testnet' || mode === 'live';
  } catch {
    return false;
  }
}

/**
 * MCP server from the Dopamine add-on that opens and closes Hyperliquid
 * positions. Limits are enforced inside that server. It can lose real money, so
 * the caller offers it only to interactive chat sessions outside Plan mode.
 */
export function dopamineTradeMcpSpawnSpec(
  dirs = { current: DOPAMINE_CURRENT_DIR, data: DOPAMINE_DATA_DIR, envFile: DOPAMINE_EXECUTION_ENV_FILE },
): AppMcpSpec | null {
  if (!tradingEnabled(dirs.data)) return null;
  const serverPath = path.join(dirs.current, 'mcp', 'trade-server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }
  return {
    name: 'dopamine_trade',
    nodeBin,
    serverPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CORTEX_DOPAMINE_EXECUTION_ENV_FILE: dirs.envFile,
    },
    toolTimeoutSec: 120,
  };
}

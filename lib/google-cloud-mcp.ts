import fs from 'fs';
import path from 'path';
import { CORTEX_DATA_DIR, SCRIPTS_DIR, findNodeBin } from './paths';
import { normalizeCortexCapabilityOrigin } from './cortex-context-mcp';
import { googleMcpGrant } from './google-account/mcp-grant';
import { actionLogEnv } from './action-log';

export const GOOGLE_CLOUD_MCP_SERVER_NAME = 'google_cloud';

/** Where the Google credential lives; one per Cortex data dir, shared by every app that needs Google. */
export const GOOGLE_CLOUD_DIR = path.join(CORTEX_DATA_DIR, 'google-cloud');

export interface GoogleCloudMcpSpawnSpec {
  name: typeof GOOGLE_CLOUD_MCP_SERVER_NAME;
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
  startupTimeoutSec: number;
  toolTimeoutSec: number;
}

/**
 * First-party Google Cloud setup MCP, offered to every provider without an App
 * Store install. It only stores the user's own OAuth client and the token they
 * approve; what each permission is used for stays with the tool that asked.
 */
export function googleCloudMcpSpawnSpec(scope?: { origin?: string; turnId?: string }): GoogleCloudMcpSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'google-cloud-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }
  const origin = normalizeCortexCapabilityOrigin(scope?.origin ?? '')
    || normalizeCortexCapabilityOrigin(process.env.PORT ? `http://127.0.0.1:${process.env.PORT}` : '');
  if (!origin) return null;
  const turn = scope?.turnId && /^[\w.:-]{1,512}$/.test(scope.turnId) ? scope.turnId : 'read-only';
  return {
    name: GOOGLE_CLOUD_MCP_SERVER_NAME,
    nodeBin,
    serverPath,
    startupTimeoutSec: 30,
    toolTimeoutSec: 180,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CORTEX_GOOGLE_MCP_ORIGIN: origin,
      CORTEX_GOOGLE_MCP_TURN: turn,
      CORTEX_GOOGLE_MCP_GRANT: googleMcpGrant(turn),
    },
  };
}

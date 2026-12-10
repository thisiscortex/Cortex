import fs from 'fs';
import path from 'path';
import { SKOOL_SOCIAL_DIR, findNodeBin, SCRIPTS_DIR } from './paths';
import { SKOOL_PRODUCT_ID } from './appstore';
import { loadSettings } from './settings';
import { normalizeCortexCapabilityOrigin } from './cortex-context-mcp';
import { mintInternalBrowserCapability } from './internal-browser-capability';
import type { CortexCapabilityContext } from './cortex-skills/types';
import { actionLogEnv } from './action-log';

export interface SkoolMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export const SKOOL_MCP_NAME = 'skool';

// A harvest batch is bounded by Skool's ~40 requests/minute read ceiling, not
// by local compute, so a useful batch takes many minutes. 30 minutes leaves
// generous headroom above the server's own wall-clock budget.
export const SKOOL_TOOL_TIMEOUT_SEC = 1_800;

/**
 * Product-scoped Skool bridge. The child receives a short-lived Cortex browser
 * capability, never a Skool cookie, token, or password. The Electron-owned
 * browser session is the sole holder of Skool authentication; outbound
 * outreach is separately disabled unless the user enables it in the Store.
 */
export function skoolMcpSpawnSpec(context: CortexCapabilityContext): SkoolMcpSpawnSpec | null {
  if (context.surface !== 'cortex') return null;
  if (loadSettings().installedProducts[SKOOL_PRODUCT_ID] !== true) return null;

  const origin = normalizeCortexCapabilityOrigin(context.origin);
  if (!origin) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'skool-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;

  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }

  const rawSessionId = context.sessionId || context.voiceSessionId || 'skool-session';
  const sessionId = rawSessionId.replace(/[^a-zA-Z0-9._:-]/g, '-').slice(0, 512) || 'skool-session';
  return {
    nodeBin,
    serverPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CORTEX_CAPABILITY_ORIGIN: origin,
      CORTEX_BROWSER_CAPABILITY: mintInternalBrowserCapability(sessionId, origin),
      SKOOL_WORKSPACE: SKOOL_SOCIAL_DIR,
    },
  };
}

export function codexSkoolMcpArgs(spec: SkoolMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${SKOOL_MCP_NAME}.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.${SKOOL_MCP_NAME}.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.${SKOOL_MCP_NAME}.env={${env}}`,
    // Skool rate-limits reads to ~40/min, so a harvest batch is minutes of
    // mostly-waiting work. The default tool call timeout killed batches
    // mid-flight and discarded their in-flight result. The server also bounds
    // itself (SKOOL_HARVEST_WALL_CLOCK_MS) and returns a resumable checkpoint
    // well before this ceiling; this is the backstop, not the mechanism.
    '-c', `mcp_servers.${SKOOL_MCP_NAME}.tool_timeout_sec=${SKOOL_TOOL_TIMEOUT_SEC}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

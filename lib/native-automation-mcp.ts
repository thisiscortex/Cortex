import fs from 'fs';
import path from 'path';
import type { EngineKind } from '@/lib/engines/types';
import { findNodeBin, SCRIPTS_DIR, STATE_DIR } from '@/lib/paths';
import { actionLogEnv } from './action-log';

export interface NativeAutomationMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

/**
 * A narrow MCP adapter used by providers that cannot receive Cortex's dynamic
 * tools directly. The server only manages records in native-automations.json;
 * it never starts a process or executes the task itself.
 */
export function nativeAutomationMcpSpawnSpec(options: {
  provider: EngineKind;
  cwd: string;
  slug: string;
  sessionId?: string;
  model?: string;
  reasoning?: string;
}): NativeAutomationMcpSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'native-automation-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;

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
      CORTEX_PROJECT_DIR: STATE_DIR,
      CORTEX_AUTOMATION_PROVIDER: options.provider,
      CORTEX_AUTOMATION_CWD: path.resolve(options.cwd),
      CORTEX_AUTOMATION_SLUG: options.slug,
      CORTEX_AUTOMATION_SESSION_ID: options.sessionId || '',
      CORTEX_AUTOMATION_MODEL: options.model || '',
      CORTEX_AUTOMATION_REASONING: options.reasoning || '',
    },
  };
}

/** Codex app-server receives MCP configuration as TOML overrides. */
export function codexNativeAutomationMcpArgs(spec: NativeAutomationMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.cortex_automations.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.cortex_automations.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.cortex_automations.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

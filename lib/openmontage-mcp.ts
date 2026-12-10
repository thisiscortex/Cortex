import fs from 'fs';
import path from 'path';
import { findNodeBin, OPENMONTAGE_DIR, SCRIPTS_DIR } from './paths';
import { actionLogEnv } from './action-log';

export interface OpenMontageMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export function openmontageMcpSpawnSpec(): OpenMontageMcpSpawnSpec | null {
  const serverPath = path.join(SCRIPTS_DIR, 'openmontage-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  if (!fs.existsSync(OPENMONTAGE_DIR)) return null;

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
      OPENMONTAGE_DIR,
    },
  };
}

export function codexOpenmontageMcpArgs(spec: OpenMontageMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.openmontage.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.openmontage.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.openmontage.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

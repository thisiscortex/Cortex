import fs from 'node:fs';
import path from 'node:path';
import { actionLogEnv } from './action-log';
import { callbotConfigPaths, installedCallbotApp } from './callbot-config';
import type { AppMcpSpec } from './appstore/engine/mcp';
import { findNodeBin, SCRIPTS_DIR } from './paths';

/** Builds up to 1.3.24 have no control server, so their tools could only fail.
 * The bundle ships unpacked (asar: false), which makes the file checkable. */
function hasControlServer(appPath: string): boolean {
  const resources = process.platform === 'win32'
    ? path.join(path.dirname(appPath), 'resources')
    : path.join(appPath, 'Contents', 'Resources');
  return fs.existsSync(path.join(resources, 'app', 'desktop', 'control-server.js'));
}

/**
 * MCP server that drives the installed CallBot app. It can place real calls,
 * so the caller offers it only to interactive chat sessions.
 */
export function callbotMcpSpawnSpec(options: { readOnly?: boolean } = {}): AppMcpSpec | null {
  const app = installedCallbotApp();
  if (!app || !hasControlServer(app.path)) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'callbot-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }
  return {
    name: 'callbot',
    nodeBin,
    serverPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CALLBOT_APP_PATH: app.path,
      CALLBOT_DATA_DIR: callbotConfigPaths().dataDir,
      ...(options.readOnly ? { CALLBOT_MCP_READ_ONLY: '1' } : {}),
    },
    toolTimeoutSec: 180,
  };
}

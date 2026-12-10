#!/usr/bin/env node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';

const candidates = [
  process.env.DOPAMINE_HYPERLIQUID_ROOT,
  path.join(os.homedir(), '.cortex-ai-sessions', 'addons', 'dopamine-hyperliquid', 'current'),
].filter(Boolean);
const root = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'tradingview-mcp', 'src', 'server.js')));

if (!root) {
  console.error('TradingView MCP is not installed. Install or repair Dopamine Trading from the Cortex App Store.');
  process.exit(1);
}

const env = { ...process.env, DOPAMINE_HYPERLIQUID_ROOT: root, TRADINGVIEW_MCP_ROOT: path.join(root, 'tradingview-mcp') };
for (const key of Object.keys(env)) {
  if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
}

// CORTEX_DOPAMINE_PASSIVE_LAUNCHER_V1
// Providers initialize MCP for ordinary chats and discovery, too. Desktop
// recovery belongs to explicit chart work; doing it here reopens TradingView
// after the user closes it and can restart it on every disconnected session.

const child = spawn(process.execPath, [path.join(root, 'tradingview-mcp', 'src', 'server.js')], {
  stdio: 'inherit', env, windowsHide: true,
});
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});

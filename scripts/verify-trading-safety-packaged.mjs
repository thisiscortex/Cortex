import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const app = process.argv[2];
assert(app, 'Pass an unpacked Electron application directory.');
const resources = app.endsWith('.app') ? path.join(app, 'Contents', 'Resources') : path.join(app, 'resources');
const standalone = path.join(resources, 'standalone');
const addon = path.join(standalone, 'addons', 'dopamine-trading');
for (const provider of ['plugins', 'plugins-claude']) {
  const plugin = path.join(addon, provider, 'dopamine-hyperliquid');
  const launcher = fs.readFileSync(path.join(plugin, 'mcp', 'launcher.mjs'), 'utf8');
  assert(launcher.includes('CORTEX_DOPAMINE_PASSIVE_LAUNCHER_V1'));
  assert(!launcher.includes('tradingview-ensure'));
  const skill = fs.readFileSync(path.join(plugin, 'skills', 'dopamine-trading', 'SKILL.md'), 'utf8');
  assert(skill.includes('Use only when the current user message explicitly names'));
  if (provider === 'plugins-claude') assert(skill.includes('disable-model-invocation: true'));
}
// Exercise the launchers that will actually ship, with a fixture MCP server and
// recovery spy. This catches a stale standalone copy even if source tests pass.
execFileSync(process.execPath, ['--test', 'addons/dopamine-trading/test/tradingview-launcher.test.js'], {
  stdio: 'inherit',
  env: { ...process.env, CORTEX_DOPAMINE_LAUNCHER_TEST_SOURCE: addon },
});
console.log('Packaged TradingView launchers passed passive startup/list/health regression.');

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAiTraderMcpInstallFixture } from './lib/verification-platform.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mcp-provider-list-')));
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = root;
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = root;
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');

try {
  const serverPath = path.join(root, 'mcp', 'server.mjs');
  fs.mkdirSync(path.dirname(serverPath), { recursive: true });
  fs.writeFileSync(serverPath, 'export {};\n');
  fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({
    mcpServers: { plugin_server: { command: 'node', args: ['${PLUGIN_ROOT}/mcp/server.mjs'] } },
  }));

  const { __testUtils, listMcpServers, managePlugin, mcpProviderCliContext, migrateLegacyMcpRegistrations } = await import('../lib/mcp');
  const { aiTraderMcpInstallAvailable } = await import('../lib/ai-trader-mcp');
  const { crmMcpSpawnSpec, mintCrmMcpTurnCapability } = await import('../lib/comp-crm/mcp');
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ installedProducts: { 'ai-trader': true, 'comp-crm': true } }));
  assert.equal(aiTraderMcpInstallAvailable(), false);
  assert.equal(crmMcpSpawnSpec(mintCrmMcpTurnCapability({ sessionId: 'qa', turnId: 'qa', origin: 'http://127.0.0.1:3100' })), null);
  writeAiTraderMcpInstallFixture(root);
  assert.equal(aiTraderMcpInstallAvailable(), true);
  fs.unlinkSync(path.join(root, 'appstore/ai-trader/current/runtime/options.html'));
  assert.equal(aiTraderMcpInstallAvailable(), false);
  assert.equal(__testUtils.codexStdioServerAvailable({ command: 'cortex-qa-missing-command' }), false);
  assert.equal(__testUtils.codexStdioServerAvailable({ command: 'node', args: ['missing.mjs'], cwd: root }), false);
  if (process.platform !== 'win32' && fs.existsSync('/usr/bin/env')) {
    assert.equal(__testUtils.codexStdioServerAvailable({ command: '/usr/bin/env', args: ['cortex-qa-missing-command'] }), false);
    assert.equal(__testUtils.codexStdioServerAvailable({ command: '/usr/bin/env', args: ['PATH=' + root, '--', process.execPath] }), true);
  }
  assert.equal(__testUtils.claudeStdioServerAvailable('cortex-qa-missing-command --serve'), false);
  assert.equal(__testUtils.claudeStdioServerAvailable(JSON.stringify(path.join(root, 'missing command')) + ' --serve'), false);
  assert.equal(__testUtils.claudeStdioServerAvailable(path.join(root, 'missing command') + ' --serve'), false);
  assert.equal(__testUtils.claudeStdioServerAvailable(JSON.stringify(process.execPath) + ' --version'), true);
  const owners = __testUtils.codexPluginMcpOwners({ installed: [{
    pluginId: 'fixture@example',
    installed: true,
    source: { path: root },
  }] });
  const owner = owners.get('plugin_server');
  assert.equal(owner?.pluginId, 'fixture@example');
  assert.equal(__testUtils.codexStdioServerAvailable({
    command: 'node',
    args: ['${PLUGIN_ROOT}/mcp/server.mjs'],
  }, owner), true, 'an installed plugin MCP with a real server must remain visible');
  assert.equal(__testUtils.codexStdioServerAvailable({
    command: 'node',
    args: ['${PLUGIN_ROOT}/mcp/server.mjs'],
  }), false, 'an orphaned plugin MCP must be hidden');
  assert.equal(__testUtils.codexStdioServerAvailable({
    command: path.join(root, 'missing-server'),
    args: [],
  }), false, 'a removed stdio executable must be hidden');
  const staleCachedServer = path.join(root, 'plugins', 'cache', 'market', 'plugin', 'server.mjs');
  fs.mkdirSync(path.dirname(staleCachedServer), { recursive: true });
  fs.writeFileSync(staleCachedServer, 'export {};\n');
  assert.equal(__testUtils.codexStdioServerAvailable({ command: process.execPath, args: [staleCachedServer] }), false,
    'a cached plugin server without an installed plugin owner must be hidden');
  assert.equal(__testUtils.codexStdioServerAvailable({
    command: process.execPath,
    args: [serverPath],
  }), true, 'a configured MCP with real executable and script must remain visible');

  const marketplace = path.join(root, 'marketplace');
  const pluginRoot = path.join(marketplace, 'plugins', 'fixture');
  const pluginId = 'fixture@cortex-qa';
  fs.mkdirSync(path.join(pluginRoot, '.codex-plugin'), { recursive: true });
  fs.mkdirSync(path.join(marketplace, '.agents', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(pluginRoot, '.codex-plugin', 'plugin.json'), JSON.stringify({
    name: 'fixture', version: '1.0.0', mcpServers: './.mcp.json',
  }));
  fs.writeFileSync(path.join(pluginRoot, '.mcp.json'), JSON.stringify({
    mcpServers: {
      qa_shared: { command: process.execPath, args: [serverPath] },
      qa_plugin_only: { command: process.execPath, args: [serverPath] },
    },
  }));
  fs.writeFileSync(path.join(marketplace, '.agents', 'plugins', 'marketplace.json'), JSON.stringify({
    name: 'cortex-qa',
    plugins: [{ name: 'fixture', source: { source: 'local', path: './plugins/fixture' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_USE' }, category: 'Developer Tools' }],
  }));
  const { binPath, env } = mcpProviderCliContext('codex');
  assert.equal(env.CODEX_HOME, path.join(root, 'codex'), 'Only the disposable Codex home may be modified');
  fs.mkdirSync(path.join(root, 'codex'));
  const cli = (...args: string[]) => execFileSync(binPath, args, { env, cwd: root, encoding: 'utf8', timeout: 30_000 });
  cli('plugin', 'marketplace', 'add', marketplace, '--json');
  await managePlugin('codex', pluginId, 'install');
  cli('mcp', 'add', 'qa_shared', '--', process.execPath, '--version');
  cli('mcp', 'add', 'qa_independent_http', '--url', 'http://127.0.0.1:9/mcp?utm_source=plugin');
  const list = async () => listMcpServers('codex', { refresh: true });
  const before = await list();
  assert.equal(before.find(row => row.name === 'qa_independent_http')?.removable, true);
  assert.equal(before.find(row => row.name === 'qa_plugin_only')?.pluginId, pluginId);
  assert.equal(before.find(row => row.name === 'qa_shared')?.removable, true);
  await managePlugin('codex', pluginId, 'uninstall');
  const after = await list();
  assert.equal(after.some(row => row.name === 'qa_plugin_only'), false);
  assert.deepEqual(after.find(row => row.name === 'qa_shared'), before.find(row => row.name === 'qa_shared'));
  const legacy = path.join(root, 'scripts', 'computer-mcp', 'server.mjs');
  cli('mcp', 'add', 'computer_control', '--env', 'ELECTRON_RUN_AS_NODE=1', '--', 'node', legacy);
  await migrateLegacyMcpRegistrations();
  const config = path.join(root, 'codex', 'config.toml');
  assert.doesNotMatch(fs.readFileSync(config, 'utf8'), /\[mcp_servers\.computer_control\]/);
  cli('mcp', 'add', 'computer_control', '--', process.execPath, '--version');
  const custom = fs.readFileSync(config, 'utf8');
  await migrateLegacyMcpRegistrations();
  assert.equal(fs.readFileSync(config, 'utf8'), custom, 'same-name user registration must be preserved byte for byte');
  console.log('PASS: real Codex uninstall drops the plugin MCP and preserves the same-name user MCP');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

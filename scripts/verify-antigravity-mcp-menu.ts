import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canOpenMcpCommand } from '../components/session-workspace/mcpManagerCommands';
import { listAntigravityMcpServers, antigravityMcpCreatorGuidance } from '../lib/antigravity-mcp-manager';
import { listSkills } from '../lib/skills';
import { withRuntimeMemory, stripBrowserMemory } from '../lib/browser-memory';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-mcp-menu-'));
try {
  assert.ok(canOpenMcpCommand('antigravity', '/mcp'));
  assert.ok(canOpenMcpCommand('antigravity', '/MCP  '));
  for (const command of ['/plugin', '/mcp-creator', '/mcp creator', '/mcp extra']) {
    assert.equal(canOpenMcpCommand('antigravity', command), false);
  }
  assert.ok(canOpenMcpCommand('claude', '/plugin'));
  assert.ok(canOpenMcpCommand('codex', '/mcp'));
  assert.equal(canOpenMcpCommand('grok', '/mcp'), false);
  assert.equal(canOpenMcpCommand('kimi', '/mcp'), false);
  const skills = listSkills('antigravity');
  assert.deepEqual(skills.map((skill) => skill.name), ['mcp-creator']);
  assert.ok(fs.existsSync(skills[0].path));
  for (const command of ['/mcp-creator', '/mcp creator build an echo server', 'Use the mcp-creator skill to help me create a new MCP server. Ask me what it should do first.']) {
    const guide = antigravityMcpCreatorGuidance(command);
    assert.ok(guide?.includes(skills[0].path));
    assert.equal(stripBrowserMemory(withRuntimeMemory(command, guide!)), command);
  }
  assert.equal(antigravityMcpCreatorGuidance('Discuss mcp-creator security'), null);
  assert.equal(antigravityMcpCreatorGuidance('/mcp-creator-other'), null);
  const config = path.join(root, 'mcp_config.json');
  assert.deepEqual(listAntigravityMcpServers(config), []);
  for (const content of ['', ' \n\t']) {
    fs.writeFileSync(config, content);
    assert.deepEqual(listAntigravityMcpServers(config), []);
  }
  fs.writeFileSync(config, JSON.stringify({ mcpServers: {
    local: { command: process.execPath, args: ['--token', 'fixture-secret'], env: { TOKEN: 'fixture-secret' } },
    missing: { command: 'cortex-qa-missing-command' },
    missingScript: { command: 'node', args: ['missing.mjs'], cwd: root },
    remote: { serverUrl: 'https://example.com/mcp?token=fixture-secret', headers: { Authorization: 'fixture-secret' } },
    disabled: { disabled: true },
  } }));
  const servers = listAntigravityMcpServers(config);
  assert.equal(servers.length, 3);
  assert.equal(servers[1].transport, 'http');
  assert.equal(servers[2].status, 'disabled');
  assert.ok(servers.every((server) => server.provider === 'antigravity' && !server.removable));
  assert.ok(!JSON.stringify(servers).includes('fixture-secret'));
  fs.writeFileSync(config, '{"TOKEN":"fixture-secret",broken}');
  assert.throws(() => listAntigravityMcpServers(config), (error: unknown) => error instanceof Error && !error.message.includes('fixture-secret'));

  // Exercise the route with native-file reads intercepted; never touch the
  // user's config or spawn a mutating CLI in this contract check.
  const nativeFile = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const originalRead = fs.readFileSync;
  let content = JSON.stringify({ mcpServers: { fixture: { command: 'node' } } });
  fs.readFileSync = ((file: any, options: any) => String(file) === nativeFile ? content : originalRead(file, options)) as typeof fs.readFileSync;
  try {
    const { GET, POST, DELETE } = await import('../app/api/mcp/route');
    const url = 'http://localhost/api/mcp?provider=antigravity';
    const response = await GET(new Request(url));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).servers[0].name, 'fixture');
    content = '{broken fixture-secret}';
    const broken = await GET(new Request(url));
    assert.equal(broken.status, 500);
    assert.ok(!JSON.stringify(await broken.json()).includes('fixture-secret'));
    assert.equal((await POST(new Request(url, { method: 'POST', body: JSON.stringify({ name: 'fixture', transport: 'stdio', command: 'node' }) }))).status, 400);
    assert.equal((await DELETE(new Request(`${url}&name=fixture`, { method: 'DELETE' }))).status, 400);
  } finally { fs.readFileSync = originalRead; }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Antigravity MCP menu, creator guidance and config projection verified');

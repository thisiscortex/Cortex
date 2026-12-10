import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Filesystem proof for lib/user-mcps.ts: listing reads manifests only, and
// removal refuses names that could escape the root. Gemini lifecycle uses a
// controlled CLI fixture; all provider configs are isolated from the user.

const { isValidUserMcpName, listUserMcps, registerUserMcp, removeUserMcp } = await import('../lib/user-mcps');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'user-mcps-'));
const originalHomedir = os.homedir;
os.homedir = () => root;
const envKeys = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME', 'GEMINI_BIN'];
const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude-config');
process.env.CODEX_HOME = path.join(root, 'codex-home');
process.env.GEMINI_CLI_HOME = path.join(root, 'gemini-home');
try {
  const write = (name: string, manifest: object | null) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    if (manifest) fs.writeFileSync(path.join(dir, 'cortex-mcp.json'), JSON.stringify(manifest), 'utf8');
  };
  write('alpha', { name: 'alpha', description: 'first', createdAt: '2026-01-01T00:00:00Z', command: '/usr/bin/node', args: ['server.mjs'], envKeys: ['API_KEY'] });
  write('relative', { name: 'relative', command: 'node', args: [] });
  write('no-manifest', null);
  write('mismatch', { name: 'other' });
  fs.writeFileSync(path.join(root, 'stray.txt'), 'x');

  const listed = listUserMcps({ root });
  assert.deepEqual(listed.map((server) => server.name), ['alpha', 'relative'], 'only valid manifests are listed');
  assert.equal(listed[0].command, '/usr/bin/node');

  // Host-side registration validates everything before touching a provider CLI.
  assert.throws(() => registerUserMcp('alpha', 'grok', {}, { root }), /Unsupported provider/);
  assert.throws(() => registerUserMcp('../alpha', 'codex', {}, { root }), /Invalid MCP name/);
  assert.throws(() => registerUserMcp('no-manifest', 'codex', {}, { root }), /Not a user-created MCP/);
  assert.throws(() => registerUserMcp('relative', 'codex', {}, { root }), /absolute path/);
  assert.throws(() => registerUserMcp('alpha', 'codex', {}, { root }), /Missing value for API_KEY/);
  assert.throws(() => registerUserMcp('alpha', 'codex', { API_KEY: 42 }, { root }), /Missing value for API_KEY/);
  assert.deepEqual(listed[0].envKeys, ['API_KEY']);
  assert.equal(listed[0].registrations.length, 4);

  for (const bad of ['../alpha', 'a/b', '', 'x'.repeat(49), 'sp ace', undefined]) {
    assert.equal(isValidUserMcpName(bad), false, `rejects ${String(bad)}`);
    assert.throws(() => removeUserMcp(bad as string, { root }), /Invalid MCP name/);
  }
  assert.throws(() => removeUserMcp('no-manifest', { root }), /Not a user-created MCP/);
  assert.ok(fs.existsSync(path.join(root, 'no-manifest')), 'unmanaged folder untouched');

  const geminiDir = path.join(process.env.GEMINI_CLI_HOME!, '.gemini');
  const geminiSettings = path.join(geminiDir, 'settings.json');
  fs.mkdirSync(geminiDir, { recursive: true });
  fs.writeFileSync(geminiSettings, JSON.stringify({ theme: 'keep', mcpServers: { other: { command: 'keep' } } }));
  const fakeGemini = path.join(root, 'gemini');
  process.env.GEMINI_BIN = fakeGemini;
  const fixture = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] !== 'mcp' || args[2] !== '--scope' || args[3] !== 'user') process.exit(2);
const file = path.join(process.env.GEMINI_CLI_HOME, '.gemini', 'settings.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
if (args[1] === 'remove') delete raw.mcpServers[args[4]];
else {
  const env = {};
  let i = 6;
  while (args[i] === '--env') {
    const pair = args[i + 1]; const eq = pair.indexOf('=');
    env[pair.slice(0, eq)] = pair.slice(eq + 1); i += 2;
  }
  if (args[i + 2] !== '--') process.exit(3);
  raw.mcpServers[args[i]] = { command: args[i + 1], args: args.slice(i + 3), env };
}
fs.writeFileSync(file, JSON.stringify(raw));
`;
  fs.writeFileSync(fakeGemini, fixture, { mode: 0o755 });
  assert.throws(() => registerUserMcp('alpha', 'gemini', { API_KEY: 'fixture=value' }, { root }), /containing/);
  registerUserMcp('alpha', 'gemini', { API_KEY: 'fixture-secret', EXTRA: 'ignored' }, { root });
  const saved = JSON.parse(fs.readFileSync(geminiSettings, 'utf8'));
  assert.equal(saved.theme, 'keep', 'unrelated Gemini settings preserved');
  assert.equal(saved.mcpServers.other.command, 'keep', 'unrelated server preserved');
  assert.deepEqual(saved.mcpServers.alpha, { command: '/usr/bin/node', args: ['server.mjs'], env: { API_KEY: 'fixture-secret' } });
  assert.equal(listUserMcps({ root })[0].registrations.find((entry) => entry.provider === 'gemini')?.status, 'registered');
  assert.equal(fs.readFileSync(path.join(root, 'alpha', 'cortex-mcp.json'), 'utf8').includes('fixture-secret'), false, 'manifest has no secret');

  fs.writeFileSync(fakeGemini, `#!${process.execPath}\nprocess.exit(0);\n`, { mode: 0o755 });
  // A successful exit without removing the config must preserve the folder.
  assert.throws(() => removeUserMcp('alpha', { root }), /did not remove/);
  assert.ok(fs.existsSync(path.join(root, 'alpha')));
  write('unsaved', { name: 'unsaved', command: '/usr/bin/node', args: [] });
  assert.throws(() => registerUserMcp('unsaved', 'gemini', {}, { root }), /did not save/);
  removeUserMcp('unsaved', { root });

  fs.writeFileSync(fakeGemini, `#!${process.execPath}\nconsole.error('bad fixture-secret'); process.exit(1);\n`, { mode: 0o755 });
  assert.throws(() => registerUserMcp('alpha', 'gemini', { API_KEY: 'fixture-secret' }, { root }), (error: unknown) => error instanceof Error && !error.message.includes('fixture-secret') && error.message.includes('[redacted]'));
  fs.writeFileSync(geminiSettings, '{broken');
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(listUserMcps({ root })[0].registrations.find((entry) => entry.provider === 'gemini')?.status, 'unknown');
    assert.throws(() => removeUserMcp('alpha', { root }), /Could not unregister/);
    assert.ok(fs.existsSync(path.join(root, 'alpha')));
  } finally { console.warn = warn; }
  fs.writeFileSync(geminiSettings, JSON.stringify(saved));
  fs.writeFileSync(fakeGemini, fixture, { mode: 0o755 });
  removeUserMcp('alpha', { root });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(geminiSettings, 'utf8')).mcpServers), ['other']);
  assert.equal(fs.existsSync(path.join(root, 'alpha')), false, 'folder removed');
  assert.deepEqual(listUserMcps({ root }).map((server) => server.name), ['relative']);
} finally {
  os.homedir = originalHomedir;
  for (const key of envKeys) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('user-mcps verified');

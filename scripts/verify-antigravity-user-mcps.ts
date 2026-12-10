import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerUserMcp, listUserMcps, removeUserMcp } from '../lib/user-mcps';
import { acquireAntigravityMcpConfig, assertAntigravityMcpConfigIdle } from '../lib/antigravity-mcp-config-lock';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-user-mcps-'));
const originalHomedir = os.homedir;
const keys = ['AGY_BIN', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME'];
const previousEnv = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
os.homedir = () => root;
process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude');
process.env.CODEX_HOME = path.join(root, 'codex');
process.env.GEMINI_CLI_HOME = path.join(root, 'gemini');
const config = path.join(root, '.gemini/config/mcp_config.json');
const bin = path.join(root, 'agy');
process.env.AGY_BIN = bin;
try {
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ preserved: true, mcpServers: { other: { command: 'keep' } } }));
  const dir = path.join(root, 'created/echo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cortex-mcp.json'), JSON.stringify({ name: 'echo', command: process.execPath, args: ['--server', 'space in path'], envKeys: ['API_KEY'] }));
  const options = { root: path.dirname(dir) };
  const fixture = `#!${process.execPath}
const fs = require('node:fs');
const a = process.argv.slice(2), file = ${JSON.stringify(config)};
const raw = JSON.parse(fs.readFileSync(file));
if (a[0] !== 'mcp') process.exit(2);
if (a[1] === 'remove') delete raw.mcpServers[a[2]];
else {
  if(a[2] !== '--type' || a[3] !== 'stdio') process.exit(3);
  let i=4, env={};
  while(a[i] === '--env') { const pair=a[i+1], eq=pair.indexOf('=');env[pair.slice(0,eq)]=pair.slice(eq+1);i+=2; }
  if(a[i+1] !== '--') process.exit(4);
  raw.mcpServers[a[i]]={command:a[i+2],args:a.slice(i+3),env};
}
fs.writeFileSync(file,JSON.stringify(raw));
`;
  fs.writeFileSync(bin, fixture, { mode: 0o755 });
  registerUserMcp('echo', 'antigravity', { API_KEY: 'fixture-secret=with-equals' }, options);
  const saved = JSON.parse(fs.readFileSync(config, 'utf8'));
  assert.equal(saved.preserved, true);
  assert.equal(saved.mcpServers.echo.env.API_KEY, 'fixture-secret=with-equals');
  assert.deepEqual(saved.mcpServers.echo.args, ['--server', 'space in path']);
  assert.equal(listUserMcps(options)[0].registrations.find((entry) => entry.provider === 'antigravity')?.status, 'registered');
  assert.ok(!fs.readFileSync(path.join(dir, 'cortex-mcp.json'), 'utf8').includes('fixture-secret'));
  const first = await acquireAntigravityMcpConfig();
  const next = acquireAntigravityMcpConfig();
  const before = fs.readFileSync(config);
  assert.throws(() => registerUserMcp('echo', 'antigravity', { API_KEY: 'secret' }, options), /Finish or stop/);
  assert.throws(() => removeUserMcp('echo', options), /Finish or stop/);
  assert.deepEqual(fs.readFileSync(config), before);
  first();
  const second = await next;
  assert.throws(assertAntigravityMcpConfigIdle, /Finish or stop/);
  second();
  assertAntigravityMcpConfigIdle();
  fs.writeFileSync(bin, `#!${process.execPath}\nprocess.exit(0);\n`);
  assert.throws(() => registerUserMcp('echo', 'antigravity', { API_KEY: 'different' }, options), /did not save/);
  assert.throws(() => removeUserMcp('echo', options), /did not remove/);
  assert.ok(fs.existsSync(dir));
  fs.writeFileSync(bin, `#!${process.execPath}\nconsole.error('fixture-secret');process.exit(1);\n`);
  assert.throws(() => registerUserMcp('echo', 'antigravity', { API_KEY: 'fixture-secret' }, options), (error: unknown) => error instanceof Error && !error.message.includes('fixture-secret'));
  fs.writeFileSync(config, '{broken private-secret');
  assert.throws(() => registerUserMcp('echo', 'antigravity', { API_KEY: 'secret' }, options), (error: unknown) => error instanceof Error && !error.message.includes('private-secret'));
  fs.writeFileSync(config, JSON.stringify(saved));
  fs.writeFileSync(bin, fixture);
  removeUserMcp('echo', options);
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(config, 'utf8')).mcpServers), ['other']);
  console.log('agy My MCPs registration/readback/removal, secret handling and shared turn lock passed (isolated CLI fixture).');
} finally {
  os.homedir = originalHomedir;
  for (const key of keys) { if (previousEnv[key] === undefined) delete process.env[key]; else process.env[key] = previousEnv[key]; }
  fs.rmSync(root, { recursive: true, force: true });
}

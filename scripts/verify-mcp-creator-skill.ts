import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Proof for the mcp-creator skill: bundle shape, ownership-safe install, and the
// scaffold -> selftest path of scripts/mcp-tool.mjs against a real stdio server.
// Codex/Gemini registration fixtures check persisted-config readback; real
// provider CLI registration is a separate isolated-home smoke test.

const ROOT = process.cwd();
const BUNDLE = path.join(ROOT, 'scripts', 'mcp-creator', 'skills', 'mcp-creator');
const { MCP_CREATOR_MARKER, installMcpCreatorSkill } = await import('../lib/mcp-creator-skill');

const skill = fs.readFileSync(path.join(BUNDLE, 'SKILL.md'), 'utf8');
assert.match(skill, /^---\nname: mcp-creator\ndescription: .+/m, 'frontmatter');
for (const file of ['templates/server.mjs', 'templates/package.json', 'scripts/mcp-tool.mjs']) {
  assert.ok(fs.existsSync(path.join(BUNDLE, file)), `${file} ships with the skill`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-creator-'));
try {
  const skillsRoot = path.join(tmp, 'skills');
  assert.equal(installMcpCreatorSkill(skillsRoot), 'installed');
  assert.equal(installMcpCreatorSkill(skillsRoot), 'current', 'idempotent');
  const installed = path.join(skillsRoot, 'mcp-creator');
  assert.ok(fs.existsSync(path.join(installed, MCP_CREATOR_MARKER)));
  assert.ok(path.isAbsolute(JSON.parse(fs.readFileSync(path.join(installed, 'config.json'), 'utf8')).userMcpsDir));

  const userRoot = path.join(tmp, 'skills-user');
  fs.mkdirSync(path.join(userRoot, 'mcp-creator'), { recursive: true });
  fs.writeFileSync(path.join(userRoot, 'mcp-creator', 'SKILL.md'), 'mine', 'utf8');
  assert.equal(installMcpCreatorSkill(userRoot), 'user-owned');
  assert.equal(fs.readFileSync(path.join(userRoot, 'mcp-creator', 'SKILL.md'), 'utf8'), 'mine', 'user skill untouched');

  // Point the installed copy at a temp user-mcps root, then drive the CLI.
  const userMcps = path.join(tmp, 'user-mcps');
  fs.writeFileSync(path.join(installed, 'config.json'), JSON.stringify({ userMcpsDir: userMcps }), 'utf8');
  const tool = path.join(installed, 'scripts', 'mcp-tool.mjs');
  const { CORTEX_DATA_DIR: _hostDataDir, ...baseEnv } = process.env;
  const run = (...args: string[]) => spawnSync('node', [tool, ...args], {
    encoding: 'utf8',
    env: { ...baseEnv, MCP_TOOL_SKIP_INSTALL: '1' },
  });

  assert.notEqual(run('scaffold', '../escape').status, 0, 'path traversal rejected');
  assert.notEqual(run('scaffold', 'bad name').status, 0, 'invalid name rejected');
  const scaffold = run('scaffold', 'verify-echo', '--description', 'verifier server');
  assert.equal(scaffold.status, 0, scaffold.stderr);
  const dir = path.join(userMcps, 'verify-echo');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'cortex-mcp.json'), 'utf8'));
  assert.equal(manifest.name, 'verify-echo');
  assert.deepEqual(manifest.providers, []);
  assert.notEqual(run('scaffold', 'verify-echo').status, 0, 'existing server not overwritten');

  const selftest = run('selftest', 'verify-echo');
  assert.equal(selftest.status, 0, selftest.stderr);
  assert.match(selftest.stdout, /ok: echo/);
  assert.notEqual(run('register', 'verify-echo', '--provider', 'grok').status, 0, 'unsupported provider rejected');

  // A sandboxed session can make the provider CLI exit 0 without saving the
  // config. Register must trust the config file, not the exit code.
  const fakeBin = path.join(tmp, 'bin');
  const codexHome = path.join(tmp, 'codex-home');
  fs.mkdirSync(fakeBin, { recursive: true });
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(path.join(codexHome, 'config.toml'), '[mcp_servers.other]\ncommand = "x"\n', 'utf8');
  const fakeCodex = path.join(fakeBin, 'codex');
  const registerWith = (script: string) => {
    fs.writeFileSync(fakeCodex, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return spawnSync('node', [tool, 'register', 'verify-echo', '--provider', 'codex'], {
      encoding: 'utf8',
      env: { ...baseEnv, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, CODEX_HOME: codexHome },
    });
  };
  const silent = registerWith('echo "Added global MCP server"; exit 0');
  assert.notEqual(silent.status, 0, 'unsaved registration is a failure');
  assert.match(silent.stderr, /not in its config/);
  const blocked = registerWith('echo "Operation not permitted" >&2; exit 1');
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /escalated permissions/);
  const saved = registerWith(`printf '\\n[mcp_servers.verify-echo]\\ncommand = "node"\\n' >> "${path.join(codexHome, 'config.toml')}"`);
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(saved.stdout, /verified/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'cortex-mcp.json'), 'utf8')).providers, ['codex']);

  // Gemini follows the same persisted-config rule, including command/env readback.
  const geminiHome = path.join(tmp, 'gemini-home');
  const settingsFile = path.join(geminiHome, '.gemini', 'settings.json');
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ mcpServers: {} }));
  const fakeGemini = path.join(fakeBin, 'gemini');
  const registerGemini = (script: string, value = 'fixture-secret') => {
    fs.writeFileSync(fakeGemini, `#!${process.execPath}\n${script}\n`, { mode: 0o755 });
    return spawnSync('node', [tool, 'register', 'verify-echo', '--provider', 'gemini', '--env', `TEST_KEY=${value}`], {
      encoding: 'utf8', env: { ...baseEnv, GEMINI_BIN: fakeGemini, GEMINI_CLI_HOME: geminiHome },
    });
  };
  assert.notEqual(registerGemini('process.exit(0)').status, 0, 'Gemini false success rejected');
  const rejectedEnv = registerGemini('process.exit(0)', 'fixture=value');
  assert.notEqual(rejectedEnv.status, 0);
  assert.match(rejectedEnv.stderr, /containing "="/);
  const geminiSaved = registerGemini(`
const fs = require('node:fs'); const path = require('node:path');
const argv = process.argv.slice(2);
if (argv[2] !== '--scope' || argv[3] !== 'user' || argv[10] !== '--') process.exit(2);
const file = path.join(process.env.GEMINI_CLI_HOME, '.gemini', 'settings.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
raw.mcpServers[argv[8]] = { command: argv[9], args: argv.slice(11), env: { TEST_KEY: 'fixture-secret' } };
fs.writeFileSync(file, JSON.stringify(raw));
`);
  assert.equal(geminiSaved.status, 0, geminiSaved.stderr);
  const geminiManifest = fs.readFileSync(path.join(dir, 'cortex-mcp.json'), 'utf8');
  assert.deepEqual(JSON.parse(geminiManifest).providers, ['codex', 'gemini']);
  assert.ok(!geminiManifest.includes('fixture-secret'), 'Gemini secret stays out of manifest');

  // Inside an app session the host's CORTEX_DATA_DIR wins over config.json, so
  // products sharing the skill roots (Cortex, W3I) keep separate folders.
  const hostDataDir = path.join(tmp, 'host-data');
  const viaEnv = spawnSync('node', [tool, 'scaffold', 'env-root'], {
    encoding: 'utf8',
    env: { ...baseEnv, MCP_TOOL_SKIP_INSTALL: '1', CORTEX_DATA_DIR: hostDataDir },
  });
  assert.equal(viaEnv.status, 0, viaEnv.stderr);
  assert.ok(fs.existsSync(path.join(hostDataDir, 'user-mcps', 'env-root', 'cortex-mcp.json')), 'env root used');
  assert.equal(fs.existsSync(path.join(userMcps, 'env-root')), false, 'config root not used when env is set');

  // A server that prints to stdout breaks the protocol and must fail the selftest.
  fs.writeFileSync(path.join(dir, 'server.mjs'), "console.log('hello');\nsetInterval(() => {}, 1000);\n", 'utf8');
  assert.notEqual(run('selftest', 'verify-echo').status, 0, 'stdout pollution detected');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('mcp-creator skill verified');

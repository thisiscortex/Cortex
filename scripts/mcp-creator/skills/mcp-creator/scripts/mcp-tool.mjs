#!/usr/bin/env node
/**
 * Deterministic steps of the mcp-creator skill. The agent writes the tool code;
 * this script owns the directory layout, the manifest, the self-test and the
 * provider registration so those cannot drift between runs.
 *
 *   node mcp-tool.mjs scaffold <name> --description "<text>"
 *   node mcp-tool.mjs selftest <name>
 *   node mcp-tool.mjs register <name> --provider claude|codex|gemini [--env KEY=VALUE]...
 *   Antigravity registration is performed by the Cortex host My MCPs UI.
 *
 * Keep the layout and manifest shape in sync with lib/user-mcps.ts.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.dirname(HERE);
const NAME_RE = /^[A-Za-z0-9_-]{1,48}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PROVIDERS = ['claude', 'codex', 'gemini', 'antigravity'];
const MANIFEST = 'cortex-mcp.json';

function fail(message) {
  console.error(`mcp-tool: ${message}`);
  process.exit(1);
}

function userMcpsRoot() {
  // Inside an app session the host passes its own state root, so Cortex and W3I
  // (which share the provider skill roots) each write to their own folder.
  if (process.env.CORTEX_DATA_DIR && path.isAbsolute(process.env.CORTEX_DATA_DIR)) {
    return path.join(process.env.CORTEX_DATA_DIR, 'user-mcps');
  }
  // Outside the app (a plain terminal), use the root of the product that last
  // installed the skill.
  try {
    const config = JSON.parse(fs.readFileSync(path.join(SKILL_DIR, 'config.json'), 'utf8'));
    if (typeof config.userMcpsDir === 'string' && path.isAbsolute(config.userMcpsDir)) return config.userMcpsDir;
  } catch {
    /* fall through to the default profile */
  }
  return path.join(os.homedir(), '.cortex-ai-sessions', 'user-mcps');
}

// process.execPath is often a versioned path (Homebrew Cellar) that disappears
// on upgrade. Prefer the PATH entry that resolves to the same binary, which is a
// stable symlink such as /opt/homebrew/bin/node.
function stableNodePath() {
  let actual;
  try { actual = fs.realpathSync(process.execPath); } catch { return process.execPath; }
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, exe);
    try {
      if (fs.realpathSync(candidate) === actual) return candidate;
    } catch {
      /* not on this PATH entry */
    }
  }
  return process.execPath;
}

function serverDir(name) {
  if (!NAME_RE.test(name || '')) fail('name must match [A-Za-z0-9_-]{1,48}');
  const root = userMcpsRoot();
  const dir = path.join(root, name);
  if (path.dirname(dir) !== root) fail('name escapes the user-mcps directory');
  return dir;
}

function parseFlags(args) {
  const flags = { env: [] };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--description') flags.description = args[++i] ?? '';
    else if (arg === '--provider') flags.provider = args[++i] ?? '';
    else if (arg === '--env') flags.env.push(args[++i] ?? '');
    else fail(`unknown argument ${arg}`);
  }
  return flags;
}

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch {
    return fail(`no ${MANIFEST} in ${dir}; run scaffold first`);
  }
}

function scaffold(name, flags) {
  const dir = serverDir(name);
  if (fs.existsSync(dir)) fail(`${dir} already exists; choose another name or ask the user before replacing it`);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ['server.mjs', 'package.json']) {
    const body = fs.readFileSync(path.join(SKILL_DIR, 'templates', file), 'utf8').replaceAll('__NAME__', name);
    fs.writeFileSync(path.join(dir, file), body, 'utf8');
  }
  const manifest = {
    name,
    description: (flags.description || '').slice(0, 300),
    createdAt: new Date().toISOString(),
    providers: [],
    command: stableNodePath(),
    args: [path.join(dir, 'server.mjs')],
    envKeys: [],
  };
  fs.writeFileSync(path.join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  // The verifier sets this and links the repo's node_modules instead of hitting the network.
  if (process.env.MCP_TOOL_SKIP_INSTALL !== '1') {
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--silent'], { cwd: dir, stdio: 'inherit' });
  }
  console.log(`scaffolded ${dir}\nedit ${path.join(dir, 'server.mjs')}, then run selftest`);
}

async function selftest(name) {
  const dir = serverDir(name);
  const manifest = readManifest(dir);
  const child = spawn(manifest.command, manifest.args, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const pending = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { fail(`non-JSON on stdout (stdout is the protocol; log to stderr): ${line.slice(0, 120)}`); }
      pending.get(message.id)?.(message);
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (id, method, params) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out\n${stderr}`)), 15000);
    pending.set(id, (message) => { clearTimeout(timer); resolve(message); });
    send({ jsonrpc: '2.0', id, method, params });
  });
  try {
    const init = await request(1, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'mcp-creator-selftest', version: '1.0.0' },
    });
    if (init.error) throw new Error(`initialize failed: ${JSON.stringify(init.error)}`);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const listed = await request(2, 'tools/list', {});
    const tools = listed.result?.tools ?? [];
    if (!tools.length) throw new Error('server exposes no tools');
    console.log(`ok: ${tools.map((tool) => tool.name).join(', ')}`);
  } catch (error) {
    console.error(`selftest failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    child.kill();
  }
}

// Same sources lib/user-mcps.ts reads. A sandboxed session can make the CLI
// report success without persisting (Claude) or fail outright (Codex), so the
// config file, not the exit code, decides whether registration happened.
function isRegistered(provider, name) {
  try {
    if (provider === 'gemini') {
      const home = process.env.GEMINI_CLI_HOME || os.homedir();
      const file = path.join(home, '.gemini', 'settings.json');
      return Object.hasOwn(JSON.parse(fs.readFileSync(file, 'utf8'))?.mcpServers ?? {}, name);
    }
    if (provider === 'claude') {
      const dir = process.env.CLAUDE_CONFIG_DIR;
      const file = dir ? path.join(dir, '.claude.json') : path.join(os.homedir(), '.claude.json');
      return Object.hasOwn(JSON.parse(fs.readFileSync(file, 'utf8'))?.mcpServers ?? {}, name);
    }
    const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const toml = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
    return new RegExp(`^\\s*\\[mcp_servers\\.(?:"${name}"|${name})\\]\\s*$`, 'm').test(toml);
  } catch {
    return false;
  }
}

const REGISTER_HELP = 'Registration writes the provider config in your home folder, which a sandboxed '
  + 'session cannot do. Rerun this command with escalated permissions (approval required), or ask the '
  + 'user to open MCP manager -> My MCPs and press Register.';

function runGemini(args) {
  let bin = process.env.GEMINI_BIN || 'gemini';
  if (process.platform === 'win32') {
    if (!process.env.GEMINI_BIN) {
      bin = execFileSync('where', ['gemini'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
    }
    if (/\.cmd$/i.test(bin)) {
      const entry = path.join(path.dirname(bin), 'node_modules', '@google', 'gemini-cli', 'dist', 'index.js');
      args = [entry, ...args];
      bin = process.execPath;
    }
  }
  // Keep secrets out of inherited output and retain argv boundaries, no shell.
  execFileSync(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
}

function register(name, flags) {
  const dir = serverDir(name);
  const manifest = readManifest(dir);
  if (!PROVIDERS.includes(flags.provider)) fail(`--provider must be one of ${PROVIDERS.join(', ')}`);
  if (flags.provider === 'antigravity') {
    fail('Register with Antigravity (agy CLI) in Cortex MCP manager -> My MCPs after the current turn finishes. Do not use Gemini CLI or modify the temporary Antigravity config from an agent turn.');
  }
  const env = {};
  for (const pair of flags.env) {
    const eq = pair.indexOf('=');
    const key = eq > 0 ? pair.slice(0, eq) : '';
    if (!ENV_KEY_RE.test(key)) fail(`invalid --env ${key || pair}; expected KEY=VALUE`);
    env[key] = pair.slice(eq + 1);
  }
  try {
    if (flags.provider === 'claude') {
      const json = { type: 'stdio', command: manifest.command, args: manifest.args, env };
      execFileSync('claude', ['mcp', 'add-json', name, JSON.stringify(json), '-s', 'user'], { stdio: 'inherit' });
    } else if (flags.provider === 'gemini') {
      if (Object.values(env).some((value) => value.includes('='))) {
        fail('Gemini CLI cannot safely save env values containing "=" via --env. Configure this server in Gemini settings manually.');
      }
      const envArgs = Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
      runGemini(['mcp', 'add', '--scope', 'user', '--transport', 'stdio',
        ...envArgs, name, manifest.command, '--', ...manifest.args]);
    } else {
      const envArgs = Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
      execFileSync('codex', ['mcp', 'add', name, ...envArgs, '--', manifest.command, ...manifest.args], { stdio: 'inherit' });
    }
  } catch {
    fail(`${flags.provider} registration failed. ${REGISTER_HELP}`);
  }
  if (!isRegistered(flags.provider, name)) {
    fail(`${flags.provider} reported success but ${name} is not in its config. ${REGISTER_HELP}`);
  }
  if (flags.provider === 'gemini') {
    const file = path.join(process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini', 'settings.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))?.mcpServers?.[name];
    if (saved?.command !== manifest.command || JSON.stringify(saved?.args || []) !== JSON.stringify(manifest.args)
      || Object.entries(env).some(([key, value]) => saved?.env?.[key] !== value)) {
      fail('Gemini did not save the requested command, args and env. Review its settings before using this server.');
    }
  }
  // Bookkeeping only: My MCPs reads registrations from the provider configs, so
  // a sandbox that blocks this write must not turn a real registration into a failure.
  try {
    manifest.providers = [...new Set([...(manifest.providers || []), flags.provider])];
    // The manifest keeps env key names only; values live in the provider config.
    manifest.envKeys = [...new Set([...(manifest.envKeys || []), ...Object.keys(env)])];
    fs.writeFileSync(path.join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  } catch (error) {
    console.error(`mcp-tool: registered, but could not update ${MANIFEST}: ${error.message}`);
  }
  console.log(`registered ${name} with ${flags.provider} (verified in its config); start a new session to use it`);
}

const [command, name, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);
if (command === 'scaffold') scaffold(name, flags);
else if (command === 'selftest') await selftest(name);
else if (command === 'register') register(name, flags);
else fail('usage: mcp-tool.mjs scaffold|selftest|register <name> [flags]');

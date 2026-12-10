#!/usr/bin/env node
// Agent-reviewed recipes, shared payload, native four-provider adapters.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const PROVIDERS = ['claude', 'codex', 'antigravity', 'muse'];
const NAME = /^[a-z][a-z0-9_-]{0,47}$/;
export function acquireBundleLock(file) {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8'));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') fs.unlinkSync(file); }
    }
  } catch { /* absent lock */ }
  let fd; try { fd = fs.openSync(file, 'wx', 0o600); } catch { throw new Error('This bundle already has an operation in progress'); }
  fs.writeFileSync(fd, String(process.pid));
  return () => { fs.closeSync(fd); fs.unlinkSync(file); };
}
function inside(root, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative)) throw new Error('Expected a relative payload path');
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error('Payload path escapes source');
  return target;
}
function command(value) {
  if (!Array.isArray(value) || !value.length || value.some(v => typeof v !== 'string' || v.includes('\0'))) throw new Error('Commands must be non-empty argv arrays');
  return value;
}
function managedDependency(dep) {
  // A requirements/input file beneath ROOT says nothing about pip's install
  // destination. Only a probe executable inside the owned runtime can establish
  // a bundle-local runtime; global probes need explicit cleanup metadata.
  return dep.probe?.[0]?.startsWith('${ROOT}/')
    && !!dep.install?.[process.platform]?.length
    && dep.install[process.platform].every(step => step.some(arg => arg.includes('${ROOT}')));
}
export function validateRecipe(raw) {
  if (raw?.version !== 1 || !NAME.test(raw.name || '') || !path.isAbsolute(raw.source || '')) throw new Error('Expected recipe version 1, a valid name and absolute source');
  const source = fs.realpathSync(raw.source);
  const skill = inside(source, raw.skillPath || '.');
  if (!fs.existsSync(path.join(skill, 'SKILL.md'))) throw new Error('Selected payload has no SKILL.md');
  for (const dep of raw.dependencies || []) {
    if (!NAME.test(dep.name || '')) throw new Error('Invalid dependency name');
    command(dep.probe);
    for (const step of dep.install?.[process.platform] || []) command(step);
  }
  for (const step of raw.setup || []) command(step);
  for (const step of raw.verify || []) command(step);
  if (raw.mcp) {
    command(raw.mcp.argv);
    if (!NAME.test(raw.mcp.name || raw.name)) throw new Error('Invalid MCP name');
    if (!raw.mcp.smoke?.name || !raw.mcp.smoke.readOnly) throw new Error('MCP needs an explicitly read-only smoke tool');
  }
  return { ...raw, source, skillPath: raw.skillPath || '.', dependencies: raw.dependencies || [], setup: raw.setup || [], verify: raw.verify || [] };
}
export async function run(argv, cwd, env, timeout = 300_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    child.stdout.on('data', b => { output = (output + b).slice(-100_000); });
    child.stderr.on('data', b => { output = (output + b).slice(-100_000); });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Command timed out')); }, timeout);
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('exit', code => { clearTimeout(timer); resolve({ ok: code === 0, output }); });
  });
}
function copyPayload(source, destination) {
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const item of fs.readdirSync(src, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.venv', '__pycache__'].includes(item.name)) continue;
      const from = path.join(src, item.name), to = path.join(dst, item.name);
      if (item.isSymbolicLink()) throw new Error('Source symlinks require a materialized payload');
      if (item.isDirectory()) walk(from, to);
      else if (item.isFile()) fs.copyFileSync(from, to);
    }
  };
  walk(source, destination);
}
export function treeHash(root) {
  const hash = createHash('sha256');
  const walk = (dir, rel = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (['.git', 'node_modules', '.venv', '__pycache__', '.cortex-bundle.json'].includes(entry.name)) continue;
      const name = path.join(rel, entry.name), file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Symlink payload refused');
      if (entry.isDirectory()) walk(file, name);
      else { hash.update(name); hash.update(fs.readFileSync(file)); }
    }
  };
  walk(root); return hash.digest('hex');
}
export async function mcpSmoke(argv, cwd, env, smoke) {
  // MCP JSONL stdio is the common contract; no package-specific tool knowledge.
  const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buffer = '', nextId = 0;
  const pending = new Map();
  child.stderr.resume();
  const fail = error => { for (const entry of pending.values()) entry.reject(error); pending.clear(); };
  child.on('error', fail); child.on('exit', () => fail(new Error('MCP exited')));
  child.stdout.on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 2_000_000) { fail(new Error('MCP output too large')); child.kill(); return; }
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      try { const msg = JSON.parse(line); const entry = pending.get(msg.id); if (entry) { pending.delete(msg.id); msg.error ? entry.reject(new Error('MCP protocol error')) : entry.resolve(msg.result); } } catch { /* incomplete/non-protocol noise cannot count as success */ }
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP ${method} timed out`)); }, 30_000);
    pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  try {
    await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cortex-bundle', version: '1' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const listed = await request('tools/list', {});
    if (!listed.tools?.some(t => t.name === smoke.name)) throw new Error('Smoke tool absent from inventory');
    const result = await request('tools/call', { name: smoke.name, arguments: smoke.arguments || {} });
    if (result.isError || !Array.isArray(result.content)) throw new Error('Smoke tool failed');
    return { tools: listed.tools.map(t => t.name), smokeTool: smoke.name };
  } finally { child.kill(); fail(new Error('MCP closed')); }
}
export async function installBundle(raw, options = {}) {
  const recipe = validateRecipe(raw);
  const home = options.home || os.homedir();
  const root = options.root || path.join(process.env.CORTEX_DATA_DIR || path.join(home, '.cortex-ai-sessions'), 'skill-bundles');
  const executor = options.run || run;
  const environment = { ...process.env, ...(options.env || {}) };
  const checked = async (argv, cwd) => { if (!(await executor(argv, cwd, environment)).ok) throw new Error('Command failed; inspect the dependency/provider locally, then retry'); };
  fs.mkdirSync(root, { recursive: true });
  const lock = path.join(root, `${recipe.name}.lock`);
  const releaseLock = acquireBundleLock(lock);
  const receipt = path.join(root, `${recipe.name}.receipt.json`);
  let previous = {}; try { previous = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch { /* first installation */ }
  const report = { version: 2, name: recipe.name, source: recipe.source, dependencies: {}, providers: {}, status: 'running' };
  const save = () => { fs.writeFileSync(receipt + '.tmp', JSON.stringify(report, null, 2), { mode: 0o600 }); fs.renameSync(receipt + '.tmp', receipt); };
  try {
    const fingerprint = treeHash(recipe.source);
    const release = path.join(root, recipe.name, fingerprint);
    report.fingerprint = fingerprint;
    report.release = release;
    if (!fs.existsSync(release)) { const stage = release + '.stage-' + randomUUID(); copyPayload(recipe.source, stage); fs.renameSync(stage, release); }
    const expand = argv => argv.map(value => value.replaceAll('${ROOT}', release));
    for (const dep of recipe.dependencies) {
      const probe = async () => (await executor(expand(dep.probe), release, environment)).ok;
      let present = false; try { present = await probe(); } catch { /* missing executable */ }
      if (!present) {
        const steps = dep.install?.[process.platform];
        if (!steps?.length) throw new Error(`No ${process.platform} installation recipe for missing dependency ${dep.name}`);
        if (!managedDependency(dep) && !dep.uninstall?.[process.platform]?.length) throw new Error(`External dependency ${dep.name} needs uninstall steps to track full removal`);
        for (const step of steps) await checked(expand(step), release);
        if (!await probe()) throw new Error(`Dependency ${dep.name} still fails its probe`);
      }
      report.dependencies[dep.name] = present ? 'already_available' : 'installed'; save();
      report.resources ??= {};
      report.resources[dep.name] = { installedByBundle: !present || previous.resources?.[dep.name]?.installedByBundle === true,
        managed: managedDependency(dep),
        probe: expand(dep.probe), uninstall: (dep.uninstall?.[process.platform] || []).map(expand),
        resourceId: dep.resourceId || dep.name };
    }
    for (const step of recipe.setup) await checked(expand(step), release);
    for (const step of recipe.verify) await checked(expand(step), release);
    const argv = recipe.mcp ? expand(recipe.mcp.argv) : null;
    if (argv) report.mcp = await (options.smoke || mcpSmoke)(argv, release, environment, recipe.mcp.smoke);
    const roots = { claude: path.join(home, '.claude', 'skills'), codex: path.join(home, '.agents', 'skills'), antigravity: path.join(home, '.gemini', 'config', 'skills'), muse: path.join(environment.XDG_CONFIG_HOME || path.join(home, '.config'), 'muse', 'skills') };
    for (const provider of PROVIDERS) {
      try {
        const target = path.join(roots[provider], recipe.name), payload = inside(release, recipe.skillPath);
        const marker = path.join(target, '.cortex-bundle.json');
        let ownedSkill = false;
        if (fs.existsSync(target)) {
          if (fs.lstatSync(target).isSymbolicLink()) throw new Error('Existing skill is a symlink; preserved');
          let owned; try { owned = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch { /* user-owned */ }
          ownedSkill = owned?.release === release && owned?.fingerprint === fingerprint;
          if (owned?.fingerprint !== fingerprint && treeHash(target) !== treeHash(payload)) throw new Error('Existing skill differs; choose another bundle name or review an explicit migration');
        } else {
          ownedSkill = true;
          fs.mkdirSync(path.dirname(target), { recursive: true });
          const stagedTarget = target + '.stage-' + randomUUID(); copyPayload(payload, stagedTarget); fs.renameSync(stagedTarget, target);
        }
        // Full payload is copied, not only SKILL.md. Content readback precedes registration.
        if (treeHash(target) !== treeHash(payload)) throw new Error('Installed skill payload readback mismatch');
        if (ownedSkill) fs.writeFileSync(marker, JSON.stringify({ fingerprint, release, payloadHash: treeHash(target) }), { mode: 0o600 });
        report.providers[provider] = { status: 'installing', skillPath: target, ownedSkill,
          ownedMcp: previous.providers?.[provider]?.ownedMcp === true,
          ...(argv ? { mcp: recipe.mcp.name || recipe.name, argv } : {}) };
        const createdMcp = argv ? await register(provider, recipe.mcp.name || recipe.name, argv, home, environment, executor) : false;
        report.providers[provider] = { status: 'installed', skillPath: target, ownedSkill,
          ownedMcp: createdMcp || previous.providers?.[provider]?.ownedMcp === true,
          ...(argv ? { mcp: recipe.mcp.name || recipe.name, argv } : {}) };
      } catch (error) { report.providers[provider] = { ...(report.providers[provider] || previous.providers?.[provider] || {}), status: 'failed', error: error.message }; }
      save();
    }
    report.status = Object.values(report.providers).every(p => p.status === 'installed') ? 'complete' : 'partial';
    report.release = release; save(); return report;
  } catch (error) { report.status = 'failed'; report.error = error.message; save(); throw error; }
  finally { releaseLock(); }
}
export async function register(provider, name, argv, home, env, executor, remove = false) {
  const bins = { claude: env.CLAUDE_BIN || 'claude', codex: env.CODEX_BIN || 'codex', antigravity: env.AGY_BIN || 'agy', muse: env.MUSE_BIN || 'muse' };
  const json = { command: argv[0], args: argv.slice(1) };
  const read = async () => {
    if (provider === 'codex') {
      const result = await executor([bins.codex, 'mcp', 'list', '--json'], home, { ...env, CODEX_HOME: path.join(home, '.codex') });
      if (!result.ok) throw new Error('Codex readback failed');
      const entry = JSON.parse(result.output).find(e => e.name === name);
      return entry ? { ...entry.transport, disabled: entry.enabled === false } : undefined;
    }
    const file = provider === 'claude' ? path.join(home, '.claude.json') : provider === 'antigravity' ? path.join(home, '.gemini/config/mcp_config.json') : path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'muse/settings.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers?.[name]; } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
  };
  const matches = entry => entry?.command === json.command && JSON.stringify(entry.args || []) === JSON.stringify(json.args);
  const previous = await read();
  if (remove) {
    if (!previous) return false;
    if (!matches(previous)) throw new Error('MCP changed since install; preserved');
    const flags = provider === 'claude' ? ['-s', 'user'] : provider === 'muse' ? ['--user'] : [];
    const result = await executor([bins[provider], 'mcp', 'remove', name, ...flags], home, provider === 'codex' ? { ...env, CODEX_HOME: path.join(home, '.codex') } : env);
    if (!result.ok || await read()) throw new Error('Provider removal readback failed');
    return true;
  }
  if (previous) { if (matches(previous) && previous.disabled !== true && previous.enabled !== false) return false; throw new Error('Existing MCP differs or is disabled; registration was preserved'); }
  const args = provider === 'claude' ? ['mcp', 'add-json', name, JSON.stringify({ type: 'stdio', ...json }), '-s', 'user']
    : provider === 'codex' ? ['mcp', 'add', name, '--', ...argv]
      : provider === 'antigravity' ? ['mcp', 'add', '--type', 'stdio', name, '--', ...argv]
        : ['mcp', 'add', name, '--user', '--', ...argv];
  const result = await executor([bins[provider], ...args], home, provider === 'codex' ? { ...env, CODEX_HOME: path.join(home, '.codex') } : env);
  if (!result.ok || !matches(await read())) throw new Error('Provider did not save the requested MCP command/args');
  return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [file, apply] = process.argv.slice(2);
    const recipe = validateRecipe(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (apply !== '--apply') console.log(JSON.stringify({ recipe, providers: PROVIDERS, action: 'Review recipe, then run with --apply' }, null, 2));
    else { const report = await installBundle(recipe); console.log(JSON.stringify(report, null, 2)); if (report.status !== 'complete') process.exitCode = 1; }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

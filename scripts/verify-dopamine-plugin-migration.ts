import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dopamine-migration-'));
const { mock } = require('bun:test') as { mock: { module(id: string, factory: () => unknown): void } };
const isolatedOs = { ...os, homedir: () => root };
mock.module('os', () => ({ ...isolatedOs, default: isolatedOs }));
mock.module('node:os', () => ({ ...isolatedOs, default: isolatedOs }));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = root;
process.env.CORTEX_DOPAMINE_ADDON_ROOT = path.join(root, 'addons/dopamine-hyperliquid');
process.env.CODEX_HOME = path.join(root, '.codex');

const { ensureDopaminePluginSafety } = await import('../lib/dopamine/plugin-safety');
const { replacePluginFile } = await import('../lib/dopamine/plugin-safety-files');
const { claudeTradingSkillSettings, codexTradingSkillConfig } = await import('../lib/trading-skill-activation');
const oldLauncher = 'import { spawn } from "child_process";\nconst recovery = spawn(process.execPath, ["scripts/tradingview-ensure.js"], { detached: true });\nrecovery.unref();\n';
// Stand-ins for the installed release templates: the verifier covers host
// repair behavior, while the real templates ship in the app-owned package.
const newLauncher = '// CORTEX_DOPAMINE_PASSIVE_LAUNCHER_V1 fixture: passive, never spawns recovery.\n';
const newSkill = 'Fixture trading skill with narrow activation.';
const newMcp = '{"tradingview":{"command":"node","args":["fixture-launcher"]}}';
const pluginId = 'dopamine-hyperliquid@dopamine-trading';
const digest = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function plugin(directory: string, provider: 'codex' | 'claude', fresh = false): string {
  write(path.join(directory, provider === 'codex' ? '.codex-plugin/plugin.json' : '.claude-plugin/plugin.json'), JSON.stringify({ name: 'dopamine-hyperliquid', version: '0.1.0' }));
  write(path.join(directory, 'mcp/launcher.mjs'), fresh ? newLauncher : oldLauncher);
  write(path.join(directory, 'skills/dopamine-trading/SKILL.md'), fresh ? newSkill : 'Old broadly activated trading skill');
  write(path.join(directory, '.mcp.json'), fresh ? newMcp : '{"tradingview":{"command":"node","args":["old-launcher"]}}');
  return directory;
}
const sourceRoot = path.join(root, 'template-source');
for (const provider of ['plugins', 'plugins-claude'] as const) {
  const base = path.join(sourceRoot, provider, 'dopamine-hyperliquid');
  write(path.join(base, 'mcp/launcher.mjs'), newLauncher);
  write(path.join(base, 'skills/dopamine-trading/SKILL.md'), newSkill);
  write(path.join(base, '.mcp.json'), newMcp);
}
function fixture(name: string) {
  const directory = path.join(root, name);
  const addonRoot = path.join(directory, 'addons/dopamine-hyperliquid');
  const codexCache = path.join(directory, 'codex/plugins/cache');
  const claudeCacheRoot = path.join(directory, 'claude/plugins/cache');
  const claudeRegistry = path.join(directory, 'claude/plugins/installed_plugins.json');
  const managed = [plugin(path.join(addonRoot, 'current/plugins/dopamine-hyperliquid'), 'codex'), plugin(path.join(addonRoot, 'current/plugins-claude/dopamine-hyperliquid'), 'claude')];
  const cached = [plugin(path.join(codexCache, 'dopamine-trading/dopamine-hyperliquid/0.1.0'), 'codex'), plugin(path.join(claudeCacheRoot, 'dopamine-trading/dopamine-hyperliquid/0.1.0'), 'claude')];
  write(claudeRegistry, JSON.stringify({ plugins: { [pluginId]: [{ scope: 'user', installPath: cached[1] }] } }));
  const preserved = ['data/execution.env', 'data/service.json', 'data/rules.json', 'data/positions-state.json', 'current/package.json', 'install-state.json'];
  for (const relative of preserved) write(path.join(addonRoot, relative), `fixture-secret: keep ${relative}`);
  const before = new Map(preserved.map((relative) => [relative, digest(path.join(addonRoot, relative))]));
  return { addonRoot, managed, cached, before, codexCache, options: { sourceRoot, addonRoot, codexCacheRoots: [codexCache], claudeCacheRoot, claudeRegistry } };
}
let cases = 0;
try {
  const absent = path.join(root, 'absent');
  assert.equal(ensureDopaminePluginSafety({ sourceRoot, addonRoot: absent, codexCacheRoots: [], claudeCacheRoot: path.join(root, 'no-cache'), claudeRegistry: path.join(root, 'no-registry') }).state, 'absent');
  assert(!fs.existsSync(absent), 'An uninstalled add-on must stay absent'); cases++;

  const upgraded = fixture('upgrade');
  const first = ensureDopaminePluginSafety(upgraded.options);
  assert.equal(first.state, 'ready'); assert.equal(first.checkedPlugins, 4); assert.equal(first.repairedFiles, 12);
  assert(first.codexSafe && first.claudeSafe);
  for (const directory of [...upgraded.managed, ...upgraded.cached]) assert(!fs.readFileSync(path.join(directory, 'mcp/launcher.mjs'), 'utf8').includes('tradingview-ensure'));
  for (const [relative, hash] of upgraded.before) assert.equal(digest(path.join(upgraded.addonRoot, relative)), hash, relative);
  assert.equal(fs.readFileSync(upgraded.options.claudeRegistry, 'utf8').includes('0.1.0'), true, 'Provider version registry stays authoritative');
  assert(!fs.readFileSync(path.join(upgraded.addonRoot, 'plugin-safety-migration.json'), 'utf8').includes('fixture-secret'));
  assert.equal(ensureDopaminePluginSafety(upgraded.options).repairedFiles, 0); cases++;

  // The completion marker never replaces proof. A reinstall or a newly added
  // older cached version is inspected and healed before the next activation.
  write(path.join(upgraded.cached[0], 'mcp/launcher.mjs'), oldLauncher);
  plugin(path.join(upgraded.codexCache, 'dopamine-trading/dopamine-hyperliquid/0.1.1'), 'codex');
  const drift = ensureDopaminePluginSafety(upgraded.options);
  assert.equal(drift.state, 'ready'); assert.equal(drift.checkedPlugins, 5); assert.equal(drift.repairedFiles, 4); cases++;

  const interrupted = fixture('interrupted');
  let writes = 0;
  const partial = ensureDopaminePluginSafety({ ...interrupted.options, replaceFile(anchor, file, bytes) {
    if (++writes === 2) throw new Error('simulated write failure');
    return replacePluginFile(anchor, file, bytes);
  } });
  assert.equal(partial.state, 'pending'); assert.equal(partial.codexSafe, false);
  assert(!fs.readFileSync(path.join(interrupted.managed[0], 'mcp/launcher.mjs'), 'utf8').includes('tradingview-ensure'));
  assert.equal(ensureDopaminePluginSafety(interrupted.options).state, 'ready'); cases++;

  const unsafe = fixture('symlink');
  const outside = path.join(root, 'outside-launcher'); write(outside, oldLauncher);
  const linked = path.join(unsafe.cached[1], 'mcp/launcher.mjs'); fs.unlinkSync(linked); fs.symlinkSync(outside, linked);
  assert.equal(ensureDopaminePluginSafety(unsafe.options).claudeSafe, false);
  assert.equal(fs.readFileSync(outside, 'utf8'), oldLauncher);
  fs.unlinkSync(linked); write(linked, oldLauncher);
  assert.equal(ensureDopaminePluginSafety(unsafe.options).state, 'ready'); cases++;

  const hardlink = fixture('hardlink');
  const linkedFile = path.join(hardlink.cached[0], 'mcp/launcher.mjs'); fs.unlinkSync(linkedFile); fs.linkSync(outside, linkedFile);
  assert.equal(ensureDopaminePluginSafety(hardlink.options).codexSafe, false);
  assert.equal(fs.readFileSync(outside, 'utf8'), oldLauncher); cases++;

  const broken = fixture('broken-cache');
  fs.rmSync(broken.codexCache, { recursive: true });
  fs.symlinkSync(path.join(root, 'missing-target'), broken.codexCache, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(ensureDopaminePluginSafety(broken.options).codexSafe, false); cases++;

  if (process.platform !== 'win32') {
    const special = fixture('special-file');
    const fifo = path.join(special.cached[0], 'mcp/launcher.mjs'); fs.unlinkSync(fifo);
    execFileSync('mkfifo', [fifo]);
    assert.equal(ensureDopaminePluginSafety(special.options).codexSafe, false, 'A FIFO must fail before a blocking open'); cases++;
  }

  const unknown = fixture('unknown-registry');
  write(unknown.options.claudeRegistry, JSON.stringify({ plugins: { [pluginId]: [{ installPath: path.join(root, 'unmanaged') }] } }));
  assert.equal(ensureDopaminePluginSafety(unknown.options).claudeSafe, false); cases++;

  const badSource = fixture('bad-source');
  const fakeBundle = path.join(root, 'bad-bundle');
  fs.cpSync(path.join(sourceRoot, 'plugins'), path.join(fakeBundle, 'plugins'), { recursive: true });
  fs.cpSync(path.join(sourceRoot, 'plugins-claude'), path.join(fakeBundle, 'plugins-claude'), { recursive: true });
  write(path.join(fakeBundle, 'plugins/dopamine-hyperliquid/mcp/launcher.mjs'), oldLauncher);
  const failedSource = ensureDopaminePluginSafety({ ...badSource.options, sourceRoot: fakeBundle });
  assert.equal(failedSource.state, 'pending'); assert(failedSource.errorCodes.includes('unsafe_bundled_launcher'));
  assert.equal(failedSource.repairedFiles, 0); cases++;

  // The real startup route heals stale caches from the installed release
  // without a named prompt or a Repair action. Keep every default path inside
  // the disposable HOME.
  const defaultAddon = process.env.CORTEX_DOPAMINE_ADDON_ROOT!;
  plugin(path.join(defaultAddon, 'current/plugins/dopamine-hyperliquid'), 'codex', true);
  plugin(path.join(defaultAddon, 'current/plugins-claude/dopamine-hyperliquid'), 'claude', true);
  const startupCache = plugin(path.join(root, '.codex/plugins/cache/dopamine-trading/dopamine-hyperliquid/0.1.0'), 'codex');
  const unrelated = plugin(path.join(root, '.codex/plugins/cache/another-marketplace/dopamine-hyperliquid/0.1.0'), 'codex');
  const { GET } = await import('../app/api/settings/route');
  assert.equal((await GET()).status, 200);
  assert(!fs.readFileSync(path.join(startupCache, 'mcp/launcher.mjs'), 'utf8').includes('tradingview-ensure'));
  assert.equal(fs.readFileSync(path.join(unrelated, 'mcp/launcher.mjs'), 'utf8'), oldLauncher, 'Unrelated marketplaces retain ownership');
  assert.equal(JSON.parse(fs.readFileSync(path.join(defaultAddon, 'plugin-safety-migration.json'), 'utf8')).state, 'ready'); cases++;

  // A pre-separation install whose release predates the passive launcher
  // cannot self-heal: its own templates fail the check, so it stays pending
  // until Repair replaces the release. Nothing is repaired from itself.
  const legacyAddon = path.join(root, 'legacy-addon');
  const legacyManaged = plugin(path.join(legacyAddon, 'current/plugins/dopamine-hyperliquid'), 'codex');
  const legacy = ensureDopaminePluginSafety({
    addonRoot: legacyAddon,
    codexCacheRoots: [], claudeCacheRoot: path.join(root, 'no-cache'), claudeRegistry: path.join(root, 'no-registry'),
  });
  assert.equal(legacy.state, 'pending');
  assert(legacy.errorCodes.includes('unsafe_bundled_launcher'));
  assert.equal(legacy.repairedFiles, 0);
  assert(fs.readFileSync(path.join(legacyManaged, 'mcp/launcher.mjs'), 'utf8').includes('tradingview-ensure')); cases++;

  // A real per-turn gate with a cached launcher it cannot repair. Named status
  // requests must disable it as well; this covers migration failure without
  // relying on the app startup having run or a success marker being present.
  const defaultClaudeCache = path.join(root, '.claude/plugins/cache/dopamine-trading/dopamine-hyperliquid/0.1.0');
  plugin(defaultClaudeCache, 'claude');
  const unsafeDefault = path.join(defaultClaudeCache, 'mcp/launcher.mjs'); fs.unlinkSync(unsafeDefault); fs.symlinkSync(outside, unsafeDefault);
  assert.equal(JSON.parse(claudeTradingSkillSettings('/dopamine-trading status')).enabledPlugins[pluginId], false);
  const defaultCodexCache = path.join(root, '.codex/plugins/cache/dopamine-trading/dopamine-hyperliquid/0.1.0');
  write(path.join(defaultCodexCache, 'mcp/launcher.mjs'), oldLauncher);
  const unsafeCodex = path.join(defaultCodexCache, 'mcp/launcher.mjs'); fs.unlinkSync(unsafeCodex); fs.symlinkSync(outside, unsafeCodex);
  assert(codexTradingSkillConfig('/dopamine-trading status').includes(`plugins.${pluginId}.enabled=false`));
  assert.equal(fs.readFileSync(outside, 'utf8'), oldLauncher); cases++;

  console.log(`Dopamine plugin migration passed: ${cases} upgrade, retry, drift, absence, invalid-bundle and fail-closed cases; no account, network or Desktop launch.`);
} finally { fs.rmSync(root, { recursive: true, force: true }); }

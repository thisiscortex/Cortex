import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { atomicWriteJson } from '../appstore/fs';
import type { DopamineInstallRecord } from '../dopamine-installer';
import {
  dopamineTemplateDigest, DOPAMINE_PLUGIN_TEMPLATE_FILES as CODE_FILES,
  DOPAMINE_PROVIDER_FOLDERS as PROVIDER_FOLDERS,
} from './plugin-templates';
import {
  DOPAMINE_ADDON_ROOT, CODEX_PLUGINS_CACHE_DIR, LOCAL_CODEX_HOME,
  META_CODEX_PLUGINS_CACHE_DIR, CLAUDE_PLUGINS_DIR, CLAUDE_INSTALLED_PLUGINS_FILE,
} from '../paths';
import {
  assertPluginPath, cachedTradingPlugins, DopaminePluginSafetyError,
  readPluginFile, replacePluginFile, type TradingPluginRoot, type TradingPluginProvider,
} from './plugin-safety-files';

const PLUGIN_ID = 'dopamine-hyperliquid@dopamine-trading';

export interface DopaminePluginSafetyOptions {
  sourceRoot?: string;
  addonRoot?: string;
  codexCacheRoots?: string[];
  claudeCacheRoot?: string;
  claudeRegistry?: string;
  replaceFile?: typeof replacePluginFile;
}

export interface DopaminePluginSafetyResult {
  state: 'absent' | 'ready' | 'pending';
  codexSafe: boolean;
  claudeSafe: boolean;
  checkedPlugins: number;
  repairedFiles: number;
  sourceRevision: string | null;
  errorCodes: string[];
}

/** Offline, synchronous code-only upgrade. Run at app startup and immediately
 * before activating a trading plugin, including cached old provider installs.
 * Receipts describe the last result; every activation still rereads the files. */
export function ensureDopaminePluginSafety(options: DopaminePluginSafetyOptions = {}): DopaminePluginSafetyResult {
  const result: DopaminePluginSafetyResult = {
    state: 'absent', codexSafe: true, claudeSafe: true, checkedPlugins: 0,
    repairedFiles: 0, sourceRevision: null, errorCodes: [],
  };
  const addonRoot = options.addonRoot ?? DOPAMINE_ADDON_ROOT;
  const claudeCache = options.claudeCacheRoot ?? path.join(CLAUDE_PLUGINS_DIR, 'cache');
  const registry = options.claudeRegistry ?? CLAUDE_INSTALLED_PLUGINS_FILE;
  const codexCaches = options.codexCacheRoots ?? [
    CODEX_PLUGINS_CACHE_DIR, META_CODEX_PLUGINS_CACHE_DIR, path.join(LOCAL_CODEX_HOME, 'plugins', 'cache'),
    ...(process.env.CODEX_HOME && path.isAbsolute(process.env.CODEX_HOME)
      ? [path.join(process.env.CODEX_HOME, 'plugins', 'cache')] : []),
  ];
  const fail = (error: unknown, provider?: TradingPluginProvider) => {
    if (!provider || provider === 'codex') result.codexSafe = false;
    if (!provider || provider === 'claude') result.claudeSafe = false;
    const code = error instanceof DopaminePluginSafetyError ? error.code : 'plugin_migration_failed';
    if (!result.errorCodes.includes(code)) result.errorCodes.push(code);
  };
  const candidates: TradingPluginRoot[] = [];
  for (const provider of ['codex', 'claude'] as const) {
    const root = path.join(addonRoot, 'current', PROVIDER_FOLDERS[provider], 'dopamine-hyperliquid');
    try {
      if (fs.existsSync(root)) {
        assertPluginPath(addonRoot, root);
        candidates.push({ root, anchor: addonRoot, provider });
      } else if (fs.existsSync(addonRoot)) {
        try { assertPluginPath(addonRoot, root); } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
    } catch (error) { fail(error, provider); }
  }
  for (const cache of new Set(codexCaches)) {
    try { candidates.push(...cachedTradingPlugins(cache, 'codex')); } catch (error) { fail(error, 'codex'); }
  }
  try { candidates.push(...cachedTradingPlugins(claudeCache, 'claude')); } catch (error) { fail(error, 'claude'); }
  // Claude's authoritative registry may reference a removed/partial cache or
  // a project install. Never guess that an unexamined installed path is safe.
  try {
    if (fs.existsSync(registry)) {
      const value = JSON.parse(readPluginFile(path.dirname(registry), registry, 1024 * 1024).toString('utf8'));
      const entries = value.plugins?.[PLUGIN_ID];
      if (entries !== undefined && !Array.isArray(entries)) throw new DopaminePluginSafetyError('invalid_plugin_registry');
      for (const entry of entries ?? []) {
        if (typeof entry?.installPath !== 'string' || !path.isAbsolute(entry.installPath)) {
          throw new DopaminePluginSafetyError('invalid_plugin_registry');
        }
        const root = path.resolve(entry.installPath);
        const known = candidates.some((candidate) => candidate.provider === 'claude' && path.resolve(candidate.root) === root);
        if (!known) throw new DopaminePluginSafetyError('unverified_installed_plugin');
      }
    }
  } catch (error) { fail(error, 'claude'); }

  const receiptPath = path.join(addonRoot, 'install-state.json');
  let receipt: Partial<DopamineInstallRecord> = {};
  if (!options.sourceRoot && fs.existsSync(receiptPath)) {
    try {
      receipt = JSON.parse(readPluginFile(addonRoot, receiptPath, 64 * 1024).toString('utf8'));
    } catch (error) { fail(error); }
  }
  // No install, no candidates, no errors: nothing to verify. An unreadable
  // receipt or any candidate keeps the fail-closed path below.
  if (!options.sourceRoot && receipt.installed !== true && candidates.length === 0 && result.errorCodes.length === 0) {
    result.state = 'absent';
    return result;
  }

  const templates = new Map<string, Buffer>();
  try {
    const registryInstalled = receipt.installed === true && receipt.source?.startsWith('registry:') === true;
    // Templates always come from the installed release. A pre-separation
    // install whose release predates the passive launcher fails the launcher
    // check below and stays pending until Repair replaces it.
    const sourceRoot = options.sourceRoot ?? path.join(addonRoot, 'current');
    for (const provider of ['codex', 'claude'] as const) {
      for (const relative of CODE_FILES) {
        const bytes = readPluginFile(sourceRoot, path.join(sourceRoot, PROVIDER_FOLDERS[provider], 'dopamine-hyperliquid', relative));
        const expected = receipt.pluginTemplateDigests?.[`${provider}/${relative}`];
        if (registryInstalled && dopamineTemplateDigest(bytes) !== expected) {
          throw new DopaminePluginSafetyError('installed_plugin_template_mismatch');
        }
        const text = bytes.toString('utf8');
        if (relative === 'mcp/launcher.mjs' && (!text.includes('CORTEX_DOPAMINE_PASSIVE_LAUNCHER_V1') || text.includes('tradingview-ensure'))) {
          throw new DopaminePluginSafetyError('unsafe_bundled_launcher');
        }
        templates.set(`${provider}/${relative}`, bytes);
      }
    }
    const hash = createHash('sha256');
    for (const [name, bytes] of templates) hash.update(name).update(bytes);
    result.sourceRevision = hash.digest('hex');
    const seen = new Set<string>();
    for (const candidate of candidates) {
      if (seen.has(candidate.root)) continue;
      seen.add(candidate.root);
      result.checkedPlugins += 1;
      try {
        const manifest = path.join(candidate.root, candidate.provider === 'codex' ? '.codex-plugin' : '.claude-plugin', 'plugin.json');
        if (JSON.parse(readPluginFile(candidate.anchor, manifest, 64 * 1024).toString('utf8')).name !== 'dopamine-hyperliquid') {
          throw new DopaminePluginSafetyError('plugin_identity_mismatch');
        }
        for (const relative of CODE_FILES) {
          const file = path.join(candidate.root, relative);
          const bytes = templates.get(`${candidate.provider}/${relative}`)!;
          if ((options.replaceFile ?? replacePluginFile)(candidate.anchor, file, bytes)) result.repairedFiles += 1;
          if (!readPluginFile(candidate.anchor, file).equals(bytes)) throw new DopaminePluginSafetyError('plugin_readback_failed');
        }
      } catch (error) { fail(error, candidate.provider); }
    }
  } catch (error) { fail(error); }

  result.state = !result.codexSafe || !result.claudeSafe ? 'pending' : candidates.length ? 'ready' : 'absent';
  if (candidates.length || result.state === 'pending' && fs.existsSync(addonRoot)) {
    try {
      // Validate the marker parent too. It contains only bounded counts/hashes,
      // never a provider path, credential, trading config, or command output.
      if (fs.existsSync(addonRoot)) assertPluginPath(addonRoot, addonRoot);
      const marker = path.join(addonRoot, 'plugin-safety-migration.json');
      if (fs.existsSync(marker)) assertPluginPath(addonRoot, marker);
      const payload = { schemaVersion: 1, ...result };
      if (!fs.existsSync(marker) || !readPluginFile(addonRoot, marker).equals(Buffer.from(`${JSON.stringify(payload, null, 2)}\n`))) {
        atomicWriteJson(marker, payload);
      }
    } catch (error) { fail(error); result.state = 'pending'; }
  }
  return result;
}

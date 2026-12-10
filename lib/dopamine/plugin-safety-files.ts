import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

export class DopaminePluginSafetyError extends Error {
  constructor(readonly code: string) { super(code); }
}

/** The trusted root may have a system symlink above it (macOS /var), but no
 * component inside a managed runtime/cache may redirect a migration write. */
export function assertPluginPath(root: string, target: string): void {
  const relative = path.relative(root, target);
  if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new DopaminePluginSafetyError('path_outside_managed_root');
  }
  let current = root;
  for (const part of ['', ...relative.split(path.sep).filter(Boolean)]) {
    if (part) current = path.join(current, part);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new DopaminePluginSafetyError('unsafe_plugin_path');
  }
}

export function readPluginFile(root: string, file: string, maxBytes = 256 * 1024): Buffer {
  assertPluginPath(root, file);
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.nlink !== 1 || before.size > maxBytes) {
    throw new DopaminePluginSafetyError('unsafe_plugin_file');
  }
  const noFollow = fs.constants.O_NOFOLLOW || 0;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) {
      throw new DopaminePluginSafetyError('unsafe_plugin_file');
    }
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

/** Replace one code file atomically. A failed or interrupted migration never
 * truncates an existing launcher, and a concurrent repair cannot be overwritten. */
export function replacePluginFile(root: string, file: string, bytes: Buffer): boolean {
  const previous = readPluginFile(root, file);
  if (previous.equals(bytes)) return false;
  const stat = fs.lstatSync(file);
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new DopaminePluginSafetyError('plugin_not_owned');
  }
  const temporary = path.join(path.dirname(file), `.cortex-plugin-safety-${randomUUID()}.tmp`);
  try {
    const fd = fs.openSync(temporary, 'wx', stat.mode & 0o777);
    try {
      fs.writeFileSync(fd, bytes);
      fs.fchmodSync(fd, stat.mode & 0o777);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    assertPluginPath(root, file);
    if (!readPluginFile(root, file).equals(previous)) {
      throw new DopaminePluginSafetyError('plugin_changed_during_migration');
    }
    fs.renameSync(temporary, file);
    if (!readPluginFile(root, file).equals(bytes)) throw new DopaminePluginSafetyError('plugin_readback_failed');
    return true;
  } finally { fs.rmSync(temporary, { force: true }); }
}

export type TradingPluginProvider = 'codex' | 'claude';
export interface TradingPluginRoot { root: string; anchor: string; provider: TradingPluginProvider }

/** Cache layout is cache/<marketplace>/<plugin>/<version>. Limit traversal to
 * this exact app-owned id; never walk or mutate an unrelated plugin. */
export function cachedTradingPlugins(cache: string, provider: TradingPluginProvider): TradingPluginRoot[] {
  try { assertPluginPath(cache, cache); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const plugin = path.join(cache, 'dopamine-trading', 'dopamine-hyperliquid');
  if (!fs.existsSync(plugin)) {
    // existsSync follows symlinks and misses broken ones. Check the known path.
    for (const file of [cache, path.join(cache, 'dopamine-trading'), plugin]) {
      try { assertPluginPath(cache, file); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return [];
  }
  const found: TradingPluginRoot[] = [];
  let visited = 0;
  function visit(directory: string, depth: number): void {
    assertPluginPath(cache, directory);
    if (++visited > 128 || depth > 3) throw new DopaminePluginSafetyError('plugin_cache_limit');
    const manifest = path.join(directory, provider === 'codex' ? '.codex-plugin' : '.claude-plugin', 'plugin.json');
    if (fs.existsSync(manifest)) {
      const value = JSON.parse(readPluginFile(cache, manifest, 64 * 1024).toString('utf8'));
      if (value.name !== 'dopamine-hyperliquid') throw new DopaminePluginSafetyError('plugin_identity_mismatch');
      found.push({ root: directory, anchor: cache, provider });
      return;
    }
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new DopaminePluginSafetyError('unsafe_plugin_path');
      if (entry.isDirectory() && !['mcp', 'skills', 'node_modules', '.git'].includes(entry.name)) {
        visit(path.join(directory, entry.name), depth + 1);
      }
    }
  }
  visit(plugin, 0);
  return found;
}

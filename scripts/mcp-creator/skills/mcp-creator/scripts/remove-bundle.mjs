import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROVIDERS, register, run, treeHash, acquireBundleLock } from './install-bundle.mjs';

export async function removeBundle(name, options = {}) {
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(name || '')) throw new Error('Invalid bundle name');
  const home = options.home || os.homedir();
  const root = options.root || path.join(process.env.CORTEX_DATA_DIR || path.join(home, '.cortex-ai-sessions'), 'skill-bundles');
  const env = { ...process.env, ...(options.env || {}) }, executor = options.run || run;
  const file = path.join(root, name + '.receipt.json');
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (receipt.name !== name || !/^[a-f0-9]{64}$/.test(receipt.fingerprint || '')) throw new Error('Receipt lacks verifiable ownership; reinstall/reconcile it before removal');
  const release = path.join(root, name, receipt.fingerprint);
  if (receipt.release !== release) throw new Error('Receipt release path mismatch');
  const lock = path.join(root, name + '.lock');
  const releaseLock = acquireBundleLock(lock);
  const report = { name, status: 'removing', providers: {}, resources: {}, retained: [] };
  const roots = { claude: path.join(home, '.claude/skills'), codex: path.join(home, '.agents/skills'), antigravity: path.join(home, '.gemini/config/skills'), muse: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'muse/skills') };
  const otherReceipts = fs.readdirSync(root).filter(f => f.endsWith('.receipt.json') && f !== name + '.receipt.json').flatMap(f => {
    try { const r = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')); return r.status === 'removed' ? [] : [{ file: path.join(root, f), value: r }]; } catch { return []; }
  });
  let keepRelease = false;
  try {
    for (const provider of PROVIDERS) {
      const state = receipt.providers?.[provider];
      if (!state) continue;
      try {
        const target = path.join(roots[provider], name);
        if (state.skillPath !== target) throw new Error('Native skill path mismatch');
        if (state.mcp) {
          if (!Array.isArray(state.argv)) throw new Error('Missing MCP ownership argv');
          if (state.ownedMcp) await register(provider, state.mcp, state.argv, home, env, executor, true);
          else { keepRelease = true; report.retained.push(`${provider}: pre-existing MCP`); }
        }
        if (fs.existsSync(target)) {
          if (!state.ownedSkill) report.retained.push(`${provider}: pre-existing skill`);
          else {
            if (fs.lstatSync(target).isSymbolicLink()) throw new Error('Changed skill symlink preserved');
            const marker = JSON.parse(fs.readFileSync(path.join(target, '.cortex-bundle.json'), 'utf8'));
            if (marker.release !== release || marker.fingerprint !== receipt.fingerprint
              || treeHash(target) !== marker.payloadHash) throw new Error('Skill changed since installation; preserved');
            fs.rmSync(target, { recursive: true });
          }
        }
        report.providers[provider] = { status: 'removed' };
      } catch (error) { keepRelease = true; report.providers[provider] = { status: 'failed', error: error.message }; }
    }
    if (!keepRelease) for (const [dep, resource] of Object.entries(receipt.resources || {})) {
      if (resource.managed) { report.resources[dep] = 'removed_with_runtime'; continue; }
      if (!resource.installedByBundle) { report.resources[dep] = 'retained_pre_existing'; continue; }
      const shared = otherReceipts.filter(r => Object.values(r.value.resources || {}).some(v => v.resourceId === resource.resourceId));
      if (shared.length) {
        // Transfer cleanup authority, so removing the last owning bundle can
        // reclaim a dependency originally installed for this bundle.
        for (const other of shared) {
          for (const value of Object.values(other.value.resources)) if (value.resourceId === resource.resourceId) Object.assign(value, { installedByBundle: true, uninstall: resource.uninstall });
          fs.writeFileSync(other.file, JSON.stringify(other.value, null, 2), { mode: 0o600 });
        }
        report.resources[dep] = 'retained_shared'; continue;
      }
      try {
        if (!resource.uninstall?.length) throw new Error('No recorded cleanup command');
        for (const argv of resource.uninstall) if (!(await executor(argv, home, env)).ok) throw new Error('Cleanup command failed');
        let stillPresent = false; try { stillPresent = (await executor(resource.probe, home, env)).ok; } catch { /* executable removed */ }
        if (stillPresent) throw new Error('Dependency remains after cleanup');
        report.resources[dep] = 'removed';
      } catch (error) { keepRelease = true; report.resources[dep] = { status: 'failed', error: error.message }; }
    }
    if (!keepRelease && fs.existsSync(release)) {
      if (fs.lstatSync(release).isSymbolicLink() || fs.lstatSync(path.dirname(release)).isSymbolicLink()
        || fs.realpathSync(release) !== path.join(fs.realpathSync(root), name, receipt.fingerprint)) throw new Error('Runtime path is not a regular owned directory');
      fs.rmSync(release, { recursive: true });
      try { fs.rmdirSync(path.dirname(release)); } catch { /* other retained revisions */ }
    }
    report.status = keepRelease ? 'partial' : 'removed';
    receipt.status = report.status; receipt.removal = report;
    fs.writeFileSync(file + '.tmp', JSON.stringify(receipt, null, 2), { mode: 0o600 }); fs.renameSync(file + '.tmp', file);
    return report;
  } finally { releaseLock(); }
}

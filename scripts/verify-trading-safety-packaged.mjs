import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Separation guard: Dopamine Trading ships only as a signed registry package
// from its app-owned repo. No vendored release, receipt, or plugin template
// may re-enter this repository or a packaged app. The release ladder itself
// (archive bytes, adapter provenance, launcher tests) lives in the app repo.
const app = process.argv[2];
const resources = app?.endsWith('.app') ? path.join(app, 'Contents', 'Resources') : app && path.join(app, 'resources');
const roots = [process.cwd(), ...(resources ? [path.join(resources, 'standalone')] : [])];
for (const root of roots) {
  for (const name of ['dopamine-trading', 'dopamine-hyperliquid']) {
    const addon = path.join(root, 'addons', name);
    assert(!fs.existsSync(addon), `Vendored Dopamine source must stay out of the tree: ${addon}`);
  }
}

// Host glue must resolve the registry release, never a vendored bundle.
const installer = fs.readFileSync(path.join('lib', 'dopamine-installer.ts'), 'utf8');
for (const forbidden of ['extractBundledDopamineRelease', 'addons/dopamine-trading', 'bundled:cortex']) {
  assert(!installer.includes(forbidden), `Dopamine installer still references a vendored bundle: ${forbidden}`);
}
const safety = fs.readFileSync(path.join('lib', 'dopamine', 'plugin-safety.ts'), 'utf8');
assert(!safety.includes('addons/dopamine-trading'), 'Plugin safety still reads templates from a vendored bundle.');
console.log(`Dopamine separation verified: no vendored release in source${app ? ' or packaged app' : ''}.`);

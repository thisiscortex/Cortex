import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { productExtensions } from '../lib/product/extensions';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entriesFor = (productId: 'cortex' | 'w3i') => productExtensions(productId)
  .flatMap((extension) => extension.renderer?.navigationEntries ?? []);
type FeatureCardEntry = { id: string; label: string; shortLabel?: string; shortDescription?: string; description?: string; accent?: string; icon?: string };

const cortex = entriesFor('cortex');
assert.deepEqual(cortex, [], 'Cortex must not inherit W3I sidebar launchers');

const w3i = entriesFor('w3i') as readonly FeatureCardEntry[];
if (w3i.length === 0) {
  console.log('product navigation verification passed: shared main has no W3I launchers; Cortex exclusion preserved');
} else {
  assert.deepEqual(w3i.map((entry) => entry.id), ['sweet-wallet-dashboard', 'dopamine-mobile-link']);
  for (const entry of w3i) {
    assert.match(entry.label, /\S/);
    // The tile shows only the short label; the description carries the rest in its tooltip.
    assert.match(entry.shortLabel ?? '', /^\S.{0,11}$/, `${entry.id} needs a short tile label (≤12 chars)`);
    assert.match(entry.description ?? '', /\S/, `${entry.id} lost its tooltip description`);
    assert.match(entry.shortDescription ?? '', /^\S.{0,13}$/, `${entry.id} needs a short tile subtitle (≤14 chars)`);
    assert.match(entry.accent ?? '', /^#[0-9A-F]{6}$/i, `${entry.id} lost its card accent`);
    assert.match(entry.icon ?? '', /^\/appstore-icons\/w3i-[a-z-]+\.png$/, `${entry.id} uses a non-W3I icon`);
    const icon = path.join(root, 'public', entry.icon!.slice(1));
    assert.ok(fs.statSync(icon).size > 10_000, `${entry.id} icon is missing or looks like a placeholder`);
  }

  const component = fs.readFileSync(path.join(root, 'components', 'product-nav', 'ProductNavigationEntries.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'components', 'product-nav', 'product-nav.module.css'), 'utf8');
  for (const token of ['styles.group', 'styles.grid', 'styles.entry', 'styles.icon', 'styles.label', 'styles.subtitle', 'styles.go']) {
    assert.ok(component.includes(token), `sidebar renderer lost ${token}`);
  }
  for (const selector of ['.group', '.grid', '.entry', '.icon', '.label', '.subtitle', '.go']) {
    assert.ok(css.includes(selector), `launcher tile stylesheet lost ${selector}`);
  }
  assert.match(component, /aria-label=\{fullName\}/, 'tiles must keep the full name as their accessible name');
  assert.match(component, /productExtensions\(\)/, 'sidebar must read only the active product extensions');

  console.log('product navigation verification passed: W3I launcher tiles/icons present; Cortex exclusion preserved');
}

const assert = require('node:assert/strict');
const test = require('node:test');
const { electronProductExtensions, preloadProductExtensions, validateExtensions } = require('./product-extensions');

test('main exposes only the Cortex analytics Electron and preload seams', () => {
  assert.deepEqual(electronProductExtensions('cortex').map((extension) => extension.id), ['cortex-analytics']);
  assert.deepEqual(electronProductExtensions('w3i'), []);
  assert.deepEqual(preloadProductExtensions('cortex').map((extension) => extension.id), ['cortex-analytics']);
  assert.deepEqual(preloadProductExtensions('w3i'), []);
});

test('extension registries reject cross-product and duplicate entries', () => {
  assert.throws(() => validateExtensions('w3i', [{ id: 'x', productId: 'cortex' }], 'Electron'), /does not belong/);
  assert.throws(() => validateExtensions('w3i', [
    { id: 'x', productId: 'w3i' },
    { id: 'x', productId: 'w3i' },
  ], 'Electron'), /Duplicate/);
});

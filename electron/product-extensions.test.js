const assert = require('node:assert/strict');
const test = require('node:test');
const { electronProductExtensions, preloadProductExtensions, validateExtensions } = require('./product-extensions');

test('Cortex registers only analytics and every W3I registration remains product-owned', () => {
  assert.deepEqual(electronProductExtensions('cortex').map((extension) => extension.id), ['cortex-analytics']);
  assert.deepEqual(preloadProductExtensions('cortex').map((extension) => extension.id), ['cortex-analytics']);
  for (const extension of electronProductExtensions('w3i')) assert.equal(extension.productId, 'w3i');
  for (const extension of preloadProductExtensions('w3i')) assert.equal(extension.productId, 'w3i');
});

test('extension registries reject cross-product and duplicate entries', () => {
  assert.throws(() => validateExtensions('w3i', [{ id: 'x', productId: 'cortex' }], 'Electron'), /does not belong/);
  assert.throws(() => validateExtensions('w3i', [
    { id: 'x', productId: 'w3i' },
    { id: 'x', productId: 'w3i' },
  ], 'Electron'), /Duplicate/);
});

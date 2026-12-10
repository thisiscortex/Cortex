'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PRODUCT_ARGUMENT_PREFIX,
  productIdFromArguments,
  resolvePreloadProductId,
} = require('./preload-product-id');

test('workspace preload uses the product id injected by Electron main over its environment', () => {
  assert.equal(
    resolvePreloadProductId({
      argv: ['electron', `${PRODUCT_ARGUMENT_PREFIX}w3i`],
      environment: { APP_PRODUCT_ID: 'cortex' },
    }),
    'w3i',
  );
  assert.equal(productIdFromArguments(['electron', '--irrelevant', `${PRODUCT_ARGUMENT_PREFIX}cortex`]), 'cortex');
});

test('workspace preload rejects a missing or invalid product id instead of falling back to Cortex', () => {
  assert.throws(() => resolvePreloadProductId({ argv: [], environment: {} }), /requires an explicit product id/);
  assert.throws(() => resolvePreloadProductId({ argv: [`${PRODUCT_ARGUMENT_PREFIX}other`], environment: {} }), /requires an explicit product id/);
});

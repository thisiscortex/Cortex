'use strict';

const { PRODUCT_IDS } = require('./product-profile');

const PRODUCT_ARGUMENT_PREFIX = '--app-product-id=';

function productIdFromArguments(argv = process.argv) {
  if (!Array.isArray(argv)) return null;
  const value = argv.find((argument) => typeof argument === 'string' && argument.startsWith(PRODUCT_ARGUMENT_PREFIX));
  return value ? value.slice(PRODUCT_ARGUMENT_PREFIX.length) : null;
}

function resolvePreloadProductId({ argv = process.argv, environment = process.env } = {}) {
  const productId = productIdFromArguments(argv) || environment.APP_PRODUCT_ID;
  if (!PRODUCT_IDS.includes(productId)) {
    throw new Error(`Preload requires an explicit product id: ${PRODUCT_IDS.join(', ')}.`);
  }
  return productId;
}

module.exports = { PRODUCT_ARGUMENT_PREFIX, productIdFromArguments, resolvePreloadProductId };

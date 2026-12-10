const ELECTRON_EXTENSIONS = Object.freeze({
  cortex: require('../products/cortex/electron-extensions'),
  w3i: require('../products/w3i/electron-extensions'),
});
const PRELOAD_EXTENSIONS = Object.freeze({
  cortex: require('../products/cortex/preload-extensions'),
  w3i: require('../products/w3i/preload-extensions'),
});

function validateExtensions(productId, extensions, kind) {
  const ids = new Set();
  for (const extension of extensions) {
    if (!extension || typeof extension !== 'object' || typeof extension.id !== 'string') {
      throw new Error(`${kind} product extension must declare an id.`);
    }
    if (extension.productId !== productId) throw new Error(`${kind} extension ${extension.id} does not belong to ${productId}.`);
    if (ids.has(extension.id)) throw new Error(`Duplicate ${kind} product extension id: ${extension.id}`);
    ids.add(extension.id);
  }
  return extensions;
}

function electronProductExtensions(productId) {
  return validateExtensions(productId, ELECTRON_EXTENSIONS[productId] || [], 'Electron');
}

function preloadProductExtensions(productId) {
  return validateExtensions(productId, PRELOAD_EXTENSIONS[productId] || [], 'Preload');
}

module.exports = { electronProductExtensions, preloadProductExtensions, validateExtensions };

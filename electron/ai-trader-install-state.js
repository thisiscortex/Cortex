'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { writePrivateFile } = require('./private-state');
const AI_TRADER_NATIVE_INSTALL_FILE = 'ai-trader-native-install.json';
const AI_TRADER_PRODUCT_ID = 'ai-trader';
function coded(code, message, status = 400) { return Object.assign(new Error(message), { code, status, operationId: randomUUID() }); }

function createNativeAiTraderInstallState(storageDir, readLegacyStatus, readPackageStatus = () => ({})) {
  const root = path.resolve(storageDir);
  const file = path.join(root, AI_TRADER_NATIVE_INSTALL_FILE);
  if (path.dirname(file) !== root || path.basename(file) !== AI_TRADER_NATIVE_INSTALL_FILE) {
    throw coded('AI_TRADER_INSTALL_PATH_INVALID', 'Invalid native AI Trader install path.', 500);
  }

  const bundledVersion = readPackageStatus().runtimeVersion || '1.0.148';

  function read() {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 4_096) return null;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed?.version !== 1 || parsed?.productId !== AI_TRADER_PRODUCT_ID || parsed?.installed !== true) return null;
      return parsed;
    } catch { return null; }
  }

  function persist(migratedFromExtension = false) {
    writePrivateFile(file, JSON.stringify({
      version: 1,
      productId: AI_TRADER_PRODUCT_ID,
      installed: true,
      runtimeVersion: bundledVersion,
      installedAt: new Date().toISOString(),
      ...(migratedFromExtension ? { migratedFromExtension: true } : {}),
    }), { encoding: 'utf8' });
  }

  // Existing installations used a copied extension manifest as their marker.
  // Recognize that once, but never load or invoke the copied extension runtime.
  if (!read()) {
    try {
      if (readLegacyStatus?.()?.installed === true) persist(true);
    } catch {}
  }

  return {
    status() {
      const record = read();
      return {
        id: AI_TRADER_PRODUCT_ID,
        installed: !!record,
        version: String(record?.runtimeVersion || bundledVersion || ''),
      };
    },
    install() { persist(false); },
    remove() { fs.rmSync(file, { force: true }); },
  };
}

module.exports = { createNativeAiTraderInstallState };

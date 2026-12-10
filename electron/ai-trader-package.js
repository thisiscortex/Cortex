'use strict';
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

/** Native compatibility loader. Receipts are required in dev and packaged Electron. */
function createAiTraderPackage(packageRoot) {
  const root = path.resolve(packageRoot);
  const current = path.join(root, 'current');
  const runtimePath = path.join(current, 'runtime');
  const fail = () => { throw Object.assign(new Error('Install or repair AI Trader from the App Store. The runtime package is missing or incompatible.'), { code: 'AI_TRADER_PACKAGE_INVALID', status: 409 }); };
  function json(file, maximum = 64 * 1024) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) return fail();
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  function read() {
    const receipt = json(path.join(root, 'install-state.json'));
    const manifest = json(path.join(current, 'cortex-app.json'));
    const contract = json(path.join(current, 'ai-trader-runtime.json'));
    if (receipt.status !== 'installed' || !['registry', 'local-checkout'].includes(receipt.packageTrust)
      || manifest.id !== 'ai-trader' || manifest.version !== receipt.version
      || contract.schemaVersion !== 1 || contract.id !== 'ai-trader' || contract.hostAbi !== 1
      || contract.runtimeDir !== 'runtime' || contract.runtimeVersion !== '1.0.148'
      || !contract.files || typeof contract.files !== 'object' || Array.isArray(contract.files)
      || Object.keys(contract.files).length > 128 || !contract.files['js/background.js'] || !contract.files['options.html']) return fail();
    const runtimeManifest = json(path.join(runtimePath, 'manifest.json'));
    if (runtimeManifest.version !== contract.runtimeVersion) return fail();
    return { receipt, contract };
  }
  function status() {
    try {
      const { receipt, contract } = read();
      for (const entry of ['js/background.js', 'options.html']) {
        if (!fs.lstatSync(path.join(runtimePath, entry)).isFile()) return fail();
      }
      return { installed: true, version: receipt.version, runtimeVersion: contract.runtimeVersion };
    } catch { return { installed: false, version: null, runtimeVersion: null }; }
  }
  function verify() {
    let data;
    try { data = read(); } catch { return fail(); }
    const realCurrent = fs.realpathSync(current);
    const realRuntime = fs.realpathSync(runtimePath);
    if (!realRuntime.startsWith(realCurrent + path.sep)) return fail();
    const expected = new Set(Object.keys(data.contract.files));
    const seen = new Set();
    function visit(dir, prefix = '') {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        const file = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) return fail();
        if (entry.isDirectory()) visit(file, relative);
        else if (entry.isFile()) {
          if (!expected.has(relative) || !/^[a-f0-9]{64}$/.test(data.contract.files[relative])) return fail();
          if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== data.contract.files[relative]) return fail();
          seen.add(relative);
        } else return fail();
      }
    }
    visit(runtimePath);
    if (seen.size !== expected.size) return fail();
    return runtimePath;
  }
  return { root, current, runtimePath, status, verify };
}
module.exports = { createAiTraderPackage };

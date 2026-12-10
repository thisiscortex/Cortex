'use strict';

// Electron-main half of the Call Assistant grant. The Next-server half lives in
// lib/call-assistant/grant.ts; both read lib/call-assistant/granted-flags.json
// so the two can never drift.
//
// This one has to exist because Electron main constructs the native concierge
// host, the BlackHole usage guard, and the audio adapters from process.env at
// startup — and it is also what spreads process.env into the bundled Next server
// child. Applying the grant here is therefore the only way an installed product
// can reach the dialing path, and it is why dialing needs one restart after
// install.
//
// Deliberately dependency-free (no Electron API, no TypeScript) and fail-open in
// the sense that any unreadable input leaves the environment untouched.

const fs = require('node:fs');
const path = require('node:path');

const CALL_ASSISTANT_PRODUCT_ID = 'call-assistant';
const PACKAGED_ASSET_DIRECTORY = 'call-assistant-assets';
const SOURCE_GRANTED_FLAGS_FILE = path.join(__dirname, '..', 'lib', 'call-assistant', 'granted-flags.json');

/**
 * Electron Builder contains only electron/** in app.asar. In a packaged app,
 * use the fixed standalone resource that copy-assets.mjs and afterPack place
 * under the app signature; development continues to read the checkout source.
 */
function resolveGrantedFlagsFile({
  resourcesPath = process.resourcesPath,
  defaultApp = process.defaultApp,
} = {}) {
  if (defaultApp === true || typeof resourcesPath !== 'string' || !path.isAbsolute(resourcesPath)) {
    return SOURCE_GRANTED_FLAGS_FILE;
  }
  return path.join(resourcesPath, 'standalone', PACKAGED_ASSET_DIRECTORY, 'granted-flags.json');
}

function readJsonFile(filePath) {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function readGrantedFlagsFile(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 64 * 1024) return null;
  } catch {
    return null;
  }
  return readJsonFile(filePath);
}

function grantedValues(options) {
  const config = readGrantedFlagsFile(resolveGrantedFlagsFile(options));
  const platform = options.platform || process.platform;
  const flags = platform === 'darwin'
    ? config && config.flags
    : config && config.platformFlags && config.platformFlags[platform];
  if (!flags || typeof flags !== 'object' || Array.isArray(flags)) return null;
  const values = {};
  for (const [key, value] of Object.entries(flags)) {
    if (typeof key !== 'string' || typeof value !== 'string' || key === '' || value === '') return null;
    values[key] = value;
  }
  const guardPathKey = typeof config.guardPathKey === 'string' ? config.guardPathKey : null;
  return Object.keys(values).length > 0 ? { values, guardPathKey } : null;
}

function windowsSetupRecorded(projectDir) {
  const file = path.join(projectDir, '.cortex-run', 'call-assistant', 'windows-reboot.json');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 4096) return false;
    const receipt = JSON.parse(fs.readFileSync(file, 'utf8'));
    return receipt && receipt.version === 1 && typeof receipt.recordedAt === 'string';
  } catch {
    return false;
  }
}

function installed(projectDir, platform) {
  const settings = readJsonFile(path.join(projectDir, 'settings.json'));
  const products = settings && settings.installedProducts;
  const flagged = !!products
    && typeof products === 'object'
    && !Array.isArray(products)
    && products[CALL_ASSISTANT_PRODUCT_ID] === true;
  if (!flagged) return false;
  if (platform === 'darwin') return usableGuardPath(projectDir) !== null;
  if (platform === 'win32') return windowsSetupRecorded(projectDir);
  return false;
}

/**
 * The guard executable is produced by the installer. Accept it only as a real
 * file — never a symlink, matching the development launcher's own check.
 */
function usableGuardPath(projectDir) {
  const state = readJsonFile(path.join(projectDir, '.cortex-run', 'call-assistant', 'state.json'));
  const configured = state && state.blackHoleUsageGuardPath;
  if (typeof configured !== 'string' || !path.isAbsolute(configured)) return null;
  try {
    if (!fs.lstatSync(configured).isFile()) return null;
    fs.accessSync(configured, fs.constants.X_OK);
    return configured;
  } catch {
    return null;
  }
}

/**
 * Apply the grant for an installed Call Assistant. Returns the keys it set, for
 * the startup log. An operator-provided value always wins, so a development
 * launcher run is never overridden.
 */
function applyCallAssistantGrant({
  projectDir,
  env = process.env,
  platform = process.platform,
  resourcesPath,
  defaultApp,
  isPackaged = false,
} = {}) {
  if (platform !== 'darwin' && !(platform === 'win32' && isPackaged !== true && env.NODE_ENV !== 'production')) return [];
  if (typeof projectDir !== 'string' || projectDir === '') return [];
  if (!installed(projectDir, platform)) return [];
  const granted = grantedValues({ resourcesPath, defaultApp, platform });
  if (!granted) return [];

  const guardPath = usableGuardPath(projectDir);
  const values = platform === 'darwin' && guardPath && granted.guardPathKey
    ? { ...granted.values, [granted.guardPathKey]: guardPath }
    : granted.values;

  const applied = [];
  for (const [key, value] of Object.entries(values)) {
    if (typeof env[key] === 'string' && env[key] !== '') continue;
    env[key] = value;
    applied.push(key);
  }
  return applied;
}

module.exports = {
  applyCallAssistantGrant,
  CALL_ASSISTANT_PRODUCT_ID,
  resolveGrantedFlagsFile,
};

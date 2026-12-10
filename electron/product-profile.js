const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  assertDisjointProductPortPolicies,
  validateProductPortPolicy,
} = require('../lib/product/port-policy');

const PRODUCT_IDS = Object.freeze(['cortex', 'w3i']);
const PROFILE_PATHS = Object.freeze({
  cortex: path.join(__dirname, '..', 'products', 'cortex', 'profile.json'),
  w3i: path.join(__dirname, '..', 'products', 'w3i', 'profile.json'),
});

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function validateProductProfile(value, source = 'product profile') {
  if (!value || typeof value !== 'object') throw new Error(`${source} must be an object.`);
  if (!PRODUCT_IDS.includes(value.id)) throw new Error(`${source} has an unsupported product id.`);
  for (const key of [
    'packageName', 'productName', 'marketingName', 'appId', 'electronUserDataName',
    'stateDirectoryName', 'browserPartition', 'browserName',
  ]) {
    if (typeof value[key] !== 'string' || !value[key].trim()) {
      throw new Error(`${source}.${key} must be a non-empty string.`);
    }
  }
  if (!value.browserPartition.startsWith('persist:')) {
    throw new Error(`${source}.browserPartition must be persistent.`);
  }
  if (!value.stateDirectoryName.startsWith('.') || value.stateDirectoryName.includes('/') || value.stateDirectoryName.includes('\\')) {
    throw new Error(`${source}.stateDirectoryName must be one hidden home-directory name.`);
  }
  if (!value.release || !value.branding || !value.mac || !value.windows) {
    throw new Error(`${source} is missing release, branding, mac, or windows metadata.`);
  }
  const normalized = structuredClone(value);
  normalized.loopbackPorts = validateProductPortPolicy(normalized, source);
  return Object.freeze(normalized);
}

const PROFILES = Object.freeze(Object.fromEntries(PRODUCT_IDS.map((id) => [
  id,
  validateProductProfile(readJson(PROFILE_PATHS[id]), PROFILE_PATHS[id]),
])));
assertDisjointProductPortPolicies(Object.values(PROFILES));

function normalizeProductId(value, source = 'APP_PRODUCT_ID') {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !PRODUCT_IDS.includes(value.trim())) {
    throw new Error(`${source} must be one of: ${PRODUCT_IDS.join(', ')}.`);
  }
  return value.trim();
}

function checkoutBranch(cwd) {
  try {
    return execFileSync('git', ['branch', '--show-current'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
  } catch {
    return '';
  }
}

function readBakedProfile(resourcesPath) {
  if (!resourcesPath) return null;
  const filePath = path.join(resourcesPath, 'product-profile.json');
  if (!fs.existsSync(filePath)) return null;
  return validateProductProfile(readJson(filePath), filePath);
}

function stateDirectoryForProductName(productName) {
  const suffix = String(productName || '')
    .replace(/^Cortex/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return suffix ? `.cortex-ai-sessions-${suffix}` : PROFILES.cortex.stateDirectoryName;
}

function configuredProfile(configuredIdentity) {
  const productName = configuredIdentity?.productName;
  const appId = configuredIdentity?.appId;
  if (typeof productName !== 'string' || !productName.trim()) return null;
  for (const profile of Object.values(PROFILES)) {
    if (profile.productName === productName.trim() && (!appId || profile.appId === appId)) return profile;
  }
  if (!productName.trim().startsWith('Cortex')) return null;
  // Cortex Builder's "App name" writes the display name into the profile. The
  // official profile keeps marketingName === productName, so only a branded
  // source keeps its own display name; everything else follows productName.
  const branded = PROFILES.cortex.marketingName !== PROFILES.cortex.productName;
  const displayName = branded ? PROFILES.cortex.marketingName : productName.trim();
  return validateProductProfile({
    ...PROFILES.cortex,
    productName: productName.trim(),
    marketingName: displayName,
    appId: typeof appId === 'string' && appId.trim() ? appId.trim() : PROFILES.cortex.appId,
    electronUserDataName: productName.trim(),
    stateDirectoryName: stateDirectoryForProductName(productName),
    branding: {
      ...PROFILES.cortex.branding,
      appIconAlt: displayName,
      documentTitle: displayName,
    },
  }, 'configured product identity');
}

function resolveProductProfile({
  explicitId = process.env.APP_PRODUCT_ID,
  resourcesPath,
  cwd = process.cwd(),
  branchName,
  configuredIdentity,
} = {}) {
  const selected = normalizeProductId(explicitId);
  if (selected) return PROFILES[selected];
  const baked = readBakedProfile(resourcesPath);
  if (baked) return baked;
  const configured = configuredProfile(configuredIdentity);
  const branch = branchName === undefined ? checkoutBranch(cwd) : branchName;
  if (configured && configured.productName !== PROFILES.cortex.productName && configured.id === 'cortex') {
    return configured;
  }
  if (branch === 'w3i-main') return PROFILES.w3i;
  if (branch) return PROFILES.cortex;
  return configured || PROFILES.cortex;
}

function applyProductEnvironment(profile, environment = process.env) {
  const validated = validateProductProfile(profile);
  environment.APP_PRODUCT_ID = validated.id;
  environment.NEXT_PUBLIC_APP_PRODUCT_ID = validated.id;
  environment.APP_BROWSER_PARTITION = validated.browserPartition;
  environment.APP_BROWSER_NAME = validated.browserName;
  return environment;
}

function productStateDirectory(profile, homeDirectory = os.homedir()) {
  return path.join(homeDirectory, validateProductProfile(profile).stateDirectoryName);
}

// The one state root the released products share. It holds only cross-product
// conversation lineage (session forks and their merge-back), because both
// products list the same provider transcripts. Everything else stays per product.
const SHARED_STATE_DIRECTORY_NAME = '.cortex-ai-sessions-shared';

/** Shared root for a released Cortex/W3I profile; null for a renamed develop build,
 * which stays fully isolated from the released apps. */
function productSharedStateDirectory(profile, homeDirectory = os.homedir()) {
  const validated = validateProductProfile(profile);
  if ((validated.appId.endsWith('.isolated-test') && validated.stateDirectoryName.endsWith('-isolated-test')) || validated.stateDirectoryName !== PROFILES[validated.id].stateDirectoryName) return null;
  return path.join(homeDirectory, SHARED_STATE_DIRECTORY_NAME);
}

function productUserDataDirectory(profile, appDataDirectory) {
  if (typeof appDataDirectory !== 'string' || !appDataDirectory.trim()) {
    throw new Error('Electron appData directory is required.');
  }
  return path.join(appDataDirectory, validateProductProfile(profile).electronUserDataName);
}

module.exports = {
  PRODUCT_IDS,
  PROFILE_PATHS,
  PROFILES,
  applyProductEnvironment,
  productSharedStateDirectory,
  productStateDirectory,
  productUserDataDirectory,
  readBakedProfile,
  resolveProductProfile,
  stateDirectoryForProductName,
  validateProductProfile,
};

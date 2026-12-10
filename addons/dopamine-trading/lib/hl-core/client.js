const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const { Hyperliquid } = require('hyperliquid');
const dotenv = require('dotenv');

const DEFAULT_INFO_URL = 'https://api.hyperliquid.xyz/info';
const TESTNET_INFO_URL = 'https://api.hyperliquid-testnet.xyz/info';

function skillRootFrom(startDir = process.cwd()) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'SKILL.md')) && fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(startDir);
    dir = parent;
  }
}

function loadSkillEnv(skillDir = skillRootFrom()) {
  const envPath = path.join(skillDir, '.env');
  if (fs.existsSync(envPath)) dotenv.config({ path: envPath });
  dotenv.config();
  const cortexExecutionEnv = process.env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE
    || path.join(path.dirname(skillDir), 'data', 'execution.env');
  if (fs.existsSync(cortexExecutionEnv)) dotenv.config({ path: cortexExecutionEnv });
  const cortexPublicConfig = path.join(path.dirname(cortexExecutionEnv), 'config.json');
  if (!process.env.HYPERLIQUID_ADDRESS && fs.existsSync(cortexPublicConfig)) {
    const value = loadJson(cortexPublicConfig, {});
    if (typeof value?.publicAddress === 'string') process.env.HYPERLIQUID_ADDRESS = value.publicAddress;
  }
}

function loadJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadServiceConfig(skillDir = skillRootFrom(), configPath = './config/service.json') {
  const resolved = path.isAbsolute(configPath) ? configPath : path.resolve(skillDir, configPath);
  return loadJson(resolved, {});
}

function getHyperliquidEnvNames(config = {}) {
  return {
    walletAddressEnv: config?.hyperliquid?.walletAddressEnv || 'HYPERLIQUID_ADDRESS',
    privateKeyEnv: config?.hyperliquid?.privateKeyEnv || 'HYPERLIQUID_PRIVATE_KEY',
  };
}

function readCredentials(config = {}) {
  const names = getHyperliquidEnvNames(config);
  return {
    walletAddress: process.env[names.walletAddressEnv],
    privateKey: process.env[names.privateKeyEnv],
    walletAddressEnv: names.walletAddressEnv,
    privateKeyEnv: names.privateKeyEnv,
  };
}

function assertCredentials(credentials) {
  if (!credentials.walletAddress || !credentials.privateKey) {
    throw new Error(`Missing ${credentials.walletAddressEnv} or ${credentials.privateKeyEnv}`);
  }
}

function createHyperliquidSdk(options = {}) {
  const {
    privateKey,
    walletAddress,
    testnet = false,
    enableWs = false,
    vaultAddress,
    disableAssetMapRefresh = false,
    assetMapRefreshIntervalMs,
  } = options;

  return new Hyperliquid({
    privateKey,
    walletAddress,
    testnet,
    enableWs,
    vaultAddress,
    disableAssetMapRefresh,
    assetMapRefreshIntervalMs,
  });
}

function closeHyperliquidSdk(sdk) {
  try {
    if (sdk?.symbolConversion?.disablePeriodicRefresh) sdk.symbolConversion.disablePeriodicRefresh();
  } catch {}
}

function infoUrl(testnet = false) {
  return testnet ? TESTNET_INFO_URL : DEFAULT_INFO_URL;
}

async function postInfo(body, options = {}) {
  const url = options.infoUrl || infoUrl(!!options.testnet);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new Error(`Hyperliquid info request failed ${res.status}: ${text}`);
  return data;
}

function parseOrderError(res) {
  const statuses = res?.response?.data?.statuses;
  if (!Array.isArray(statuses)) return null;
  const errs = statuses.map((s) => s?.error).filter(Boolean);
  return errs.length ? errs.join(' | ') : null;
}

function extractOidFromOrderResponse(res) {
  const statuses = res?.response?.data?.statuses;
  if (!Array.isArray(statuses)) return null;
  for (const s of statuses) {
    if (s?.resting?.oid !== undefined) return s.resting.oid;
    if (s?.filled?.oid !== undefined) return s.filled.oid;
  }
  return null;
}

function maskAddress(address) {
  const s = String(address || '');
  if (s.length <= 12) return s;
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

module.exports = {
  DEFAULT_INFO_URL,
  TESTNET_INFO_URL,
  skillRootFrom,
  loadSkillEnv,
  loadJson,
  loadServiceConfig,
  readCredentials,
  assertCredentials,
  createHyperliquidSdk,
  closeHyperliquidSdk,
  postInfo,
  parseOrderError,
  extractOidFromOrderResponse,
  maskAddress,
};

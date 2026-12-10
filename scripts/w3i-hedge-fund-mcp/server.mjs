#!/usr/bin/env node
/**
 * Read-only W3I Hedge Fund MCP server.
 *
 * This process intentionally has no wallet provider, private key, Electron IPC,
 * or exchange POST capability. It can research live Hyperliquid vault/account
 * state; all money movement remains inside the dedicated app and wallet UI.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const INFO_URL = 'https://api.hyperliquid.xyz/info';
const VAULT_LIST_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/vaults';
const HLP_VAULT_ADDRESS = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
const MAX_RESPONSE_CHARS = 24_000;
const REQUEST_TIMEOUT_MS = 15_000;

const TOOLS = [
  {
    name: 'status',
    description:
      'Explain the installed W3I Hedge Fund capability, current safety boundary, supported network/assets, authoritative data sources, and required workflow. Call this first. This MCP is read-only and cannot move funds.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_vaults',
    description:
      'Discover current mainnet vault candidates by name/address and TVL. Listing data comes from the read-only stats feed used by the Hyperliquid web interface and must be revalidated with get_vault before analysis or discussion. Past APR is not a forecast.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 80, description: 'Optional vault name, address, or leader fragment.' },
        limit: { type: 'integer', minimum: 1, maximum: 25, description: 'Defaults to 10.' },
        minimumTvl: { type: 'number', minimum: 0, description: 'Optional minimum current TVL in USDC.' },
        includeClosed: { type: 'boolean', description: 'Defaults to false.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_vault',
    description:
      'Read and validate one current vault directly from the official Hyperliquid Info API. Use the exact 42-character vault address. Optionally include a user address to return user-specific fields exposed by Hyperliquid.',
    inputSchema: {
      type: 'object',
      properties: {
        vaultAddress: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
        user: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
      },
      required: ['vaultAddress'],
      additionalProperties: false,
    },
  },
  {
    name: 'assess_vault',
    description:
      'Produce a factual, non-advisory risk checklist for one vault from a fresh official get_vault response: deposit state, fees, concentration indicators, withdrawal fields, APR caveat, and missing-data warnings. Never treat this as investment advice.',
    inputSchema: {
      type: 'object',
      properties: {
        vaultAddress: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
        user: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
      },
      required: ['vaultAddress'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_account',
    description:
      'Read a Hyperliquid account snapshot from official public Info API endpoints, including account value, withdrawable balance, spot balances, and vault equities. This is read-only; addresses are public blockchain identifiers.',
    inputSchema: {
      type: 'object',
      properties: {
        user: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
      },
      required: ['user'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_user_vaults',
    description:
      'Read a user’s current vault equities from the official Hyperliquid Info API and enrich up to 20 positions with fresh vault details. This is read-only and does not imply ownership beyond public address data.',
    inputSchema: {
      type: 'object',
      properties: {
        user: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Defaults to 10.' },
      },
      required: ['user'],
      additionalProperties: false,
    },
  },
  {
    name: 'compare_vaults',
    description:
      'Compare 2-8 vaults using fresh official Hyperliquid detail responses. Returns facts and missing-data flags, not a recommendation. Always explain that past performance and APR do not predict future results.',
    inputSchema: {
      type: 'object',
      properties: {
        vaultAddresses: {
          type: 'array',
          minItems: 2,
          maxItems: 8,
          uniqueItems: true,
          items: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
        },
      },
      required: ['vaultAddresses'],
      additionalProperties: false,
    },
  },
];

async function callTool(name, input = {}) {
  switch (name) {
    case 'status':
      return {
        product: 'W3I Hedge Fund',
        network: 'Hyperliquid mainnet; wallet funding is native USDC on Arbitrum One only',
        defaultVault: HLP_VAULT_ADDRESS,
        authority: 'read-only MCP; no wallet, key, signing, exchange action, deposit, withdrawal, or trading authority',
        workflow: [
          'Call status, then use list_vaults only for discovery.',
          'Revalidate every selected address with get_vault or assess_vault.',
          'Use get_account/get_user_vaults for fresh public readback when the user supplies an address.',
          'State material risks and missing fields; do not present APR as expected return.',
          'For any real deposit or vault transfer, tell the user to open W3I Hedge Fund, review the exact amount/address, and approve in their wallet.',
          'After the user acts, call get_account or get_user_vaults to verify public state before claiming completion.',
        ],
        sources: {
          officialInfoApi: INFO_URL,
          discoveryFeed: VAULT_LIST_URL,
          discoveryCaveat: 'The bulk stats feed is read-only but undocumented; get_vault is the validation authority.',
        },
      };
    case 'list_vaults':
      return listVaults(input);
    case 'get_vault':
      return getVault(input.vaultAddress, input.user);
    case 'assess_vault':
      return assessVault(input.vaultAddress, input.user);
    case 'get_account':
      return getAccount(input.user);
    case 'get_user_vaults':
      return getUserVaults(input.user, input.limit);
    case 'compare_vaults':
      return compareVaults(input.vaultAddresses);
    default:
      throw new Error(`Unknown W3I Hedge Fund tool: ${name}`);
  }
}

async function listVaults(input) {
  const query = optionalText(input.query, 80).toLowerCase();
  const limit = boundedInteger(input.limit, 10, 1, 25);
  const minimumTvl = finiteNumber(input.minimumTvl, 0, 0);
  const includeClosed = input.includeClosed === true;
  const response = await fetchWithTimeout(VAULT_LIST_URL);
  const payload = await response.json();
  if (!Array.isArray(payload)) throw new Error('Hyperliquid vault discovery returned an invalid response.');
  const candidates = payload
    .map(compactVaultSummary)
    .filter(Boolean)
    .filter((vault) => includeClosed || !vault.isClosed)
    .filter((vault) => vault.tvl >= minimumTvl)
    .filter((vault) => !query || `${vault.name} ${vault.vaultAddress} ${vault.leader}`.toLowerCase().includes(query))
    .sort((left, right) => right.tvl - left.tvl)
    .slice(0, limit);
  return {
    source: VAULT_LIST_URL,
    sourceClass: 'undocumented read-only discovery feed; validate candidates with get_vault',
    count: candidates.length,
    vaults: candidates,
  };
}

async function getVault(vaultAddress, user) {
  const address = addressValue(vaultAddress, 'vaultAddress');
  const body = {
    type: 'vaultDetails',
    vaultAddress: address,
    ...(user ? { user: addressValue(user, 'user') } : {}),
  };
  const details = await postInfo(body);
  if (!details || typeof details !== 'object' || addressValue(details.vaultAddress, 'response vaultAddress') !== address) {
    throw new Error('No current Hyperliquid vault was found at that address.');
  }
  return {
    source: INFO_URL,
    retrievedAt: new Date().toISOString(),
    vault: compactVaultDetails(details),
  };
}

async function assessVault(vaultAddress, user) {
  const result = await getVault(vaultAddress, user);
  const vault = result.vault;
  const warnings = [
    'Vault capital is at risk; losses and delayed/limited withdrawals are possible.',
    'APR and historical PnL are backward-looking and are not forecasts.',
  ];
  if (vault.isClosed) warnings.push('Hyperliquid currently marks this vault closed.');
  if (!vault.allowDeposits) warnings.push('Hyperliquid currently reports that deposits are not allowed.');
  if (vault.leaderCommission === null) warnings.push('Leader commission was not available in the response.');
  if (vault.apr === null) warnings.push('APR was not available in the response.');
  if (vault.followersReturned >= 100) warnings.push('The API follower list may be capped; the returned count is not necessarily the total.');
  if (vault.maxWithdrawable !== null && vault.maxWithdrawable <= 0) {
    warnings.push('The current user-specific maximum withdrawable value is zero or unavailable for immediate withdrawal.');
  }
  return {
    source: result.source,
    retrievedAt: result.retrievedAt,
    vault,
    checklist: {
      acceptsDeposits: vault.allowDeposits === true && vault.isClosed !== true,
      aprIsHistoricalOnly: true,
      leaderAndVaultAddressesPresent: Boolean(vault.leader && vault.vaultAddress),
      commissionDisclosed: vault.leaderCommission !== null,
      withdrawalFieldAvailable: vault.maxWithdrawable !== null,
      userEquityFieldAvailable: vault.vaultEquity !== null,
    },
    warnings,
    conclusion: 'Facts only. The MCP does not recommend depositing, withdrawing, or selecting this vault.',
  };
}

async function getAccount(user) {
  const address = addressValue(user, 'user');
  const [clearinghouse, spot, equities] = await Promise.all([
    postInfo({ type: 'clearinghouseState', user: address }),
    postInfo({ type: 'spotClearinghouseState', user: address }),
    postInfo({ type: 'userVaultEquities', user: address }),
  ]);
  if (!Array.isArray(equities)) throw new Error('Hyperliquid returned invalid user vault equities.');
  return {
    source: INFO_URL,
    retrievedAt: new Date().toISOString(),
    user: address,
    accountValue: stringOrNull(clearinghouse?.marginSummary?.accountValue),
    withdrawable: stringOrNull(clearinghouse?.withdrawable),
    totalMarginUsed: stringOrNull(clearinghouse?.marginSummary?.totalMarginUsed),
    positions: Array.isArray(clearinghouse?.assetPositions) ? clearinghouse.assetPositions.slice(0, 100) : [],
    spotBalances: Array.isArray(spot?.balances) ? spot.balances.slice(0, 200) : [],
    vaultEquities: equities.slice(0, 100).map(compactEquity).filter(Boolean),
  };
}

async function getUserVaults(user, requestedLimit) {
  const address = addressValue(user, 'user');
  const limit = boundedInteger(requestedLimit, 10, 1, 20);
  const equities = await postInfo({ type: 'userVaultEquities', user: address });
  if (!Array.isArray(equities)) throw new Error('Hyperliquid returned invalid user vault equities.');
  const selected = equities.map(compactEquity).filter(Boolean).slice(0, limit);
  const enriched = await Promise.all(selected.map(async (equity) => {
    try {
      const detail = await getVault(equity.vaultAddress, address);
      return { ...equity, vault: detail.vault };
    } catch (error) {
      return { ...equity, detailError: cleanError(error) };
    }
  }));
  return {
    source: INFO_URL,
    retrievedAt: new Date().toISOString(),
    user: address,
    totalPositionsReturned: equities.length,
    positions: enriched,
  };
}

async function compareVaults(vaultAddresses) {
  if (!Array.isArray(vaultAddresses) || vaultAddresses.length < 2 || vaultAddresses.length > 8) {
    throw new Error('Provide between 2 and 8 unique vault addresses.');
  }
  const addresses = [...new Set(vaultAddresses.map((value) => addressValue(value, 'vaultAddress')))];
  if (addresses.length !== vaultAddresses.length) throw new Error('Vault addresses must be unique.');
  const vaults = await Promise.all(addresses.map(async (address) => (await getVault(address)).vault));
  return {
    source: INFO_URL,
    retrievedAt: new Date().toISOString(),
    caveat: 'This is a factual comparison, not an investment recommendation. APR and past PnL do not predict future results.',
    vaults,
  };
}

async function postInfo(body) {
  const response = await fetchWithTimeout(INFO_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response.json();
}

async function fetchWithTimeout(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`Hyperliquid request failed with HTTP ${response.status}.`);
    return response;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Hyperliquid request timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function compactVaultSummary(value) {
  const summary = value?.summary;
  if (!summary || typeof summary !== 'object') return null;
  try {
    return {
      name: optionalText(summary.name, 200) || 'Unnamed vault',
      vaultAddress: addressValue(summary.vaultAddress, 'vaultAddress'),
      leader: addressValue(summary.leader, 'leader'),
      tvl: finiteNumber(summary.tvl, 0, 0),
      apr: nullableNumber(value.apr),
      isClosed: summary.isClosed === true,
      createdAt: Number.isFinite(Number(summary.createTimeMillis))
        ? new Date(Number(summary.createTimeMillis)).toISOString()
        : null,
      performance: compactPnlPeriods(value.pnls),
    };
  } catch {
    return null;
  }
}

function compactVaultDetails(value) {
  return {
    name: optionalText(value.name, 200) || 'Unnamed vault',
    vaultAddress: addressValue(value.vaultAddress, 'vaultAddress'),
    leader: addressValue(value.leader, 'leader'),
    description: optionalText(value.description, 2_000) || null,
    apr: nullableNumber(value.apr),
    allowDeposits: value.allowDeposits === true,
    isClosed: value.isClosed === true,
    leaderFraction: nullableNumber(value.leaderFraction),
    leaderCommission: nullableNumber(value.leaderCommission),
    maxDistributable: nullableNumber(value.maxDistributable),
    maxWithdrawable: nullableNumber(value.maxWithdrawable),
    vaultEquity: nullableNumber(value.vaultEquity),
    followersReturned: Array.isArray(value.followers) ? value.followers.length : 0,
    performance: compactPortfolio(value.portfolio),
  };
}

function compactPortfolio(portfolio) {
  if (!Array.isArray(portfolio)) return [];
  return portfolio.slice(0, 16).map((entry) => {
    if (!Array.isArray(entry) || entry.length < 2) return null;
    const period = optionalText(entry[0], 40);
    const data = entry[1];
    if (!period || !data || typeof data !== 'object') return null;
    return {
      period,
      pnlLatest: lastSeriesValue(data.pnlHistory),
      accountValueLatest: lastSeriesValue(data.accountValueHistory),
      volume: stringOrNull(data.vlm),
    };
  }).filter(Boolean);
}

function compactPnlPeriods(periods) {
  if (!Array.isArray(periods)) return [];
  return periods.slice(0, 12).map((entry) => {
    if (!Array.isArray(entry) || entry.length < 2) return null;
    return { period: optionalText(entry[0], 40), latestPnl: lastSeriesValue(entry[1]) };
  }).filter(Boolean);
}

function lastSeriesValue(series) {
  if (!Array.isArray(series) || series.length === 0) return null;
  const last = series[series.length - 1];
  if (Array.isArray(last)) return last.length > 1 ? stringOrNull(last[1]) : stringOrNull(last[0]);
  return stringOrNull(last);
}

function compactEquity(value) {
  if (!value || typeof value !== 'object') return null;
  try {
    return {
      vaultAddress: addressValue(value.vaultAddress, 'vaultAddress'),
      equity: stringOrNull(value.equity) || '0',
      lockedUntilTimestamp: Number.isFinite(Number(value.lockedUntilTimestamp))
        ? Number(value.lockedUntilTimestamp)
        : null,
    };
  } catch {
    return null;
  }
}

function addressValue(value, field) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalized)) throw new Error(`${field} must be a 42-character EVM address.`);
  return normalized;
}

function optionalText(value, maxLength) {
  if (value === undefined || value === null) return '';
  const text = String(value).trim();
  if (text.length > maxLength) throw new Error(`Text input exceeds ${maxLength} characters.`);
  return text;
}

function boundedInteger(value, fallback, minimum, maximum) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new Error(`Value must be an integer from ${minimum} to ${maximum}.`);
  }
  return number;
}

function finiteNumber(value, fallback, minimum = -Infinity) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < minimum) throw new Error('Expected a finite numeric value.');
  return number;
}

function nullableNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function stringOrNull(value) {
  if (typeof value === 'string') return value.slice(0, 500);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function cleanError(error) {
  return error instanceof Error ? error.message.slice(0, 500) : 'Unknown read error.';
}

function toolResult(value) {
  const text = JSON.stringify(value, null, 2);
  return {
    content: [{
      type: 'text',
      text: text.length <= MAX_RESPONSE_CHARS
        ? text
        : `${text.slice(0, MAX_RESPONSE_CHARS)}\n… response truncated; narrow the query or limit.`,
    }],
  };
}

if (process.argv.includes('--self-test')) {
  const [status, vaults, hlp] = await Promise.all([
    callTool('status'),
    callTool('list_vaults', { query: 'Hyperliquidity Provider', limit: 3 }),
    callTool('get_vault', { vaultAddress: HLP_VAULT_ADDRESS }),
  ]);
  if (status.authority.includes('read-only') && vaults.count >= 1 && hlp.vault.vaultAddress === HLP_VAULT_ADDRESS) {
    process.stdout.write(JSON.stringify({ ok: true, tools: TOOLS.length, vaults: vaults.count, hlp: hlp.vault.name }));
    process.exit(0);
  }
  throw new Error('W3I Hedge Fund MCP self-test failed.');
}

const server = new Server(
  { name: 'w3i-hedge-fund', version: '1.0.0' },
  {
    capabilities: { tools: {} },
    instructions:
      'Read-only W3I Hedge Fund research for Hyperliquid mainnet. Start with status. Validate discovery results with get_vault. Treat APR and PnL as historical facts, disclose material risks and missing fields, and never claim to have moved funds. Real USDC deposits and vault transfers are possible only in the dedicated W3I Hedge Fund app after the user reviews the exact amount/address and approves in their wallet. After a user-reported action, use get_account/get_user_vaults for readback before claiming completion.',
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    return toolResult(await callTool(request.params.name, request.params.arguments || {}));
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text', text: cleanError(error) }],
    };
  }
});

await server.connect(new StdioServerTransport());

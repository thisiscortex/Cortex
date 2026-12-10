#!/usr/bin/env node
/**
 * Read-only Web3 Accountant MCP server.
 *
 * The child can call exactly two fixed JSON report routes using public wallet
 * identifiers and bounded date/network inputs. It has no private key, wallet,
 * signing, export-file, transaction, arbitrary URL, or Electron IPC authority.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const DEFAULT_BASE_URL = 'https://report-web-mu.vercel.app';
const UPSTREAM_COMMIT = '3ff254bbd26a35bd7294e69de62a5668f8e257f5';
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_UPSTREAM_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_CHARS = 24_000;
const MAX_RANGE_DAYS = 3_653;
const CHAIN_BY_NAME = Object.freeze({
  ethereum: '0x1',
  optimism: '0xa',
  bsc: '0x38',
  polygon: '0x89',
  fantom: '0xfa',
  arbitrum: '0xa4b1',
  base: '0x2105',
  avalanche: '0xa86a',
});

const TOOLS = [
  {
    name: 'web3_accountant_status',
    description: 'Explain Web3 Accountant data sources, supported networks, privacy boundary, pinned upstream revision, and the read-only MCP workflow. Call this first.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_evm_wallet_report',
    description: 'Build a bounded historical accounting snapshot for one public EVM wallet, one supported chain, and an explicit UTC date range. This sends the public address/range to the fixed hosted Web3 Accountant service and cannot sign or submit transactions.',
    inputSchema: {
      type: 'object',
      properties: {
        address: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
        chain: { type: 'string', enum: Object.keys(CHAIN_BY_NAME) },
        fromDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        toDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        transactionLimit: { type: 'integer', minimum: 0, maximum: 100, description: 'Defaults to 25; zero omits transactions.' },
      },
      required: ['address', 'chain', 'fromDate', 'toDate'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_solana_wallet_report',
    description: 'Build a bounded historical accounting snapshot for one public Solana mainnet wallet and an explicit UTC date range. This sends the public address/range to the fixed hosted Web3 Accountant service and cannot sign or submit transactions.',
    inputSchema: {
      type: 'object',
      properties: {
        address: { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$' },
        fromDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        toDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        transactionLimit: { type: 'integer', minimum: 0, maximum: 100, description: 'Defaults to 25; zero omits transactions.' },
      },
      required: ['address', 'fromDate', 'toDate'],
      additionalProperties: false,
    },
  },
];

function resolveBaseUrl(value = process.env.CORTEX_REPORT_WEB_BASE_URL || DEFAULT_BASE_URL) {
  const url = new URL(value);
  const loopback = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  if ((url.origin !== DEFAULT_BASE_URL && !loopback) || url.username || url.password || url.search || url.hash) {
    throw new Error('Web3 Accountant MCP base URL must be the fixed hosted origin or an explicit loopback test fixture.');
  }
  return url.origin;
}

function status() {
  return {
    product: 'Web3 Accountant',
    upstream: `dopamineapp/report-web@${UPSTREAM_COMMIT}`,
    hostedOrigin: DEFAULT_BASE_URL,
    authority: 'read-only public-wallet reports; no private key, signing, transaction, export-file, arbitrary URL, or Electron IPC authority',
    supportedNetworks: {
      evm: Object.keys(CHAIN_BY_NAME),
      solana: ['mainnet'],
    },
    privacy: 'The public wallet address, selected network, and date range are sent to Web3 Accountant and its configured Moralis, Alchemy, Helius, Jupiter, and public-chain providers.',
    workflow: [
      'Confirm the user intends to query a public wallet address.',
      'Use an explicit network and UTC date range no longer than ten years.',
      'Treat provider responses and historical prices as external, potentially incomplete data.',
      'Disclose missing prices/assets and do not present the result as audited financial, tax, or investment advice.',
    ],
  };
}

async function callTool(name, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Tool input must be an object.');
  if (name === 'web3_accountant_status') {
    rejectUnknownKeys(input, []);
    return status();
  }
  const { fromDate, toDate } = dateRange(input.fromDate, input.toDate);
  const transactionLimit = boundedInteger(input.transactionLimit, 25, 0, 100, 'transactionLimit');
  if (name === 'get_evm_wallet_report') {
    rejectUnknownKeys(input, ['address', 'chain', 'fromDate', 'toDate', 'transactionLimit']);
    const address = evmAddress(input.address);
    const chainName = exactText(input.chain, 'chain').toLowerCase();
    const chain = CHAIN_BY_NAME[chainName];
    if (!chain) throw new Error(`Unsupported EVM chain. Use one of: ${Object.keys(CHAIN_BY_NAME).join(', ')}.`);
    const payload = await fixedGet('/balance-mrl', { address, chain, fromDate, toDate, type: 'json', currency: 'usd' });
    return normalizeResponse({ payload, address, network: chainName, chain, fromDate, toDate, transactionLimit });
  }
  if (name === 'get_solana_wallet_report') {
    rejectUnknownKeys(input, ['address', 'fromDate', 'toDate', 'transactionLimit']);
    const address = solanaAddress(input.address);
    const payload = await fixedGet('/balance-mrl-sol', {
      address,
      network: 'mainnet',
      fromDate,
      toDate,
      includeHistory: transactionLimit > 0 ? 'true' : 'false',
      type: 'json',
      currency: 'usd',
    });
    return normalizeResponse({ payload, address, network: 'solana-mainnet', chain: 'sol', fromDate, toDate, transactionLimit });
  }
  throw new Error(`Unknown Web3 Accountant tool: ${name}`);
}

async function fixedGet(pathname, query) {
  if (!['/balance-mrl', '/balance-mrl-sol'].includes(pathname)) throw new Error('Web3 Accountant route is not allowlisted.');
  const url = new URL(pathname, resolveBaseUrl());
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    });
    const payload = await readBoundedJson(response);
    if (!response.ok) throw new Error(`Web3 Accountant returned HTTP ${response.status}: ${safeError(payload)}`);
    if (payload?.error) throw new Error(`Web3 Accountant rejected the report: ${safeError(payload)}`);
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

async function readBoundedJson(response) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_UPSTREAM_BYTES) throw new Error('Web3 Accountant response exceeded the 8 MB safety limit.');
  if (!response.body?.getReader) return response.json();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_UPSTREAM_BYTES) {
      await reader.cancel();
      throw new Error('Web3 Accountant response exceeded the 8 MB safety limit.');
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try { return JSON.parse(text); } catch { throw new Error('Web3 Accountant returned invalid JSON.'); }
}

function normalizeResponse({ payload, address, network, chain, fromDate, toDate, transactionLimit }) {
  const result = payload?.result && typeof payload.result === 'object' ? payload.result : payload;
  const bankReport = result?.bankReport && typeof result.bankReport === 'object' ? result.bankReport : null;
  if (!bankReport) throw new Error('Web3 Accountant response did not contain a bank report.');
  const months = Object.entries(bankReport.byMonth || {})
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(-120)
    .map(([month, value]) => compactMonth(month, value));
  const last = months.at(-1);
  const history = Array.isArray(result.history) ? result.history : [];
  const transactions = transactionLimit > 0
    ? history.map(compactTransaction).filter(Boolean).slice(0, transactionLimit)
    : [];
  const normalized = {
    source: resolveBaseUrl(),
    retrievedAt: new Date().toISOString(),
    address,
    network,
    chain,
    period: { fromDate, toDate, timezone: 'UTC' },
    caveats: [
      'External provider data and historical prices can be incomplete or unavailable.',
      'This is a read-only accounting aid, not an audited statement, tax advice, or investment advice.',
    ],
    report: {
      meta: compactMeta(bankReport.meta),
      monthCount: Object.keys(bankReport.byMonth || {}).length,
      months,
      latestMonthEnd: last?.eom || null,
      transactions,
      transactionsReturned: transactions.length,
      transactionsAvailable: history.length,
    },
  };
  return fitResult(normalized);
}

function compactMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  return {
    address: textOrNull(meta.address, 64),
    chain: textOrNull(meta.chain, 32),
    timezone: textOrNull(meta.timezone, 16),
    startDate: textOrNull(meta.startDate, 10),
    endDate: textOrNull(meta.endDate, 10),
    generatedAt: textOrNull(meta.generatedAt, 40),
    notes: Array.isArray(meta.notes) ? meta.notes.slice(0, 20).map((note) => textOrNull(note, 300)).filter(Boolean) : [],
  };
}

function compactMonth(month, value) {
  const report = value && typeof value === 'object' ? value : {};
  const eom = report.eom && typeof report.eom === 'object' ? report.eom : {};
  return {
    month,
    activity: textOrNull(report.activity, 40),
    activityDays: finiteOrNull(report.activityDays),
    fees: compactFee(report.fees),
    movement: compactRecord(report.movement, compactMovement, 80),
    eom: {
      date: textOrNull(eom.date, 10),
      value: compactValue(eom.value),
      balances: compactRecord(eom.balances, compactBalance, 100),
      prices: compactRecord(eom.prices, compactPrice, 100),
    },
  };
}

function compactRecord(value, mapper, limit) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, limit).map(([key, entry]) => [key.slice(0, 96), mapper(entry)]));
}

function compactMovement(value) {
  return pickObject(value, ['symbol', 'contract', 'decimals', 'in', 'out', 'net']);
}

function compactBalance(value) {
  return pickObject(value, ['symbol', 'contract', 'decimals', 'balance']);
}

function compactPrice(value) {
  return pickObject(value, ['usd', 'chf', 'eur', 'source', 'error']);
}

function compactValue(value) {
  return pickObject(value, ['usd', 'chf', 'eur', 'pricedTokenCount', 'totalTokenCount', 'missingTokens']);
}

function compactFee(value) {
  return pickObject(value, ['symbol', 'decimals', 'total']);
}

function pickObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = {};
  for (const key of keys) {
    const item = value[key];
    if (item === null || ['string', 'number', 'boolean'].includes(typeof item)) result[key] = item;
    else if (Array.isArray(item)) result[key] = item.slice(0, 50).map((entry) => textOrNull(entry, 120)).filter(Boolean);
  }
  return result;
}

function compactTransaction(value) {
  if (!value || typeof value !== 'object') return null;
  return pickObject(value, [
    'hash', 'transaction_hash', 'signature', 'block_timestamp', 'timestamp', 'summary', 'type',
    'from_address', 'to_address', 'fee', 'fee_payer', 'native_balance_change',
  ]);
}

function fitResult(value) {
  let text = JSON.stringify(value);
  if (text.length <= MAX_RESPONSE_CHARS) return value;
  const report = value.report;
  const original = {
    months: report.months.length,
    transactions: report.transactions.length,
  };
  while (text.length > MAX_RESPONSE_CHARS && report.transactions.length > 0) {
    report.transactions.length = Math.floor(report.transactions.length / 2);
    text = JSON.stringify(value);
  }
  while (text.length > MAX_RESPONSE_CHARS && report.months.length > 1) {
    report.months = report.months.slice(Math.ceil(report.months.length / 2));
    text = JSON.stringify(value);
  }
  if (text.length > MAX_RESPONSE_CHARS && report.months.length === 1) {
    report.months[0].movement = {};
    report.months[0].eom.balances = {};
    report.months[0].eom.prices = {};
  }
  report.truncated = {
    reason: 'MCP response size limit',
    originalMonths: original.months,
    returnedMonths: report.months.length,
    originalTransactions: original.transactions,
    returnedTransactions: report.transactions.length,
  };
  return value;
}

function dateRange(fromValue, toValue) {
  const fromDate = dateOnly(fromValue, 'fromDate');
  const toDate = dateOnly(toValue, 'toDate');
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  const toMs = Date.parse(`${toDate}T00:00:00Z`);
  if (fromMs > toMs) throw new Error('fromDate must be on or before toDate.');
  if ((toMs - fromMs) / 86_400_000 > MAX_RANGE_DAYS) throw new Error('Date range cannot exceed ten years.');
  return { fromDate, toDate };
}

function dateOnly(value, name) {
  const text = exactText(value, name);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) !== text) {
    throw new Error(`${name} must be a real date in YYYY-MM-DD format.`);
  }
  return text;
}

function evmAddress(value) {
  const text = exactText(value, 'address');
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) throw new Error('address must be a 20-byte EVM address.');
  return text.toLowerCase();
}

function solanaAddress(value) {
  const text = exactText(value, 'address');
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) throw new Error('address must be a base58 Solana public key.');
  return text;
}

function exactText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required.`);
  return value.trim();
}

function boundedInteger(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

function finiteOrNull(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function textOrNull(value, max) {
  return typeof value === 'string' && value ? value.slice(0, max) : null;
}

function rejectUnknownKeys(input, allowed) {
  const extras = Object.keys(input).filter((key) => !allowed.includes(key));
  if (extras.length) throw new Error(`Unsupported input field: ${extras[0]}.`);
}

function safeError(payload) {
  const value = typeof payload?.error === 'string' ? payload.error : 'request failed';
  return value.replace(/[\r\n]/g, ' ').slice(0, 300);
}

async function runSelfTest() {
  const evm = evmAddress('0x0000000000000000000000000000000000000001');
  if (evm.length !== 42) throw new Error('EVM validation self-test failed.');
  solanaAddress('11111111111111111111111111111111');
  dateRange('2024-01-01', '2024-12-31');
  if (resolveBaseUrl(DEFAULT_BASE_URL) !== DEFAULT_BASE_URL) throw new Error('Origin self-test failed.');
  if (TOOLS.length !== 3) throw new Error('Tool surface self-test failed.');
  process.stdout.write('Web3 Accountant MCP self-test ok\n');
}

if (process.argv.includes('--self-test')) {
  await runSelfTest();
} else {
  const server = new Server(
    { name: 'cortex-web3-accountant', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const result = await callTool(request.params.name, request.params.arguments || {});
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : 'Web3 Accountant request failed.' }],
      };
    }
  });
  await server.connect(new StdioServerTransport());
}

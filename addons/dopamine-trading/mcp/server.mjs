#!/usr/bin/env node
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const {
  createHyperliquidSdk,
  closeHyperliquidSdk,
  maskAddress,
} = require(path.join(ROOT, 'lib/hl-core/client.js'));
const { accountSummary } = require(path.join(ROOT, 'lib/hl-core/account.js'));
const { listMarkets, marketSummary } = require(path.join(ROOT, 'lib/hl-core/market-data.js'));
const { buildOrderTicket } = require(path.join(ROOT, 'lib/hl-core/executor.js'));
const { status: monitorStatus } = require(path.join(ROOT, 'scripts/monitor.js'));

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const tools = [
  {
    name: 'hyperliquid_markets',
    description: 'List current Hyperliquid perp, spot, or outcome markets. This is read-only.',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        type: { type: 'string', enum: ['perp', 'spot', 'outcome'], default: 'perp' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        testnet: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'hyperliquid_market',
    description: 'Read a Hyperliquid market summary and order book for one asset. This is read-only.',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['asset'],
      properties: {
        asset: { type: 'string', minLength: 1, maxLength: 80 },
        type: { type: 'string', enum: ['perp', 'spot', 'outcome'] },
        outcomeSide: { type: 'integer', minimum: 0, maximum: 1 },
        testnet: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'hyperliquid_account',
    description: 'Read balances, positions, open orders, and recent fills for a public master or subaccount address. Never pass a private key.',
    annotations: READ_ANNOTATIONS,
    inputSchema: accountInputSchema(),
  },
  {
    name: 'hyperliquid_positions',
    description: 'Read current positions for a public Hyperliquid master or subaccount address.',
    annotations: READ_ANNOTATIONS,
    inputSchema: accountInputSchema(),
  },
  {
    name: 'hyperliquid_open_orders',
    description: 'Read current open orders for a public Hyperliquid master or subaccount address.',
    annotations: READ_ANNOTATIONS,
    inputSchema: accountInputSchema(),
  },
  {
    name: 'hyperliquid_recent_fills',
    description: 'Read recent fills for a public Hyperliquid master or subaccount address.',
    annotations: READ_ANNOTATIONS,
    inputSchema: accountInputSchema(),
  },
  {
    name: 'hyperliquid_trade_preview',
    description: 'Build a dry-run order preview from current public market data. It cannot sign or submit an order.',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['asset', 'side'],
      properties: {
        asset: { type: 'string', minLength: 1, maxLength: 80 },
        type: { type: 'string', enum: ['perp', 'spot', 'outcome'] },
        outcomeSide: { type: 'integer', minimum: 0, maximum: 1 },
        side: { type: 'string', enum: ['buy', 'sell', 'long', 'short'] },
        usd: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 },
        size: { type: 'number', exclusiveMinimum: 0 },
        price: { type: 'number', exclusiveMinimum: 0 },
        orderType: { type: 'string', enum: ['market', 'limit'], default: 'market' },
        slippageBps: { type: 'number', minimum: 0, maximum: 500, default: 100 },
        reduceOnly: { type: 'boolean', default: false },
        leverage: { type: 'number', minimum: 1, maximum: 100 },
        testnet: { type: 'boolean', default: false },
      },
      anyOf: [{ required: ['usd'] }, { required: ['size'] }],
    },
  },
  {
    name: 'hyperliquid_monitor_status',
    description: 'Check whether the local read-only monitor is running. Authentication URLs and tokens are intentionally omitted.',
    annotations: { ...READ_ANNOTATIONS, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
];

const server = new Server(
  { name: 'dopamine-hyperliquid-observe', version: '0.1.0' },
  {
    capabilities: { tools: {} },
    instructions: [
      'This server is read-only and cannot place, cancel, or modify orders.',
      'Use only public master or subaccount addresses. Never request or accept a private key.',
      'Trade previews are simulations from public market data and are not execution confirmations.',
    ].join(' '),
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const args = request.params.arguments || {};
  try {
    switch (request.params.name) {
      case 'hyperliquid_markets':
        return textResult(await listMarkets({ type: args.type, limit: args.limit, testnet: !!args.testnet }));
      case 'hyperliquid_market':
        return textResult(await withSdk(!!args.testnet, (sdk) => marketSummary(sdk, args.asset, {
          type: args.type, outcomeSide: args.outcomeSide, testnet: !!args.testnet,
        })));
      case 'hyperliquid_account':
        return textResult(await readAccount(args));
      case 'hyperliquid_positions':
        return textResult((await readAccount(args)).positions || []);
      case 'hyperliquid_open_orders':
        return textResult((await readAccount(args)).openOrders || []);
      case 'hyperliquid_recent_fills':
        return textResult((await readAccount(args)).recentFills || []);
      case 'hyperliquid_trade_preview':
        return textResult(await withSdk(!!args.testnet, (sdk) => buildOrderTicket(sdk, {
          asset: args.asset,
          type: args.type,
          outcomeSide: args.outcomeSide,
          side: args.side,
          usd: args.usd,
          size: args.size,
          price: args.price,
          orderType: args.orderType,
          slippageBps: args.slippageBps,
          reduceOnly: args.reduceOnly,
          leverage: args.leverage,
          dryRun: true,
        }, { testnet: !!args.testnet })));
      case 'hyperliquid_monitor_status': {
        const current = monitorStatus();
        return textResult({
          monitor: current.monitor,
          tunnel: current.tunnel,
          address: current.address ? maskAddress(current.address) : '',
          host: current.host,
          port: current.port,
          readOnly: true,
        });
      }
      default:
        throw new Error(`Unknown tool: ${request.params.name}`);
    }
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text', text: error?.message || String(error) }],
    };
  }
});

await server.connect(new StdioServerTransport());

function accountInputSchema() {
  return {
    type: 'object', additionalProperties: false,
    properties: {
      address: { type: 'string', pattern: '^0x[a-fA-F0-9]{40}$' },
      testnet: { type: 'boolean', default: false },
    },
  };
}

function publicAddress(args) {
  const address = String(args.address || process.env.HYPERLIQUID_ADDRESS || '').trim();
  if (!ADDRESS_RE.test(address)) {
    throw new Error('A valid public Hyperliquid master or subaccount address is required (0x plus 40 hex characters).');
  }
  return address;
}

async function readAccount(args) {
  const address = publicAddress(args);
  return withSdk(!!args.testnet, (sdk) => accountSummary(sdk, address, { testnet: !!args.testnet }));
}

async function withSdk(testnet, operation) {
  const sdk = createHyperliquidSdk({
    testnet,
    enableWs: false,
    disableAssetMapRefresh: true,
  });
  try {
    return await operation(sdk);
  } finally {
    closeHyperliquidSdk(sdk);
  }
}

function textResult(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

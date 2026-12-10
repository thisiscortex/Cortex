#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const MCP_URL = (process.env.CORTEX_SWEET_DASHBOARD_MCP_URL || '').trim();
const MCP_TOKEN = (process.env.CORTEX_SWEET_DASHBOARD_MCP_TOKEN || '').trim();

const period = { type: 'string', enum: ['day', 'month', 'year', 'all'], default: 'all' };
const scope = { type: 'string', enum: ['active', 'all'], default: 'active' };
const objectSchema = (properties = {}) => ({ type: 'object', additionalProperties: false, properties });
const adKind = { type: 'string', enum: ['wallet', 'explorer'] };
const adFields = {
  name: { type: 'string', minLength: 1, maxLength: 120, description: 'Required for Explorer Ads; unsupported for Wallet Ads.' },
  type: { type: 'string', minLength: 1, maxLength: 64, description: 'Required for Explorer Ads; unsupported for Wallet Ads.' },
  description: { type: 'string', minLength: 1, maxLength: 500 },
  logoUri: { type: 'string', maxLength: 2048, description: 'Optional credential-free HTTPS URL; empty clears it.' },
  redirectUrl: { type: 'string', maxLength: 2048, description: 'Optional credential-free HTTPS URL; empty clears it.' },
};
const acknowledgement = {
  type: 'string',
  const: 'UPDATE_SWEET_ADS',
  description: 'Required mutation acknowledgement. Supply only when the current user explicitly requested this exact ad change.',
};

const TOOLS = [
  {
    name: 'sweet_dashboard_status',
    description: 'Read whether the user is signed in to Web3Intelligence Earning Dashboard (signedIn) and which top-tab app is active. Never returns access tokens, refresh tokens, RPC credentials, or private keys.',
    inputSchema: objectSchema(),
  },
  {
    name: 'sweet_dashboard_open',
    description: 'Open (or bring to front) the Web3Intelligence Earning Dashboard window so the user can sign in with Google or review their dashboard. It cannot sign in for the user, read credentials, or change any setting.',
    inputSchema: objectSchema(),
  },
  {
    name: 'sweet_dashboard_sign_in',
    description: 'Start Web3Intelligence Earning Dashboard sign-in with the provider the user chose — the same as pressing its "Continue with Google" or "Continue with Apple" button. Always ask the user which provider they want first; never choose for them. Google opens the system browser, where the user finishes signing in; Apple currently returns available:false with the reason. This tool never sees, types, or stores credentials.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { provider: { type: 'string', enum: ['google', 'apple'] } },
      required: ['provider'],
    },
  },
  {
    name: 'sweet_dashboard_summary',
    description: 'Read Sweet referral earnings, referrals, ad metrics, provider balances, and Hyperliquid unclaimed rewards for a period and account scope.',
    inputSchema: objectSchema({ period, scope }),
  },
  {
    name: 'sweet_dashboard_provider_fees',
    description: 'Read Relay, ParaSwap, Jupiter, and deBridge fee rows. deBridge rows are explicitly marked API-derived and not on-chain verified. This tool cannot claim funds.',
    inputSchema: objectSchema({ scope }),
  },
  {
    name: 'sweet_dashboard_leverage_referral',
    description: 'Read Hyperliquid referral stage, volume, referral count, and claimed/unclaimed rewards. This tool cannot create codes or claim rewards.',
    inputSchema: objectSchema({ scope }),
  },
  {
    name: 'sweet_dashboard_referral_link',
    description: 'Read the signed-in user\'s Sweet referral code and the Invite Friend deeplink (https://sweetwallet.app/share?referralCode=…) to share. Returns available:false when the account has no referral code. This tool cannot create or change codes.',
    inputSchema: objectSchema(),
  },
  {
    name: 'sweet_dashboard_fee_allocations',
    description: 'Read Sweet fee totals grouped by network for the selected period.',
    inputSchema: objectSchema({ period }),
  },
  {
    name: 'sweet_dashboard_swap_transactions',
    description: 'Read a bounded page of the latest Sweet referral swap transactions, optionally filtered by ETH, SOL, or SUI.',
    inputSchema: objectSchema({
      period,
      network: { type: 'string', enum: ['all', 'eth', 'sol', 'sui'], default: 'all' },
      skip: { type: 'integer', minimum: 0, maximum: 100000, default: 0 },
      take: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
    }),
  },
  {
    name: 'sweet_dashboard_list_ads',
    description: 'List the active Sweet app’s current Wallet Ads and Explorer Ads, including stable ids used by edit. Optionally return one category. This tool is read-only and cannot switch the active app.',
    inputSchema: objectSchema({ kind: adKind }),
  },
  {
    name: 'sweet_dashboard_add_ad',
    description: 'Append one validated ad to the active Sweet app. Use only when the current user explicitly asks to add that exact ad. Requires UPDATE_SWEET_ADS; cannot switch app, choose an endpoint, or supply ids/deletion authority.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: adKind,
        ad: { type: 'object', additionalProperties: false, properties: adFields, required: ['description'] },
        acknowledgement,
      },
      required: ['kind', 'ad', 'acknowledgement'],
    },
  },
  {
    name: 'sweet_dashboard_edit_ad',
    description: 'Edit bounded fields on one active-app ad selected by the current id from sweet_dashboard_list_ads. Use only when the current user explicitly asks for that exact edit. Requires UPDATE_SWEET_ADS and cannot delete, reorder, switch app, or choose an endpoint.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: adKind,
        adId: { type: 'string', minLength: 1, maxLength: 128 },
        changes: { type: 'object', minProperties: 1, additionalProperties: false, properties: adFields },
        acknowledgement,
      },
      required: ['kind', 'adId', 'changes', 'acknowledgement'],
    },
  },
];

function validateEnvironment() {
  if (!/^[a-f0-9]{64}$/.test(MCP_TOKEN)) throw new Error('CORTEX_SWEET_DASHBOARD_MCP_TOKEN is required.');
  const url = new URL(MCP_URL);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('CORTEX_SWEET_DASHBOARD_MCP_URL must be a loopback HTTP URL.');
  }
  return url;
}

if (process.argv.includes('--self-test')) {
  process.stdout.write(`${JSON.stringify({
    ok: true,
    tools: TOOLS.map((tool) => tool.name),
    analyticsReadOnly: true,
    adManagement: { list: true, add: true, edit: true, delete: false, reorder: false },
    acknowledgement: 'UPDATE_SWEET_ADS',
  })}\n`);
  process.exit(0);
}

let endpoint;
try {
  endpoint = validateEnvironment();
} catch (error) {
  process.stderr.write(`[sweet-wallet-dashboard-mcp] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

const server = new Server(
  { name: 'sweet-wallet-dashboard', version: '1.1.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (!TOOLS.some((tool) => tool.name === request.params.name)) {
    return { isError: true, content: [{ type: 'text', text: 'Unsupported Sweet dashboard tool.' }] };
  }
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cortex-sweet-dashboard-token': MCP_TOKEN,
      },
      body: JSON.stringify({ tool: request.params.name, arguments: request.params.arguments || {} }),
      signal: AbortSignal.timeout(120_000),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) throw new Error(payload?.error || `Cortex returned HTTP ${response.status}.`);
    return { content: [{ type: 'text', text: JSON.stringify(payload.result, null, 2) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'Sweet dashboard request failed.' }] };
  }
});

await server.connect(new StdioServerTransport());

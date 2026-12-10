import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

process.env.APP_PRODUCT_ID ||= 'w3i';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const requiredFiles = [
  'electron/report-web-main.js',
  'electron/report-web-main.test.js',
  'lib/report-web-mcp.ts',
  'public/web3-app-icons/web3accountant.jpeg',
  'scripts/report-web-mcp/server.mjs',
];
for (const relative of requiredFiles) {
  assert(fs.statSync(path.join(root, relative)).isFile(), `Web3 Accountant integration asset is missing: ${relative}`);
}

const appstore = await import('../lib/appstore');
const product = appstore.BUNDLED_APP_STORE_PRODUCTS.find((candidate) => candidate.id === appstore.REPORT_WEB_PRODUCT_ID);
assert.equal(product?.name, 'Web3 Accountant');
assert.equal(product.kind, 'app');
assert.equal(product.status, 'available');
assert.equal(product.installer, 'native-app');
assert.equal(product.icon, '/web3-app-icons/web3accountant.jpeg');
assert.match(product.description, /public addresses, networks, and date ranges are sent/i);
assert.match(product.description, /never handles a private key/i);
assert(appstore.KNOWN_PRODUCT_IDS.has(appstore.REPORT_WEB_PRODUCT_ID));

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = (async () => new Response(JSON.stringify({ listings: [{
    id: appstore.REPORT_WEB_PRODUCT_ID,
    name: 'Remote replacement',
    kind: 'addon',
    status: 'coming_soon',
    tagline: 'remote',
    description: 'remote',
  }] }), { status: 200 })) as typeof fetch;
  const catalog = await appstore.fetchAppStoreCatalog();
  const curated = catalog.find((candidate) => candidate.id === appstore.REPORT_WEB_PRODUCT_ID);
  assert.equal(curated?.name, 'Web3 Accountant');
  assert.equal(curated?.installer, 'native-app');
} finally {
  globalThis.fetch = originalFetch;
}

const controller = read('electron/report-web-main.js');
for (const invariant of [
  "const REPORT_WEB_PARTITION = 'persist:report-web'",
  "const REPORT_WEB_APP_URL = 'https://report-web-mu.vercel.app/'",
  "const REPORT_WEB_UPSTREAM_COMMIT = '3ff254bbd26a35bd7294e69de62a5668f8e257f5'",
  'assertMainWindowSender(event)',
  'requireSubscription(getAppUrl)',
  'contextIsolation: true',
  'nodeIntegration: false',
  'sandbox: true',
  'devTools: false',
  'setPermissionRequestHandler',
  'clearStorageData()',
]) assert(controller.includes(invariant), `Web3 Accountant Electron boundary lost: ${invariant}`);
assert.doesNotMatch(controller, /preload\s*:/, 'Web3 Accountant product window gained a preload bridge.');

const preload = read('products/w3i/preload-extensions.js');
assert.match(preload, /reportWeb:\s*\{[\s\S]*report-web-status[\s\S]*report-web-install[\s\S]*report-web-open[\s\S]*report-web-uninstall/);
const electronExtensions = read('products/w3i/electron-extensions.js');
assert(electronExtensions.includes('createReportWebController(context)'));
const renderer = read('components/appstore/AppStorePanel.tsx');
const rendererAdapters = read('components/appstore/w3iNativeAppAdapters.ts');
for (const needle of [
  'REPORT_WEB_PRODUCT_ID',
  "type AppStoreSection = 'apps' | 'web3'",
  'const WEB3_APP_STORE_PRODUCT_IDS',
  'W3I_HEDGE_FUND_PRODUCT_ID',
  'matchesAppStoreSection(product, section)',
]) assert(renderer.includes(needle), `Web3 Accountant App Store renderer lost: ${needle}`);
// The Web3 / Apps switcher is rendered by the storefront toolbar with a translated accessible label.
assert(read('components/appstore/AppStoreToolbar.tsx').includes("aria-label={t('sectionsLabel')}"), 'The App Store sections switcher lost its accessible label.');
for (const needle of ["bridgeKey: 'reportWeb'", 'Open report app']) {
  assert(rendererAdapters.includes(needle), `Web3 Accountant adapter lost: ${needle}`);
}
assert.match(renderer, /WEB3_APP_STORE_PRODUCT_IDS[\s\S]*REPORT_WEB_PRODUCT_ID[\s\S]*W3I_HEDGE_FUND_PRODUCT_ID/);
assert.match(renderer, /APP_STORE_SECTIONS[\s\S]*id: 'web3'[\s\S]*id: 'apps'/);
assert(renderer.includes("useState<AppStoreSection>('web3')"), 'The App Store no longer opens on its first Web3 tab.');

const mcp = read('scripts/report-web-mcp/server.mjs');
for (const needle of [
  "name: 'web3_accountant_status'",
  "name: 'get_evm_wallet_report'",
  "name: 'get_solana_wallet_report'",
  "'/balance-mrl'",
  "'/balance-mrl-sol'",
  'MAX_UPSTREAM_BYTES',
  'MAX_RESPONSE_CHARS',
]) assert(mcp.includes(needle), `Web3 Accountant MCP lost: ${needle}`);
assert.doesNotMatch(mcp, /privateKey|seedPhrase|sendTransaction|signMessage|eth_sendTransaction|type:\s*['"]pdf['"]|type:\s*['"]csv['"]/i);

const providerWiring: Record<string, string[]> = {
  'lib/engines/claude.ts': ['reportWebMcpSpawnSpec', 'web3_accountant'],
  'lib/codex-harness-capabilities.ts': ['reportWebMcpSpawnSpec', 'reportWeb'],
  'lib/engines/local.ts': ['reportWebMcpSpawnSpec', 'reportWeb'],
  'lib/antigravity-cli-runner.ts': ['reportWebMcpSpawnSpec', 'REPORT_WEB_MCP_NAME'],
  'lib/grok-cli-runner.ts': ['reportWebMcpSpawnSpec', 'mcp_servers.web3_accountant'],
  'lib/kimi-cli-runner.ts': ['reportWebMcpSpawnSpec', 'web3_accountant'],
  'lib/engines/codex-app-server.ts': ['codexReportWebMcpArgs', 'reportWeb: options.reportWeb'],
};
for (const [file, needles] of Object.entries(providerWiring)) {
  const source = read(file);
  for (const needle of needles) assert(source.includes(needle), `${file} lost ${needle}`);
}

const fixture = http.createServer((request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1');
  response.setHeader('Content-Type', 'application/json');
  if (request.method !== 'GET' || !['/balance-mrl', '/balance-mrl-sol'].includes(url.pathname)) {
    response.statusCode = 404;
    response.end(JSON.stringify({ error: 'not found' }));
    return;
  }
  const expectedAddress = url.pathname === '/balance-mrl'
    ? '0x0000000000000000000000000000000000000001'
    : '11111111111111111111111111111111';
  assert.equal(url.searchParams.get('address'), expectedAddress);
  assert.equal(url.searchParams.get('fromDate'), '2024-01-01');
  assert.equal(url.searchParams.get('toDate'), '2024-01-31');
  assert.equal(url.searchParams.get('type'), 'json');
  if (url.pathname === '/balance-mrl') assert.equal(url.searchParams.get('chain'), '0x1');
  if (url.pathname === '/balance-mrl-sol') {
    assert.equal(url.searchParams.get('network'), 'mainnet');
    assert.equal(url.searchParams.get('includeHistory'), 'true');
  }
  response.end(JSON.stringify({
    address: expectedAddress,
    result: {
      bankReport: {
        meta: {
          address: expectedAddress,
          chain: url.pathname === '/balance-mrl' ? '0x1' : 'sol',
          timezone: 'UTC',
          startDate: '2024-01-01',
          endDate: '2024-01-31',
          generatedAt: '2024-02-01T00:00:00.000Z',
          notes: ['fixture'],
        },
        byMonth: {
          '2024-01': {
            activity: 'activity',
            activityDays: 2,
            movement: { native: { symbol: 'COIN', contract: null, decimals: 18, in: '2', out: '1', net: '1' } },
            fees: { symbol: 'COIN', decimals: 18, total: '0.01' },
            eom: {
              date: '2024-01-31',
              balances: { native: { symbol: 'COIN', contract: null, decimals: 18, balance: '1' } },
              prices: { native: { usd: 100, source: 'fixture' } },
              value: { usd: 100, pricedTokenCount: 1, totalTokenCount: 1, missingTokens: [] },
            },
          },
        },
      },
      history: [{ transaction_hash: '0xabc', block_timestamp: '2024-01-10T00:00:00.000Z' }],
    },
  }));
});
await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve));
const address = fixture.address() as AddressInfo;
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'scripts', 'report-web-mcp', 'server.mjs')],
  env: {
    ...process.env,
    CORTEX_REPORT_WEB_BASE_URL: `http://127.0.0.1:${address.port}`,
  } as Record<string, string>,
});
const client = new Client({ name: 'report-web-verifier', version: '1.0.0' });
try {
  await client.connect(transport);
  const listed = await client.listTools();
  assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
    'get_evm_wallet_report',
    'get_solana_wallet_report',
    'web3_accountant_status',
  ]);

  const status = JSON.parse(textOf((await client.callTool({ name: 'web3_accountant_status', arguments: {} })).content));
  assert.match(status.authority, /read-only/);
  assert.match(status.authority, /no private key/);

  const evm = JSON.parse(textOf((await client.callTool({
    name: 'get_evm_wallet_report',
    arguments: {
      address: '0x0000000000000000000000000000000000000001',
      chain: 'ethereum',
      fromDate: '2024-01-01',
      toDate: '2024-01-31',
      transactionLimit: 1,
    },
  })).content));
  assert.equal(evm.network, 'ethereum');
  assert.equal(evm.report.months.length, 1);
  assert.equal(evm.report.transactions.length, 1);

  const solana = JSON.parse(textOf((await client.callTool({
    name: 'get_solana_wallet_report',
    arguments: {
      address: '11111111111111111111111111111111',
      fromDate: '2024-01-01',
      toDate: '2024-01-31',
      transactionLimit: 1,
    },
  })).content));
  assert.equal(solana.network, 'solana-mainnet');

  const rejected = await client.callTool({
    name: 'get_evm_wallet_report',
    arguments: {
      address: 'not-a-wallet',
      chain: 'ethereum',
      fromDate: '2024-01-01',
      toDate: '2024-01-31',
      url: 'https://example.com',
    },
  });
  assert.equal(rejected.isError, true);
} finally {
  await client.close().catch(() => {});
  await new Promise<void>((resolve) => fixture.close(() => resolve()));
}

console.log('Web3 Accountant App Store verification passed');

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return '{}';
  return content.find((item: { type?: string; text?: string }) => item?.type === 'text')?.text || '{}';
}

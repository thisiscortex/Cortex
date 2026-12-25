import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.APP_PRODUCT_ID ||= 'w3i';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const required = [
  'app/sweet-wallet-dashboard/page.tsx',
  'app/sweet-wallet-dashboard/SweetWalletDashboardClient.tsx',
  'app/sweet-wallet-dashboard/SweetSignInCard.tsx',
  'app/sweet-wallet-dashboard/useSweetAuthSync.ts',
  'app/sweet-wallet-dashboard/invite/InviteFriendDialog.tsx',
  'app/sweet-wallet-dashboard/invite/invite-friend.module.css',
  'app/sweet-wallet-dashboard/ProfitWalletManager.tsx',
  'app/sweet-wallet-dashboard/ads-settings/AdsSettingsManager.tsx',
  'app/sweet-wallet-dashboard/ads-settings/AdsSettingsCollection.tsx',
  'app/sweet-wallet-dashboard/ads-settings/AdSettingsDialog.tsx',
  'app/sweet-wallet-dashboard/ads-settings/ads-settings.module.css',
  'app/sweet-wallet-dashboard/ads-settings/types.ts',
  'app/sweet-wallet-dashboard/sweet-wallet-dashboard.module.css',
  'app/api/appstore/sweet-wallet-dashboard/config/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/app/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/data/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/mcp/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/profit-wallets/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/ads/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/status/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/start/google/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/callback/google/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/start/apple/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/callback/apple/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/logout/route.ts',
  'app/api/appstore/sweet-wallet-dashboard/auth/cancel/route.ts',
  'lib/sweet-wallet-dashboard/config.ts',
  'lib/sweet-wallet-dashboard/client.ts',
  'lib/sweet-wallet-dashboard/client.test.ts',
  'lib/sweet-wallet-dashboard/mcp-ads.ts',
  'lib/sweet-wallet-dashboard/mcp-ads.test.ts',
  'lib/sweet-wallet-dashboard/auth.ts',
  'lib/sweet-wallet-dashboard/auth-types.ts',
  'lib/sweet-wallet-dashboard/auth-http.ts',
  'lib/sweet-wallet-dashboard-mcp.ts',
  'scripts/sweet-wallet-dashboard-mcp/server.mjs',
  'electron/sweet-wallet-dashboard-main.js',
  'electron/sweet-wallet-dashboard-main.test.js',
  'public/web3-app-icons/sweetwallet.jpeg',
  'public/web3-app-icons/sweet-dashboard-sweet.png',
  'public/web3-app-icons/sweet-dashboard-donut.png',
  'public/web3-app-icons/sweet-dashboard-dopamine.png',
  'public/web3-app-icons/sweet-dashboard-make.png',
];
for (const relative of required) assert(fs.statSync(path.join(root, relative)).isFile(), `Missing ${relative}`);
const mobileBranchIconHashes: Record<string, string> = {
  'public/web3-app-icons/sweet-dashboard-sweet.png': '9c814d6936fef607ed234c41a968995ea08d63f2dfa1f659544ecdae08961e5b',
  'public/web3-app-icons/sweet-dashboard-donut.png': 'c65a55ab4a137b07012c6352621f3bc78042612ed91d6e3eb97defc00982e766',
  'public/web3-app-icons/sweet-dashboard-dopamine.png': 'f2d7495788c2cf95ef0629e6d894a2858bd9088752017fd91a3c062554316e4a',
  'public/web3-app-icons/sweet-dashboard-make.png': '9c581a48da276a4d0905aee3497a47fa1b3db4ea0de9d4cbdd6badcfb211708a',
};
for (const [relative, expected] of Object.entries(mobileBranchIconHashes)) {
  const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, relative))).digest('hex');
  assert.equal(actual, expected, `Sweet mobile branch icon drifted: ${relative}`);
}
assert.match(read('.gitignore'), /^\/sweet-wallet-dashboard\/$/m, 'Dashboard credentials must remain untracked.');

const catalog = read('products/w3i/extensions.ts');
assert.match(catalog, /SWEET_WALLET_DASHBOARD_PRODUCT_ID = 'sweet-wallet-dashboard'/);
// Sweet is a free W3I core feature: no App Store listing, install, or Whop gate.
const storeListings = catalog.slice(catalog.indexOf('W3I_APP_STORE_PRODUCTS: readonly StoreProduct[]'), catalog.indexOf('export const W3I_PRODUCT_EXTENSIONS'));
assert(storeListings.length > 0, 'W3I App Store listings block moved.');
assert.doesNotMatch(storeListings, /SWEET_WALLET_DASHBOARD_PRODUCT_ID/, 'Sweet must not be an App Store listing.');
assert.match(catalog, /navigationEntries: \[\s*\{ id: SWEET_WALLET_DASHBOARD_PRODUCT_ID, label: 'Web3Intelligence Earning Dashboard'/, 'Web3Intelligence Earning Dashboard must stay a W3I sidebar entry.');
for (const relative of ['components/appstore/AppStorePanel.tsx', 'components/appstore/w3iNativeAppAdapters.ts']) {
  assert.doesNotMatch(read(relative), /SWEET_WALLET_DASHBOARD_PRODUCT_ID|sweetWalletDashboard/, `${relative} still lists Sweet in the App Store.`);
}
const sweetMcpSpec = read('lib/sweet-wallet-dashboard-mcp.ts');
assert.match(sweetMcpSpec, /ACTIVE_PRODUCT_ID !== 'w3i'/, 'Sweet MCP must attach to every W3I session.');
assert.doesNotMatch(sweetMcpSpec, /installedProducts/, 'Sweet MCP must not depend on an install flag.');
for (const engine of ['lib/engines/claude.ts', 'lib/engines/local.ts', 'lib/codex-harness-capabilities.ts', 'lib/grok-cli-runner.ts', 'lib/kimi-cli-runner.ts', 'lib/antigravity-cli-runner.ts']) {
  assert.doesNotMatch(read(engine), /installedProducts\[SWEET_WALLET_DASHBOARD_PRODUCT_ID\]/, `${engine} still gates Sweet MCP on an install flag.`);
}

const dashboardUi = read('app/sweet-wallet-dashboard/SweetWalletDashboardClient.tsx');
const signInUi = read('app/sweet-wallet-dashboard/SweetSignInCard.tsx') + read('app/sweet-wallet-dashboard/RpcSettingsDialog.tsx') + read('lib/sweet-wallet-dashboard/auth-types.ts');
for (const control of [
  'Continue with Google', 'Continue with Apple', 'waiting_for_browser',
  '/auth/logout', 'explainUnavailableProvider', 'RPC overrides',
  'AlchemyConnectCard', 'RpcSettingsDialog', 'Save RPC overrides',
  "id: 'sweet', label: 'Sweet', icon: '/web3-app-icons/sweet-dashboard-sweet.png'",
  "id: 'sweet_donut', label: 'Donut', icon: '/web3-app-icons/sweet-dashboard-donut.png'",
  "id: 'sweet_dopamine', label: 'Dopamine', icon: '/web3-app-icons/sweet-dashboard-dopamine.png'",
  "id: 'sweet_make', label: 'Make', icon: '/web3-app-icons/sweet-dashboard-make.png'",
  '<h1>Web3Intelligence Earning Dashboard</h1>', 'Invite Friend', 'InviteFriendDialog',
  'styles.appIcon', 'app.icon', "aria-label=\"Sweet application\"",
  "fetch('/api/appstore/sweet-wallet-dashboard/app'",
  'ProfitWalletManager', 'Funds stay read-only.',
  'AdsSettingsManager',
]) assert((dashboardUi + signInUi).includes(control), `Dashboard sign-in UI lost ${control}`);
assert.doesNotMatch(dashboardUi, /id: 'sweet_hyper', label: 'Hyper'/);
const inviteUi = read('app/sweet-wallet-dashboard/invite/InviteFriendDialog.tsx');
const inviteLinkLib = read('lib/sweet-wallet-dashboard/invite-link.ts');
for (const contract of ["'https://sweetwallet.app/share'", "link.searchParams.set('referralCode', referralCode)"]) {
  assert(inviteLinkLib.includes(contract), `Invite link builder lost ${contract}`);
}
for (const contract of ['sweetInviteLink(referralCode)', 'QRCode.toDataURL(inviteLink', 'navigator.clipboard.writeText(inviteLink)']) {
  assert(inviteUi.includes(contract), `Invite Friend lost ${contract}`);
}
assert.match(read('app/api/appstore/sweet-wallet-dashboard/app/route.ts'), /SELECTABLE_SWEET_WALLET_APPS\.includes/);
assert.match(read('lib/sweet-wallet-dashboard/auth.ts'), /!SELECTABLE_SWEET_WALLET_APPS\.includes\(app\)/);
assert.doesNotMatch(dashboardUi, /APP_MONOGRAMS|styles\.appMonogram/);
assert.doesNotMatch(dashboardUi, /appleButton}`} disabled/);
for (const removedControl of [
  'GraphQL endpoint', 'Access token', 'Refresh token', 'Primary EVM fee address',
  'Primary Solana fee address', 'Additional accounts', 'Use an existing Sweet token',
]) assert(!dashboardUi.includes(removedControl), `Dashboard configuration still exposes ${removedControl}`);
assert.doesNotMatch(dashboardUi, /<select[^>]*value=\{draft\.app/);
const profitWalletUi = read('app/sweet-wallet-dashboard/ProfitWalletManager.tsx');
for (const interaction of [
  "useState<ProfitWalletField | null>(null)", 'styles.profitWalletValue',
  "beginEditing('evmAddress')", "beginEditing('solAddress')", "beginEditing('suiAddress')",
  'ref={evmInputRef}', 'ref={solInputRef}', 'ref={suiInputRef}',
  "editingField === 'evmAddress' ? 'Done' : 'Edit'",
]) assert(profitWalletUi.includes(interaction), `Profit wallet editor lost ${interaction}`);
const dashboardCss = read('app/sweet-wallet-dashboard/sweet-wallet-dashboard.module.css');
for (const scrollBoundary of ['height: 100%;', 'min-height: 0;', 'overflow-y: auto;', 'overscroll-behavior-y: contain;']) {
  assert(dashboardCss.includes(scrollBoundary), `Dashboard scroll container lost ${scrollBoundary}`);
}
const adsManager = read('app/sweet-wallet-dashboard/ads-settings/AdsSettingsManager.tsx');
for (const contract of [
  "'/api/appstore/sweet-wallet-dashboard/ads'", 'kind="wallet"', 'kind="explorer"',
  'Wallet Ads', 'Explorer Ads', 'serialize(kind, current)',
]) assert(adsManager.includes(contract), `Advertising settings manager lost ${contract}`);
const adsCollection = read('app/sweet-wallet-dashboard/ads-settings/AdsSettingsCollection.tsx');
for (const interaction of ['+ Add ad', 'Save ${title}', 'Move ${title} ad up', 'Move ${title} ad down', 'Delete']) {
  assert(adsCollection.includes(interaction), `Advertising settings collection lost ${interaction}`);
}
for (const profitStyle of ['.profitWalletFieldHead', '.profitWalletEdit', '.profitWalletValue']) {
  assert(dashboardCss.includes(profitStyle), `Profit wallet editor lost ${profitStyle}`);
}

const auth = read('lib/sweet-wallet-dashboard/auth.ts');
for (const boundary of [
  'CORTEX_SWEET_GOOGLE_RELAY_URL', "'/auth/cortex/google'",
  "relay.searchParams.set('callback_port'",
  "relay.searchParams.set('state'", "relay.searchParams.set('nonce'",
  "relay.searchParams.set('public_key'", "crypto.generateKeyPairSync('rsa'",
  "relay.searchParams.set('app', launch.app)",
  "algorithm !== 'RSA-OAEP-256+A256GCM'", 'crypto.privateDecrypt',
  "crypto.createDecipheriv('aes-256-gcm'", 'crypto.timingSafeEqual',
  "authority = port === 80 ? '127.0.0.1'", 'verifySweetRelayIdentity(tokens, session.app)', 'clearSweetWalletDashboardSession()',
]) assert(auth.includes(boundary), `Dashboard auth lost ${boundary}`);
assert.doesNotMatch(auth, /CORTEX_SWEET_GOOGLE_DESKTOP|client_secret|oauth2\.googleapis\.com|SocialLoginDto/);
assert.doesNotMatch(auth, /searchParams\.set\('return_uri'/);
const callbackRoute = read('lib/sweet-wallet-dashboard/auth-http.ts');
for (const boundary of ["default-src 'none'", "frame-ancestors 'none'", "'cache-control': 'no-store'", 'escapeHtml']) {
  assert(callbackRoute.includes(boundary), `Dashboard callback lost ${boundary}`);
}

const client = read('lib/sweet-wallet-dashboard/client.ts');
for (const contract of [
  'DashboardQuery', 'getTotalEarning', 'getTotalReferrals', 'getTotalFeesBySymbol',
  'getTotalAdViews', 'getTotalAdClicks', 'getTotalTransactionReceiveFee',
  'getTotalFeesByNetworkType', 'getLatestSwapTransactionByReferrer',
  'api.relay.link', 'tokens.uniswap.org', 'static.optimism.io',
  'tokens.pancakeswap.finance', 'https://api.paraswap.io', '/fiat/prices/',
  '0x00700052c0608F670705380a4900e0a8080010CC',
  'REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3', 'lite-api.jup.ag',
  'stats-api.dln.trade', 'api-ui.hyperliquid.xyz', "claimEnabled: false",
  'candidate_not_onchain_verified',
  'switchSweetDashboardApp', 'SWEET_APP_SWITCH_FAILED',
  'UpsertSweetProfitWallets', 'updateSweetProfitWallets', 'normalizeSweetProfitWallets',
  'SweetDashboardAdsSettings', 'UpsertSweetDashboardWalletAds', 'UpsertSweetDashboardExplorerAds',
  'fetchSweetAdsSettings', 'updateSweetAdsSettings', 'normalizeSweetAdCollection',
]) assert(client.includes(contract), `Dashboard client lost ${contract}`);
assert.doesNotMatch(client, /new\s+Wallet\s*\(|privateKey\s*:|signTransaction\s*\(|sendTransaction\s*\(|batchWithdraw/);

const profitWalletRoute = read('app/api/appstore/sweet-wallet-dashboard/profit-wallets/route.ts');
for (const boundary of [
  "const RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer'",
  "new Set(['evmAddress', 'solAddress', 'suiAddress'])",
  'fetchSweetProfitWallets', 'updateSweetProfitWallets',
]) assert(profitWalletRoute.includes(boundary), `Profit wallet route lost ${boundary}`);
assert(profitWalletRoute.indexOf('if (!authorized(request))') < profitWalletRoute.indexOf('await request.json()'), 'Profit wallet route must authenticate before parsing PUT JSON.');
assert.doesNotMatch(profitWalletRoute, /sweetWalletDashboardMcpToken|accessToken|refreshToken|graphqlEndpoint/);

const adsRoute = read('app/api/appstore/sweet-wallet-dashboard/ads/route.ts');
for (const boundary of [
  "const RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer'",
  "const BODY_FIELDS = new Set(['kind', 'ads'])",
  'fetchSweetAdsSettings', 'updateSweetAdsSettings',
]) assert(adsRoute.includes(boundary), `Advertising settings route lost ${boundary}`);
assert(adsRoute.indexOf('if (!authorized(request))') < adsRoute.indexOf('await request.json()'), 'Advertising settings route must authenticate before parsing PUT JSON.');
assert.doesNotMatch(adsRoute, /sweetWalletDashboardMcpToken|accessToken|refreshToken|graphqlEndpoint/);

const dataRoute = read('app/api/appstore/sweet-wallet-dashboard/data/route.ts');
for (const view of ['status', 'summary', 'providers', 'leverage', 'allocations', 'transactions']) {
  assert(dataRoute.includes(`'${view}'`), `Data route lost ${view}`);
}
const mcpRoute = read('app/api/appstore/sweet-wallet-dashboard/mcp/route.ts');
assert(mcpRoute.indexOf('if (!authorized(request))') < mcpRoute.indexOf('await request.json()'), 'MCP route must authenticate before parsing JSON.');
for (const boundary of ['sweet_dashboard_list_ads', 'sweet_dashboard_add_ad', 'sweet_dashboard_edit_ad', 'sweetAdsMcpController']) {
  assert(mcpRoute.includes(boundary), `MCP route lost ${boundary}`);
}
assert.match(mcpRoute, /sweet_dashboard_referral_link: 'referral'/, 'MCP route must map the referral link tool.');
assert.match(mcpRoute, /BODY_FIELDS = new Set\(\['tool', 'arguments'\]\)/);

const mcp = read('scripts/sweet-wallet-dashboard-mcp/server.mjs');
const tools = [
  'sweet_dashboard_status', 'sweet_dashboard_open', 'sweet_dashboard_sign_in', 'sweet_dashboard_summary', 'sweet_dashboard_provider_fees',
  'sweet_dashboard_leverage_referral', 'sweet_dashboard_referral_link', 'sweet_dashboard_fee_allocations',
  'sweet_dashboard_swap_transactions', 'sweet_dashboard_list_ads',
  'sweet_dashboard_add_ad', 'sweet_dashboard_edit_ad',
];
for (const tool of tools) assert(mcp.includes(tool), `MCP server lost ${tool}`);
assert.match(mcp, /UPDATE_SWEET_ADS/);
assert.match(mcp, /delete: false, reorder: false/);
assert.doesNotMatch(mcp, /claim_rewards|claim_fees|sign_message|send_transaction|create_referral_code/);
assert.doesNotMatch(mcp, /sweet_dashboard_delete_ad|sweet_dashboard_reorder_ads/);

const providerWiring: Record<string, string[]> = {
  'lib/engines/claude.ts': ['sweetWalletDashboardMcpSpawnSpec', 'sweet_wallet_dashboard'],
  'lib/codex-harness-capabilities.ts': ['sweetWalletDashboardMcpSpawnSpec', 'sweetWalletDashboard'],
  'lib/engines/local.ts': ['sweetWalletDashboardMcpSpawnSpec', 'sweetWalletDashboard'],
  'lib/antigravity-cli-runner.ts': ['sweetWalletDashboardMcpSpawnSpec', 'SWEET_WALLET_DASHBOARD_MCP_NAME'],
  'lib/grok-cli-runner.ts': ['sweetWalletDashboardMcpSpawnSpec', 'SWEET_WALLET_DASHBOARD_TABLE'],
  'lib/kimi-cli-runner.ts': ['sweetWalletDashboardMcpSpawnSpec', 'sweet_wallet_dashboard'],
  'lib/engines/codex-app-server.ts': ['codexSweetWalletDashboardMcpArgs', 'sweetWalletDashboard: options.sweetWalletDashboard'],
};
for (const [file, needles] of Object.entries(providerWiring)) {
  const source = read(file);
  for (const needle of needles) assert(source.includes(needle), `${file} lost ${needle}`);
}

const surfaceContext = read('lib/surface-context.ts');
assert.match(surfaceContext, /surface === 'sweet-onboarding'\) return SWEET_ONBOARDING_SURFACE_BLOCK/, 'Voice onboarding must give executor turns the Sweet context.');
for (const tool of ['sweet_dashboard_sign_in', 'sweet_dashboard_status', 'sweet_dashboard_open', 'sweet_dashboard_summary', 'sweet_dashboard_list_ads']) {
  assert(surfaceContext.includes(tool), `Sweet onboarding surface context lost ${tool}`);
}
assert.match(read('components/sweet-onboarding/useSweetOnboarding.tsx'), /surface: 'sweet-onboarding'/, 'Jarvis onboarding must start its call on the Sweet surface.');
const electron = read('electron/sweet-wallet-dashboard-main.js');
for (const boundary of [
  "const SWEET_WALLET_DASHBOARD_PARTITION = 'persist:sweet-wallet-dashboard'",
  "const SWEET_WALLET_DASHBOARD_RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer'",
  "const SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE = 'renderer-token'",
  'assertMainWindowSender(event)', 'contextIsolation: true', 'nodeIntegration: false',
  'sandbox: true', 'setPermissionRequestHandler', "new URL('/sweet-wallet-dashboard'",
  'isolatedSession.cookies.set', "'/api/appstore/sweet-wallet-dashboard/profit-wallets'",
  "'/api/appstore/sweet-wallet-dashboard/ads'", 'path: cookiePath',
  'httpOnly: true', "sameSite: 'strict'", 'clearStorageData()', 'fs.rmSync(productStateDir',
]) assert(electron.includes(boundary), `Electron boundary lost ${boundary}`);
assert.doesNotMatch(electron, /requireActiveAppStoreSubscription|requireSubscription|sweet-wallet-dashboard-install/, 'Sweet must open without a subscription or install receipt.');
assert.match(electron, /sweet-wallet-dashboard-reset/, 'Sweet must keep a reset that erases private state.');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-sweet-dashboard-'));
process.env.CORTEX_PROJECT_DIR = temp;
const previousGoogleRelayUrl = process.env.CORTEX_SWEET_GOOGLE_RELAY_URL;
process.env.CORTEX_SWEET_GOOGLE_RELAY_URL = 'https://relay.sweetwallet.app/auth/cortex/google';
// Managed RPC URLs exist only with a key: there is no bundled one.
process.env.CORTEX_SWEET_ALCHEMY_API_KEY = 'verify_only_not_a_real_key';
try {
  const stateDir = path.join(temp, 'sweet-wallet-dashboard');
  const configPath = path.join(stateDir, 'config.json');
  const authPath = path.join(stateDir, 'auth.json');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(configPath, `${JSON.stringify({
    schemaVersion: 1,
    graphqlEndpoint: 'https://legacy.example/graphql',
    accessToken: 'access-secret',
    refreshToken: 'refresh-secret',
    app: 'sweet_donut',
    evmAddress: '0x0000000000000000000000000000000000000001',
    solAddress: '11111111111111111111111111111111',
    solanaRpcUrl: 'https://api.mainnet-beta.solana.com',
    evmRpcUrls: {
      '1': 'https://cloudflare-eth.com',
      '137': 'https://custom-polygon.example/rpc',
    },
    accounts: [{ id: 'secondary', name: 'Secondary', evmAddress: '0x0000000000000000000000000000000000000002' }],
    updatedAt: '2026-01-01T00:00:00.000Z',
  }, null, 2)}\n`, { mode: 0o600 });
  const configModule = await import(`../lib/sweet-wallet-dashboard/config.ts?verify=${Date.now()}`);
  const runtimeConfig = configModule.loadSweetWalletDashboardConfig();
  assert.equal(runtimeConfig.schemaVersion, 2);
  assert.equal(runtimeConfig.graphqlEndpoint, configModule.DEFAULT_SWEET_GRAPHQL_ENDPOINT);
  assert.equal(runtimeConfig.app, 'sweet_donut');
  assert.equal(runtimeConfig.accessToken, 'access-secret');
  assert.equal(runtimeConfig.refreshToken, 'refresh-secret');
  assert.equal(runtimeConfig.evmAddress, '');
  assert.equal(runtimeConfig.solAddress, '');
  assert.deepEqual(runtimeConfig.accounts, []);
  assert.match(runtimeConfig.solanaRpcUrl, /^https:\/\/solana-mainnet\.g\.alchemy\.com\/v2\//);
  for (const chainId of ['1', '10', '56', '137', '8453', '42161', '43114']) {
    assert(runtimeConfig.evmRpcUrls[chainId], `Managed RPC is missing chain ${chainId}`);
  }
  assert.equal(runtimeConfig.evmRpcUrls['137'], 'https://custom-polygon.example/rpc');
  const redacted = configModule.redactSweetWalletDashboardConfig();
  assert.equal(redacted.configured, true);
  for (const removedField of ['graphqlEndpoint', 'app', 'accessToken', 'refreshToken', 'evmAddress', 'solAddress', 'accounts']) {
    assert.equal(removedField in redacted, false, `Redacted configuration leaked ${removedField}`);
  }
  assert.equal(redacted.solanaRpcUrl, '');
  assert.deepEqual(redacted.evmRpcUrls, { '137': 'https://custom-polygon.example/rpc' });
  assert.equal(redacted.security.managedRpcCredentialsExposed, false);
  assert.equal(redacted.security.profitWalletSettingsWritable, true);
  assert.doesNotMatch(JSON.stringify(redacted), /\.g\.alchemy\.com\/v2\//);
  const storedRpc = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
  assert.equal(storedRpc.schemaVersion, 2);
  assert.deepEqual(Object.keys(storedRpc).sort(), ['evmRpcUrls', 'schemaVersion', 'solanaRpcUrl', 'updatedAt']);
  const storedAuth = JSON.parse(fs.readFileSync(authPath, 'utf8')) as Record<string, unknown>;
  assert.deepEqual(Object.keys(storedAuth).sort(), ['accessToken', 'app', 'refreshToken', 'schemaVersion', 'updatedAt']);
  assert.equal(storedAuth.app, 'sweet_donut');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.dirname(configPath)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(configPath).mode & 0o777, 0o600);
    assert.equal(fs.statSync(authPath).mode & 0o777, 0o600);
  }
  assert.throws(() => configModule.normalizeSweetWalletDashboardRpcConfig({ graphqlEndpoint: 'https://example.com/graphql' }), /not supported/);
  assert.throws(() => configModule.normalizeSweetWalletDashboardRpcConfig({ accessToken: 'secret' }), /not supported/);
  assert.throws(() => configModule.normalizeSweetWalletDashboardRpcConfig({ solanaRpcUrl: 'http://example.com' }), /HTTPS/);
  configModule.saveSweetWalletDashboardRpcConfig({
    solanaRpcUrl: 'https://custom-solana.example/rpc',
    evmRpcUrls: { '1': 'https://custom-ethereum.example/rpc' },
  });
  const authModule = await import(`../lib/sweet-wallet-dashboard/auth.ts?verify=${Date.now()}`);
  const rendererToken = configModule.sweetWalletDashboardRendererToken();
  const mcpToken = configModule.sweetWalletDashboardMcpToken();
  assert.match(rendererToken, /^[a-f0-9]{64}$/);
  assert.match(mcpToken, /^[a-f0-9]{64}$/);
  assert.notEqual(rendererToken, mcpToken);
  for (const tokenFile of ['renderer-token', 'mcp-token']) {
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(stateDir, tokenFile)).mode & 0o777, 0o600);
  }
  const authStatus = authModule.sweetWalletDashboardAuthStatus('http://localhost:34567');
  assert.equal(authStatus.state, 'signed_in');
  assert.equal(authStatus.app, 'sweet_donut');
  const signedOut = authModule.signOutSweetWalletDashboard();
  assert.equal(signedOut.configured, false);
  assert.equal(signedOut.solanaRpcUrl, 'https://custom-solana.example/rpc');
  assert.deepEqual(signedOut.evmRpcUrls, { '1': 'https://custom-ethereum.example/rpc' });
  assert.equal(fs.existsSync(authPath), false);
  assert.equal(fs.existsSync(configPath), true);
  const launch = authModule.sweetWalletDashboardAuthStatus('http://localhost:34567', 'sweet_make');
  assert.equal(launch.app, 'sweet_make');
  assert.equal(launch.providers.google.available, true);
  assert.equal(launch.providers.apple.available, false);
  const ticket = new URL(launch.providers.google.startPath!, 'http://localhost:34567').searchParams.get('ticket');
  assert(ticket);
  const authorize = new URL(authModule.beginSweetWalletGoogleSignIn(ticket!));
  assert.equal(authorize.origin, 'https://relay.sweetwallet.app');
  assert.equal(authorize.pathname, '/auth/cortex/google');
  assert.equal(authorize.searchParams.get('callback_port'), '34567');
  assert.equal(authorize.searchParams.get('return_uri'), null);
  const state = authorize.searchParams.get('state');
  const nonce = authorize.searchParams.get('nonce');
  const publicKey = authorize.searchParams.get('public_key');
  assert(state);
  assert(nonce);
  assert(publicKey);
  assert.match(authorize.searchParams.get('device_id') || '', /^[0-9a-f-]{36}$/i);
  assert.equal(authorize.searchParams.get('app'), 'sweet_make');
  assert.equal(authModule.sweetWalletDashboardAuthStatus('http://localhost:34567').state, 'waiting_for_browser');
  assert.throws(() => authModule.beginSweetWalletGoogleSignIn(ticket!), /invalid or expired/);
  const authSessionPath = path.join(temp, 'sweet-wallet-dashboard', 'auth-session.json');
  assert.equal(JSON.parse(fs.readFileSync(authSessionPath, 'utf8')).app, 'sweet_make');
  if (process.platform !== 'win32') assert.equal(fs.statSync(authSessionPath).mode & 0o777, 0o600);

  const relayKey = crypto.randomBytes(32);
  const relayIv = crypto.randomBytes(12);
  const relayCipher = crypto.createCipheriv('aes-256-gcm', relayKey, relayIv);
  const relayPlaintext = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    state,
    accessToken: 'relay-access-secret',
    refreshToken: 'relay-refresh-secret',
    expiresIn: 3_600,
    issuedAt: Date.now(),
    expiresAt: Date.now() + 120_000,
  }));
  const relayCiphertext = Buffer.concat([relayCipher.update(relayPlaintext), relayCipher.final()]);
  const relayEnvelope = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    algorithm: 'RSA-OAEP-256+A256GCM',
    wrappedKey: crypto.publicEncrypt({
      key: crypto.createPublicKey({ key: Buffer.from(publicKey!, 'base64url'), format: 'der', type: 'spki' }),
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    }, relayKey).toString('base64url'),
    iv: relayIv.toString('base64url'),
    tag: relayCipher.getAuthTag().toString('base64url'),
    ciphertext: relayCiphertext.toString('base64url'),
  })).toString('base64url');
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: {
      me: { id: 'sweet-user', email: 'sweet@example.com', referralCode: 'SWEET' },
      referralSettings: { referralSwap: {} },
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    await authModule.completeSweetWalletGoogleSignIn({ relay: relayEnvelope, state });
  } finally {
    globalThis.fetch = previousFetch;
  }
  const completed = authModule.sweetWalletDashboardAuthStatus('http://localhost:34567');
  assert.equal(completed.state, 'signed_in');
  assert.equal(completed.signedIn, true);
  assert.equal(completed.app, 'sweet_make');
  assert.equal(fs.existsSync(authSessionPath), false);
  assert.equal(fs.existsSync(authPath), true);
  assert.equal(fs.existsSync(configPath), true);
  const clientModule = await import(`../lib/sweet-wallet-dashboard/client.ts?verify=${Date.now()}`);
  let savedProfitWalletInput: Record<string, unknown> = {};
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}')) as { query?: string; variables?: { input?: Record<string, unknown> } };
    if (body.query?.includes('mutation RefreshToken')) {
      return new Response(JSON.stringify({
        data: { refreshToken: { accessToken: 'hyper-access-secret', refreshToken: 'hyper-refresh-secret' } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (body.query?.includes('mutation UpsertSweetProfitWallets')) {
      savedProfitWalletInput = body.variables?.input || {};
      return new Response(JSON.stringify({
        data: {
          upsertReferralSwap: {
            paraswapRefPublicKey: savedProfitWalletInput.paraswapRefPublicKey,
            jupiterRefPublicKey: savedProfitWalletInput.jupiterRefPublicKey,
            suiRefPublicKey: savedProfitWalletInput.suiRefPublicKey,
          },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      data: {
        me: { id: 'sweet-user', email: 'sweet@example.com', referralCode: 'SWEET' },
        referralSettings: { referralSwap: { whopHandler: 'sweet-creator' } },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const switched = await clientModule.switchSweetDashboardApp('sweet_hyper');
    assert.equal(switched.app, 'sweet_hyper');
    assert.equal(configModule.loadSweetWalletDashboardSession()?.app, 'sweet_hyper');
    assert.equal((await clientModule.getSweetDashboardView('status', {})).app, 'sweet_hyper');
    assert.throws(() => configModule.normalizeSweetWalletApp('unknown'), /Unsupported/);
    const suiAddress = `0x${'2'.repeat(64)}`;
    const updatedProfitWallets = await clientModule.updateSweetProfitWallets({
      evmAddress: '0x0000000000000000000000000000000000000001',
      solAddress: '11111111111111111111111111111111',
      suiAddress,
    });
    assert.equal(updatedProfitWallets.app, 'sweet_hyper');
    assert.equal(updatedProfitWallets.wallets.evmAddress, '0x0000000000000000000000000000000000000001');
    assert.equal(updatedProfitWallets.wallets.solAddress, '11111111111111111111111111111111');
    assert.equal(updatedProfitWallets.wallets.suiAddress, suiAddress);
    assert.equal(savedProfitWalletInput.whopHandler, 'sweet-creator');
    assert.throws(() => clientModule.normalizeSweetProfitWallets({ evmAddress: 'not-an-address' }), /valid EVM/);
  } finally {
    globalThis.fetch = previousFetch;
  }
  authModule.signOutSweetWalletDashboard();
  assert.equal(fs.existsSync(authPath), false);
  assert.equal(fs.existsSync(configPath), true);
  assert.throws(() => authModule.sweetWalletDashboardAuthStatus('https://example.com'), /loopback/);
} finally {
  if (previousGoogleRelayUrl === undefined) delete process.env.CORTEX_SWEET_GOOGLE_RELAY_URL;
  else process.env.CORTEX_SWEET_GOOGLE_RELAY_URL = previousGoogleRelayUrl;
  fs.rmSync(temp, { recursive: true, force: true });
}

const selfTest = spawnSync(process.execPath, ['scripts/sweet-wallet-dashboard-mcp/server.mjs', '--self-test'], {
  cwd: root,
  encoding: 'utf8',
  env: {
    ...process.env,
    CORTEX_SWEET_DASHBOARD_MCP_URL: 'http://127.0.0.1:3000/api/appstore/sweet-wallet-dashboard/mcp',
    CORTEX_SWEET_DASHBOARD_MCP_TOKEN: 'a'.repeat(64),
  },
});
assert.equal(selfTest.status, 0, selfTest.stderr);
const selfTestPayload = JSON.parse(selfTest.stdout);
assert.deepEqual(selfTestPayload.tools, tools);
assert.equal(selfTestPayload.analyticsReadOnly, true);
assert.deepEqual(selfTestPayload.adManagement, {
  list: true,
  add: true,
  edit: true,
  delete: false,
  reorder: false,
});
assert.equal(selfTestPayload.acknowledgement, 'UPDATE_SWEET_ADS');

for (const doc of ['FEATURES.md', 'ARCHITECTURE.md', 'INTERFACES.md', 'DATA_AND_STATE.md', 'PROVIDERS.md', 'CODEBASE_MAP.md', 'DEVELOPMENT.md']) {
  assert(read(`docs/${doc}`).includes('Web3Intelligence Earning Dashboard'), `${doc} is missing Web3Intelligence Earning Dashboard documentation.`);
}

process.stdout.write('Web3Intelligence Earning Dashboard core feature, API, state, Electron, and MCP contracts verified.\n');

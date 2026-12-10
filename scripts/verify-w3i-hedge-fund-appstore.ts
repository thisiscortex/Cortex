import fs from 'fs';
import path from 'path';

process.env.APP_PRODUCT_ID ||= 'w3i';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const projectRoot = process.cwd();
const sourceRoot = path.join(projectRoot, 'addons', 'w3i-hedge-fund', 'upstream');
const runtimeRoot = path.join(projectRoot, 'electron', 'app-plugins', 'w3i-hedge-fund', 'runtime');
const read = (relative: string) => fs.readFileSync(path.join(projectRoot, relative), 'utf8');

for (const relative of [
  'addons/w3i-hedge-fund/README.w3i.md',
  'addons/w3i-hedge-fund/upstream/package.json',
  'addons/w3i-hedge-fund/upstream/bun.lock',
  'addons/w3i-hedge-fund/upstream/src/domain/hyperliquid.ts',
  'addons/w3i-hedge-fund/upstream/src/domain/hyperliquid.test.ts',
  'electron/app-plugins/w3i-hedge-fund/runtime/index.html',
  'electron/app-plugins/w3i-hedge-fund/runtime/bundle.js',
  'electron/app-plugins/w3i-hedge-fund/runtime/icon.png',
  'electron/app-plugins/w3i-hedge-fund/runtime/manifest.json',
  'electron/wallet-backed-app-main.js',
  'electron/wallet-backed-app-main.test.js',
  'electron/w3i-hedge-fund-main.js',
  'electron/w3i-hedge-fund-main.test.js',
  'electron/w3i-hedge-fund-preload.js',
  'lib/w3i-hedge-fund-mcp.ts',
  'public/web3-app-icons/hedgefund.jpeg',
  'scripts/w3i-hedge-fund-mcp/server.mjs',
]) {
  assert(fs.statSync(path.join(projectRoot, relative)).isFile(), `W3I Hedge Fund asset is missing: ${relative}`);
}

assert(!fs.existsSync(path.join(sourceRoot, '.env')), 'The tracked upstream .env file entered the W3I source boundary.');
const provenance = read('addons/w3i-hedge-fund/README.w3i.md');
assert(provenance.includes('a2da92799fcd1d34a4bc6572a71899963027e18f'), 'W3I Hedge Fund provenance is not pinned.');

const source = read('addons/w3i-hedge-fund/upstream/src/domain/hyperliquid.ts');
assert(source.includes("type: 'vaultTransfer'"), 'W3I Hedge Fund vault transfer action is missing.');
assert(source.includes('parseUsdMicros'), 'W3I Hedge Fund does not use exact decimal validation.');
assert(source.includes('transaction.wait(1)'), 'W3I Hedge Fund does not wait for Arbitrum confirmation.');
assert(source.includes("const VAULT_CATALOG_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/vaults'"), 'W3I Hedge Fund does not use the Hyperliquid origin vault catalog.');
assert(source.includes("relationship === 'child'"), 'W3I Hedge Fund does not exclude child strategies from origin TVL and discovery.');
assert(!fs.existsSync(path.join(sourceRoot, 'src', 'constant', 'BuyCrypto.constant.ts')), 'The legacy browser-secret on-ramp source still exists.');
assert(!fs.existsSync(path.join(sourceRoot, 'src', 'controller', 'Hyperliquid', 'HyperLiquidCore.ts')), 'The legacy localStorage API-agent key controller still exists.');
const walletUi = read('addons/w3i-hedge-fund/upstream/src/screens/Home/Home.tsx');
assert(walletUi.includes("method: 'eth_requestAccounts'"), 'W3I Hedge Fund does not connect through the injected MetaMask provider.');
assert(walletUi.includes('eip6963:requestProvider'), 'W3I Hedge Fund does not request EIP-6963 wallet discovery.');
assert(walletUi.includes("rdns !== 'io.metamask'"), 'W3I Hedge Fund does not select the MetaMask EIP-6963 provider.');
assert(walletUi.includes('Open MetaMask approval'), 'W3I Hedge Fund does not expose a visible pending-approval recovery action.');
assert(walletUi.includes('w3iHedgeFundHost.openMetaMask()'), 'W3I Hedge Fund does not ask Cortex to show the MetaMask approval popup.');
assert(walletUi.includes('MetaMask connected'), 'W3I Hedge Fund does not visibly confirm the connected wallet.');
assert(walletUi.includes('shortAddress(walletAddress)'), 'W3I Hedge Fund does not show the active wallet address after connection.');
assert(walletUi.includes("method: 'wallet_revokePermissions'"), 'W3I Hedge Fund does not revoke MetaMask account permission on disconnect.');
assert(walletUi.includes('Your funds'), 'W3I Hedge Fund does not expose the connected fund overview.');
assert(walletUi.includes('formatVaultTvl(vault.portfolio)'), 'W3I Hedge Fund does not derive vault TVL from official portfolio history.');
assert(walletUi.includes('Explore vaults'), 'W3I Hedge Fund does not expose vault discovery.');
assert(walletUi.includes('Protocol vaults') && walletUi.includes('User vaults'), 'W3I Hedge Fund does not preserve the origin vault grouping.');
assert(walletUi.includes('loadVault(candidate.vaultAddress)'), 'W3I Hedge Fund does not revalidate a selected catalog vault.');
assert(!walletUi.includes('useAppKit'), 'The WalletConnect/AppKit QR connection path is still active.');
const packageManifest = JSON.parse(read('addons/w3i-hedge-fund/upstream/package.json'));
assert(!packageManifest.dependencies?.['@reown/appkit'], 'The unused AppKit dependency is still bundled.');
assert(!packageManifest.dependencies?.['@reown/appkit-adapter-ethers5'], 'The unused AppKit ethers adapter is still bundled.');

const runtimeManifest = JSON.parse(read('electron/app-plugins/w3i-hedge-fund/runtime/manifest.json'));
assert(runtimeManifest.id === 'w3i-hedge-fund', 'W3I Hedge Fund runtime id drifted.');
assert(runtimeManifest.upstream?.commit === 'a2da92799fcd1d34a4bc6572a71899963027e18f', 'Runtime provenance does not match the reviewed upstream commit.');
assert(fs.statSync(path.join(runtimeRoot, 'bundle.js')).size > 100_000, 'W3I Hedge Fund runtime bundle looks incomplete.');
const runtimeHtml = read('electron/app-plugins/w3i-hedge-fund/runtime/index.html');
assert(runtimeHtml.includes('<title>W3I Hedge Fund</title>'), 'W3I Hedge Fund runtime title is missing.');
assert(runtimeHtml.includes('src="bundle.js"'), 'W3I Hedge Fund entry bundle is not runtime-relative.');
assert(!runtimeHtml.includes('src="http'), 'W3I Hedge Fund executes a remote entry script.');
assert(runtimeHtml.includes('Content-Security-Policy'), 'W3I Hedge Fund runtime has no content security policy.');
assert(runtimeHtml.includes('https://stats-data.hyperliquid.xyz'), 'W3I Hedge Fund runtime CSP blocks its fixed origin vault catalog.');
assert(!/walletconnect|web3modal|reown/i.test(runtimeHtml), 'The W3I runtime CSP still permits QR-wallet services.');
const runtimeBundle = read('electron/app-plugins/w3i-hedge-fund/runtime/bundle.js');
assert(!/walletconnect|useAppKit/i.test(runtimeBundle), 'The W3I runtime still contains the QR-wallet connection stack.');
assert(runtimeBundle.includes('Open MetaMask approval'), 'The bundled W3I runtime does not include the visible MetaMask approval recovery action.');
assert(runtimeBundle.includes('MetaMask connected'), 'The bundled W3I runtime does not show the connected MetaMask wallet.');
assert(runtimeBundle.includes('wallet_revokePermissions'), 'The bundled W3I runtime does not include wallet disconnect.');
assert(runtimeBundle.includes('Your funds'), 'The bundled W3I runtime does not include the fund overview.');
assert(runtimeBundle.includes('Explore vaults'), 'The bundled W3I runtime does not include origin vault discovery.');

const mainController = read('electron/w3i-hedge-fund-main.js');
for (const invariant of [
  'registerLoopbackAppRuntime',
  'loopbackAppRuntimeUrl',
  'unregisterLoopbackAppRuntime',
  'createMetaMaskBackedAppConnection({',
  "errorCodePrefix: 'W3I_HEDGE_FUND'",
  'walletConnection.ensureReady()',
  'walletConnection.partition()',
  'walletConnection.openApproval({ event, productWindow })',
  'contextIsolation: true',
  'nodeIntegration: false',
  'sandbox: true',
  'devTools: false',
  'window.loadURL(productUrl)',
  'Never clear the shared browser profile',
  'requireSubscription(getAppUrl)',
]) {
  assert(mainController.includes(invariant), `W3I Hedge Fund native boundary is missing: ${invariant}`);
}
const walletConnection = read('electron/wallet-backed-app-main.js');
for (const invariant of [
  'function createMetaMaskBackedAppConnection({',
  'walletHost: createMetaMaskWalletHost(internalBrowser, { browserName })',
  'partitionInvalid: `${prefix}_WALLET_PARTITION_INVALID`',
  'unavailable: `${prefix}_METAMASK_UNAVAILABLE`',
  'approvalForbidden: `${prefix}_POPUP_FORBIDDEN`',
  'internalBrowser.extensionPartition()',
  'getMetaMaskExtensionStatus',
  'installMetaMaskExtension',
  'enableMetaMaskExtension',
  'reloadMetaMaskExtension',
  'openMetaMaskExtensionPopup',
  "event?.sender !== productWindow.webContents",
  "value.startsWith('persist:')",
  'walletHost.openApproval(productWindow)',
]) {
  assert(walletConnection.includes(invariant), `Generic wallet-backed app boundary is missing: ${invariant}`);
}
assert(
  !/eth_sendTransaction|eth_sign|personal_sign|privateKey|seedPhrase/i.test(walletConnection),
  'The generic wallet connection gained signing, transaction, or secret authority.',
);
assert(!mainController.includes('window.loadFile(indexPath)'), 'W3I Hedge Fund still loads its wallet renderer from a file origin.');
assert(read('electron/internal-browser-main.js').includes('runtimeForInstalledExtension(extension)?.popupUrl'), 'The W3I Browser MetaMask helper does not resolve the loaded runtime popup URL.');
assert(read('electron/internal-browser-main.js').includes("const LOOPBACK_APP_PATH_PREFIX = '/_cortex/apps/'"), 'The internal browser does not expose the private loopback app-runtime boundary.');
assert(read('electron/internal-browser-main.js').includes('fs.realpathSync(path.resolve(runtimeRoot'), 'Loopback app assets are not realpath-confined to their registered runtime.');
assert(read('products/w3i/electron-extensions.js').includes('createW3iHedgeFundController(context)'), 'The W3I product extension does not create the Hedge Fund controller.');
assert(read('products/w3i/preload-extensions.js').includes('w3iHedgeFund: {'), 'The W3I product preload extension is missing the Hedge Fund namespace.');
const productPreload = read('electron/w3i-hedge-fund-preload.js');
assert(productPreload.includes("ipcRenderer.invoke('w3i-hedge-fund-open-metamask')"), 'The W3I product preload does not expose the fixed MetaMask-popup action.');
assert(!/wallet|account|address|sign|transaction/i.test(productPreload.replace(/openMetaMask|metamask|w3iHedgeFund/gi, '')), 'The W3I product preload exposes wallet data or authority beyond showing MetaMask.');
assert(read('components/appstore/w3iNativeAppAdapters.ts').includes("bridgeKey: 'w3iHedgeFund'"), 'The App Store adapter does not use the W3I Hedge Fund native bridge.');

const mcpServer = read('scripts/w3i-hedge-fund-mcp/server.mjs');
assert(mcpServer.includes('Read-only W3I Hedge Fund MCP server'), 'The W3I Hedge Fund MCP does not declare its read-only boundary.');
assert(!mcpServer.includes('api.hyperliquid.xyz/exchange'), 'The W3I Hedge Fund MCP gained exchange-write authority.');
for (const providerSource of [
  'lib/engines/claude.ts',
  'lib/engines/local.ts',
  'lib/codex-harness-capabilities.ts',
  'lib/antigravity-cli-runner.ts',
  'lib/grok-cli-runner.ts',
  'lib/kimi-cli-runner.ts',
]) {
  assert(read(providerSource).includes('w3iHedgeFundMcpSpawnSpec'), `A local provider does not receive the installed W3I Hedge Fund MCP: ${providerSource}`);
}

const appstore = await import('../lib/appstore');
const product = appstore.BUNDLED_APP_STORE_PRODUCTS.find((candidate) => candidate.id === appstore.W3I_HEDGE_FUND_PRODUCT_ID);
assert(product?.name === 'W3I Hedge Fund', 'The curated W3I Hedge Fund listing is missing.');
assert(product.kind === 'app' && product.status === 'available' && product.installer === 'native-app', 'W3I Hedge Fund is not an available native App Store app.');
assert(product.icon === '/web3-app-icons/hedgefund.jpeg', 'W3I Hedge Fund does not use its product icon.');
assert(product.description.includes('without a QR code'), 'The W3I App Store card does not explain the direct Cortex MetaMask connection.');
assert(product.description.includes('preserves W3I Browser and MetaMask data'), 'The W3I App Store card does not describe wallet-preserving uninstall behavior.');
assert(appstore.KNOWN_PRODUCT_IDS.has(appstore.W3I_HEDGE_FUND_PRODUCT_ID), 'Settings validation rejects W3I Hedge Fund.');

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = (async () => new Response(JSON.stringify({ listings: [{
    id: appstore.W3I_HEDGE_FUND_PRODUCT_ID,
    name: 'Remote replacement',
    kind: 'addon',
    status: 'coming_soon',
    tagline: 'remote',
    description: 'remote',
  }] }), { status: 200 })) as typeof fetch;
  const catalog = await appstore.fetchAppStoreCatalog();
  const curated = catalog.find((candidate) => candidate.id === appstore.W3I_HEDGE_FUND_PRODUCT_ID);
  assert(curated?.name === 'W3I Hedge Fund' && curated.installer === 'native-app', 'Remote catalog data bypassed the curated W3I Hedge Fund contract.');
} finally {
  globalThis.fetch = originalFetch;
}

console.log('W3I Hedge Fund App Store verifier ok');

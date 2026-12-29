const http = require('http');
const { clickBackgroundButton } = require('./app-background-interaction');
const { readClaudeAuthCodeFromPage } = require('./claude-auth-callback');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { AsyncLocalStorage } = require('async_hooks');
const { createHash, randomUUID, createPublicKey } = require('crypto');
const { spawnSync } = require('child_process');
const { app, Menu, Notification, clipboard, dialog, nativeImage, shell } = require('electron');
const appLocale = require('./app-locale');
const { createWebConversationController, __testUtils: webConversationTestUtils } = require('./web-conversation-main');
const { assertInternalBrowserBridgePort } = require('./internal-browser-bridge-config');
const {
  buildExtensionInstallReview,
  createExtensionInstallIcon,
} = require('./extension-install-review');
const {
  extensionPopupFallbackMode,
  extensionPopupPresentation,
} = require('./extension-popup-lifecycle');
const { createAppSiteBridge } = require('./app-site-bridge-main');
const {
  dockScreenBounds,
  interpolateBounds,
  interpolateOpacity,
  tweenProgress,
} = require('./detached-window-animation');
const {
  captureExpression: postizCaptureExpression,
  capturePlan: postizCapturePlan,
  facebookCaptureExpression: postizFacebookCaptureExpression,
  instagramCaptureExpression: postizInstagramCaptureExpression,
  xCaptureExpression: postizXCaptureExpression,
  linkedinCaptureExpression: postizLinkedInCaptureExpression,
  youtubeCaptureExpression: postizYouTubeCaptureExpression,
  tiktokCaptureExpression: postizTikTokCaptureExpression,
  whopCaptureExpression: postizWhopCaptureExpression,
  pageOriginAllowed: postizPageOriginAllowed,
  sanitizeCapturedValues: sanitizePostizCapturedValues,
} = require('./postiz-provider-capture');
const {
  normalizeCapturedKey: normalizeVoiceApiKey,
  openAiConfirmExpression: voiceApiKeyOpenAiConfirmExpression,
  pageOriginAllowed: voiceApiKeyPageOriginAllowed,
  providerPlan: voiceApiKeyProviderPlan,
  setupExpression: voiceApiKeySetupExpression,
} = require('./voice-api-key-automation');
const { createGithubPatWatcher } = require('./github-pat-capture');
const {
  captureExpression: whopLicenseCaptureExpression,
  REVEAL_MORE_EXPRESSION: whopLicenseRevealExpression,
  capturePlan: whopLicenseCapturePlan,
  normalizeCapturedCandidates: normalizeWhopLicenseCandidates,
  pageOriginAllowed: whopLicensePageOriginAllowed,
  captureFrameAllowed: whopLicenseCaptureFrameAllowed,
} = require('./whop-license-capture');
const { createWhopPurchaseRestore } = require('./whop-purchase-restore');
const { keccak_256 } = require('@noble/hashes/sha3.js');
const { utf8ToBytes } = require('@noble/hashes/utils.js');
const {
  clampFocusPoint,
  elementQueryLimit,
  elementRef,
  evaluateBrowserDomOperation,
  parseElementRef,
  waitTimeoutMs,
} = require('./internal-browser-dom-targeting');
const { EventEmitter } = require('node:events');
const { createInternalBrowserDevtools } = require('./internal-browser-devtools');
const { createInternalBrowserViewport } = require('./internal-browser-viewport');
const { withoutElectronUserAgent } = require('./internal-browser-user-agent');
const { createInternalBrowserInjection, executeInEntryWorld } = require('./internal-browser-injection');
const { createInternalBrowserAgentBridge } = require('./internal-browser-agent-bridge');

const BROWSER_DOM_OPERATION_SOURCE = `(${evaluateBrowserDomOperation.toString()})`;

const HOST = '127.0.0.1';
const DEFAULT_URL = 'https://example.com';
const VIEWPORT = { width: 1280, height: 900 };
const BROWSER_PARTITION = process.env.APP_BROWSER_PARTITION || 'persist:cortex-internal-browser-native';
const METAMASK_CHROME_WEB_STORE_ID = 'nkbihfbeogaeaoehlefnkodbefgpgknn';
const METAMASK_CHROME_WEB_STORE_URL = `https://chromewebstore.google.com/detail/metamask/${METAMASK_CHROME_WEB_STORE_ID}`;
// Postiz Agent is not part of Cortex's local Postiz experience. This only
// hides its navigation entry; the underlying /agents routes remain available.
const POSTIZ_AGENT_NAV_CSS = 'a[href="/agents"], a[href^="/agents/"] { display: none !important; }';
const WEB_HISTORY_ISOLATED_WORLD_ID = 1004;
const MAX_WEB_HISTORY_REQUEST_BODY_BYTES = 1024 * 1024;
const MAX_WEB_HISTORY_RESPONSE_BYTES = 32 * 1024 * 1024;
const WEB_HISTORY_REQUEST_TIMEOUT_MS = 30_000;
const GROK_READ_BACKOFF_MS = [300, 700, 1500, 3000];
const GROK_TRANSPORT_STALE_MS = 30 * 60 * 1000;
const GROK_SESSION_RESTORED_DEBOUNCE_MS = 500;
const GROK_STATSIG_MODULE_URL = 'https://cdn.grok.com/_next/static/chunks/0kt0~pkkmld9_.js';
const GROK_STATSIG_MODULE_SHA256 = 'b2e02e917451d3a8d6eb7b8be643b3a73ba539eaa30f9ececb2524fc58eabd88';
const MAX_GROK_STATSIG_MODULE_BYTES = 128 * 1024;
const MAX_NETWORK_EVENTS = 1200;
const MAX_CONSOLE_EVENTS = 600;
const MAX_HISTORY_ENTRIES = 5000;
const HISTORY_PERSIST_DEBOUNCE_MS = 2000;
const MAX_EXTENSION_LOG_EVENTS = 600;
const MAX_EXTENSION_FILE_TREE_ENTRIES = 900;
const DEFAULT_DIAGNOSTIC_LIMIT = 80;
const MAX_DIAGNOSTIC_LIMIT = 250;
const MAX_RESPONSE_BODY_CAPTURE_BYTES = 200_000;
const DEFAULT_NETWORK_BODY_BYTES = 512 * 1024;
const MAX_NETWORK_BODY_BYTES = 4 * 1024 * 1024;
const MAX_DIAGNOSTIC_TEXT = 2000;
const MAX_PAGE_TEXT_CHARS = 24 * 1024;
const MAX_ELEMENT_REFS_PER_PAGE = 1000;
const MAX_RECORDED_ACTIONS = 200;
const MAX_SAVED_ACTION_RECORDINGS = 80;
const CLAUDE_LOGIN_LOG_MAX_BYTES = 512 * 1024;
const OAUTH_POPUP_CLOSE_GUARD_MS = 6_000;
const OAUTH_POPUP_RETURN_GRACE_MS = 1_500;
const EXTENSION_API_NAVIGATION_POPUP_GRACE_MS = 8_000;
const PURCHASED_CALLBACK_PATHS = new Set([
  '/purchased-callback',
  '/purchased-callback-v2',
]);
const REDACTED = '[redacted]';
const GROK_SESSION_COOKIE_NAMES = new Set(webConversationTestUtils.grokSessionCookieNames || []);
const SENSITIVE_NAME_RE = /authorization|cookie|set-cookie|token|secret|password|passwd|credential|session|api[-_]?key|csrf|xsrf|assertion|code|state/i;
const SENSITIVE_VALUE_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|sk-[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9._-]+/i;
const EXTENSION_META_FILE = 'cortex-meta.json';
const DEBUG_EXTENSION = process.env.CORTEX_EXTENSION_DEBUG === '1';
const EXTENSION_BRIDGE_BINDING = 'cortexExtBridge';
const EXTENSION_EVAL_RESULT_BINDING = 'cortexEvalResult';
const EXTENSION_WORKER_SHIM_PATH = path.join(__dirname, 'extension-shims', 'mv3-service-worker-shim.js');
const EXTENSION_WORKER_SHIM_CODE = readTextSafe(EXTENSION_WORKER_SHIM_PATH, '');

async function patchExtensionWorkerDebuggerSession(dbg, sessionId) {
  await dbg.sendCommand('Runtime.enable', {}, sessionId);
  await dbg.sendCommand('Log.enable', {}, sessionId).catch(() => {});
  await dbg.sendCommand('Runtime.addBinding', { name: 'cortexBadge' }, sessionId);
  await dbg.sendCommand('Runtime.addBinding', { name: EXTENSION_BRIDGE_BINDING }, sessionId);
  await dbg.sendCommand('Runtime.addBinding', { name: EXTENSION_EVAL_RESULT_BINDING }, sessionId);
  // A waitForDebuggerOnStart target cannot execute Runtime.evaluate until resumed.
  // The source-level worker polyfills are already installed before load; this runtime
  // shim supplies host bridges used by later events such as action.onClicked.
  await dbg.sendCommand('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
  return dbg.sendCommand('Runtime.evaluate', {
    expression: EXTENSION_WORKER_SHIM_CODE,
    returnByValue: true,
  }, sessionId);
}
const AI_TRADER_WORKER_BRIDGE_PATH = path.join(__dirname, 'ai-trader-worker-bridge.js');
const AI_TRADER_WORKER_BRIDGE_CODE = readTextSafe(AI_TRADER_WORKER_BRIDGE_PATH, '');
const AI_TRADER_PAGE_BRIDGE_PATH = path.join(__dirname, 'ai-trader-page-bridge.js');
const AI_TRADER_PAGE_BRIDGE_CODE = readTextSafe(AI_TRADER_PAGE_BRIDGE_PATH, '');
const AI_TRADER_WORKER_TIMEOUT_MS = Object.freeze({
  extensionStorage: 20_000,
  stop: 15_000,
  executeTradePlan: 120_000,
  configureLegacyInference: 15_000,
  syncLegacyInferenceMode: 15_000,
});
// App plugins can use the extension compatibility runtime internally without
// becoming user-manageable browser extensions. Their lifecycle and native UI
// are owned by a product-specific Electron controller (for example,
// ai-trader-main.js); this set only keeps the private runtime out of the generic
// Extensions toolbar/panel and agent extension APIs.
const APP_PLUGIN_FOLDER_IDS = new Set(['ai-trader']);
const EXTENSION_BLOCKED_PERMISSIONS = new Set([
  'nativeMessaging',
  'identity',
  'enterprise',
  'vpnProvider',
  'debugger',
  'sidePanel',
]);
const EXTENSION_PARTIAL_PERMISSIONS = new Set([
  'contextMenus',
  'cookies',
  'downloads',
  'declarativeNetRequest',
  'webNavigation',
  'notifications',
  'commands',
]);
const CWS_DOWNLOAD_MAX_BYTES = 220_000_000;
const CWS_MAX_REDIRECTS = 6;
const CWS_ALLOW_LIST = new Set((process.env.CORTEX_CWS_ALLOWLIST_EXTENSIONS || '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean));
const CWS_RESOLVER_HOSTS = new Set(['clients2.google.com']);
const WALLET_HARNESS_PATH = '/wallet';
const LOOPBACK_APP_PATH_PREFIX = '/_cortex/apps/';
const LOOPBACK_APP_CONTENT_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
});
const WALLET_PROVIDER_WAIT_MS = 1500;
// How long an approval-gated call (sign/send/switch) waits for the user to act on the
// MetaMask popup before the HTTP request returns a non-blocking { pending, approvalId }
// handle. The provider promise keeps running; the result is retrievable via
// wallet-approval-status. Prevents the request from hanging indefinitely (the failure mode
// seen when an approval popup is left open).
const WALLET_APPROVAL_SYNC_WAIT_MS = 8000;
const WALLET_APPROVAL_RETENTION_MS = 10 * 60 * 1000;
const WALLET_PREPARED_TRANSFER_TTL_MS = 10 * 60 * 1000;
const WALLET_MAX_PREPARED_TRANSFERS = 60;
const WALLET_AUTO_POLICY_MAX_TTL_MS = 60 * 60 * 1000;
const WALLET_AUTO_APPROVAL_TIMEOUT_MS = 18_000;
const WALLET_AUTO_APPROVAL_POLL_MS = 350;
const WALLET_AUTO_APPROVAL_MAX_EVENTS = 120;
const WALLET_READ_METHODS = new Set([
  'eth_chainId',
  'eth_accounts',
  'eth_getBalance',
  'eth_getCode',
  'eth_call',
  'eth_blockNumber',
  'eth_gasPrice',
  'eth_estimateGas',
  'eth_getTransactionReceipt',
  'net_version',
  'wallet_getPermissions',
]);
const WALLET_APPROVAL_METHODS = new Set([
  'eth_requestAccounts',
  'personal_sign',
  'eth_signTypedData_v4',
  'eth_sendTransaction',
  'wallet_switchEthereumChain',
  'wallet_addEthereumChain',
  'wallet_requestPermissions',
]);
const WALLET_ALLOWED_METHODS = new Set([
  ...WALLET_READ_METHODS,
  ...WALLET_APPROVAL_METHODS,
]);
const ERC20_TRANSFER_SELECTOR = '0xa9059cbb';
const ERC20_DECIMALS_SELECTOR = '0x313ce567';
const ERC20_SYMBOL_SELECTOR = '0x95d89b41';
const ERC20_BALANCE_OF_SELECTOR = '0x70a08231';
const ENS_REGISTRY_ADDRESS = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';
const ENS_RESOLVER_SELECTOR = '0x0178b8bf';
const ENS_ADDR_SELECTOR = '0x3b3b57de';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const WALLET_CHAINS = Object.freeze({
  '0x1': {
    chainId: '0x1',
    name: 'Ethereum',
    nativeSymbol: 'ETH',
    explorerUrl: 'https://etherscan.io',
    rpcUrls: ['https://ethereum-rpc.publicnode.com'],
    aliases: ['ethereum', 'mainnet', 'eth', 'homestead'],
  },
  '0x89': {
    chainId: '0x89',
    name: 'Polygon',
    nativeSymbol: 'MATIC',
    explorerUrl: 'https://polygonscan.com',
    rpcUrls: ['https://polygon-rpc.com'],
    aliases: ['polygon', 'matic', 'polygon mainnet'],
  },
  '0x2105': {
    chainId: '0x2105',
    name: 'Base',
    nativeSymbol: 'ETH',
    explorerUrl: 'https://basescan.org',
    rpcUrls: ['https://mainnet.base.org'],
    aliases: ['base', 'base mainnet'],
  },
  '0xa4b1': {
    chainId: '0xa4b1',
    name: 'Arbitrum One',
    nativeSymbol: 'ETH',
    explorerUrl: 'https://arbiscan.io',
    rpcUrls: ['https://arb1.arbitrum.io/rpc'],
    aliases: ['arbitrum', 'arbitrum one', 'arb'],
  },
  '0xa': {
    chainId: '0xa',
    name: 'Optimism',
    nativeSymbol: 'ETH',
    explorerUrl: 'https://optimistic.etherscan.io',
    rpcUrls: ['https://mainnet.optimism.io'],
    aliases: ['optimism', 'op', 'optimistic ethereum'],
  },
  '0x38': {
    chainId: '0x38',
    name: 'BNB Smart Chain',
    nativeSymbol: 'BNB',
    explorerUrl: 'https://bscscan.com',
    rpcUrls: ['https://bsc-dataseed.binance.org'],
    aliases: ['bsc', 'bnb', 'bnb chain', 'binance smart chain'],
  },
  '0xa86a': {
    chainId: '0xa86a',
    name: 'Avalanche C-Chain',
    nativeSymbol: 'AVAX',
    explorerUrl: 'https://snowtrace.io',
    rpcUrls: ['https://api.avax.network/ext/bc/C/rpc'],
    aliases: ['avalanche', 'avax', 'avalanche c-chain'],
  },
  '0xaa36a7': {
    chainId: '0xaa36a7',
    name: 'Sepolia',
    nativeSymbol: 'ETH',
    explorerUrl: 'https://sepolia.etherscan.io',
    rpcUrls: ['https://rpc.sepolia.org'],
    aliases: ['sepolia', 'ethereum sepolia'],
  },
});
const WALLET_CHAIN_ALIASES = buildWalletChainAliases(WALLET_CHAINS);
const WALLET_CURATED_TOKENS = Object.freeze({
  '0x1': {
    USDC: { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
    USDT: { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
    DAI: { symbol: 'DAI', address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18 },
    WETH: { symbol: 'WETH', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18 },
    WBTC: { symbol: 'WBTC', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', decimals: 8 },
  },
  '0x89': {
    USDC: { symbol: 'USDC', address: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', decimals: 6 },
    'USDC.E': { symbol: 'USDC.e', address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', decimals: 6 },
    USDT: { symbol: 'USDT', address: '0xc2132D05D31c914a87C6611C10748AaCBc53285', decimals: 6 },
    DAI: { symbol: 'DAI', address: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', decimals: 18 },
    WETH: { symbol: 'WETH', address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', decimals: 18 },
    WBTC: { symbol: 'WBTC', address: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', decimals: 8 },
  },
  '0x2105': {
    USDC: { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
    DAI: { symbol: 'DAI', address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18 },
    WETH: { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18 },
  },
  '0xa4b1': {
    USDC: { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
    'USDC.E': { symbol: 'USDC.e', address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', decimals: 6 },
    USDT: { symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
    DAI: { symbol: 'DAI', address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18 },
    WETH: { symbol: 'WETH', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', decimals: 18 },
    WBTC: { symbol: 'WBTC', address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  },
  '0xa': {
    USDC: { symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAF62653d097Ff85', decimals: 6 },
    USDT: { symbol: 'USDT', address: '0x94b008aD8eC4601fA551eB039B3A1bB2aD0aA2c2', decimals: 6 },
    DAI: { symbol: 'DAI', address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', decimals: 18 },
    WETH: { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    WBTC: { symbol: 'WBTC', address: '0x68f180fcCe6836688e9084f035309E29Bf0A2095', decimals: 8 },
  },
  '0x38': {
    USDC: { symbol: 'USDC', address: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18 },
    USDT: { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
    DAI: { symbol: 'DAI', address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18 },
    WBNB: { symbol: 'WBNB', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18 },
  },
});

// Evaluated (via CDP Runtime.evaluate) into an extension popup's main world. Wraps the
// chrome.action badge methods and relays each call to the main process through the CDP
// binding `cortexBadge` (Runtime.addBinding -> Runtime.bindingCalled). Self-polls because
// chrome.* may be injected slightly after the page loads.
const POPUP_BADGE_PATCH = `(function () {
  function install() {
    var c = window.chrome;
    if (!c) return false;
    var id = c.runtime && c.runtime.id;
    var ns = c.action || c.browserAction;
    if (!ns || !id) return false;
    if (ns.__cortexBadgePatched) return true;
    ns.__cortexBadgePatched = true;
    ['setBadgeText', 'setBadgeBackgroundColor', 'setBadgeTextColor', 'setIcon'].forEach(function (m) {
      var o = ns[m];
      if (typeof o !== 'function') return;
      ns[m] = function (d, cb) {
        var r = o.call(ns, d, cb);
        try {
          var s = d == null ? {} : d;
          var p = {};
          if (m === 'setIcon') { p.path = typeof s.path === 'string' ? s.path : null; }
          else { p.text = s.text; p.color = s.color; }
          if (typeof window.cortexBadge === 'function') {
            window.cortexBadge(JSON.stringify({ method: m, extensionId: id, details: p }));
          }
        } catch (e) {}
        return r;
      };
    });
    return true;
  }
  if (!install()) { var n = 0; var t = setInterval(function () { if (install() || ++n > 40) clearInterval(t); }, 50); }
})();`;

// Evaluated into an extension popup's main world. Extension popups can't host their own
// tabs, so when the popup calls chrome.tabs.create / window.open (e.g. MetaMask opening its
// onboarding page on first install) we relay the URL to the main process via the
// `cortexOpenTab` binding, which opens it as a real Cortex browser tab and closes the popup.
const POPUP_OPEN_TAB_PATCH = `(function () {
  function relay(url) {
    try { if (url && typeof window.cortexOpenTab === 'function') { window.cortexOpenTab(String(url)); return true; } } catch (e) {}
    return false;
  }
  function patchTabs(ns) {
    // MetaMask reaches this via webextension-polyfill, which on Electron returns the native
    // globalThis.browser as-is — so we must patch BOTH window.browser.tabs and
    // window.chrome.tabs, not just one.
    if (!ns || !ns.tabs || ns.tabs.__cortexOpenTabPatched) return;
    ns.tabs.__cortexOpenTabPatched = true;
    ns.tabs.create = function (props, cb) {
      var url = props && props.url;
      relay(url);
      var tab = { id: 0, index: 0, url: url, active: true };
      if (typeof cb === 'function') { try { cb(tab); } catch (e) {} }
      return Promise.resolve(tab);
    };
  }
  function install() {
    var c = window.chrome;
    var b = window.browser;
    var ready = (c && c.runtime && c.runtime.id) || (b && b.runtime && b.runtime.id);
    if (!ready) return false;
    patchTabs(c);
    patchTabs(b);
    if (!window.__cortexOpenPatched) {
      window.__cortexOpenPatched = true;
      window.open = function (u) { relay(u); return null; };
    }
    return true;
  }
  if (!install()) { var n = 0; var t = setInterval(function () { if (install() || ++n > 40) clearInterval(t); }, 50); }
})();`;

// Evaluated (via CDP Runtime.evaluate) into extension service workers via this file's
// `EXTENSION_WORKER_SHIM_CODE`.

function createInternalBrowserController({
  BrowserWindow,
  WebContentsView,
  ipcMain,
  session: electronSession,
  getMainWindow,
  bridgeHost = HOST,
  preferredBridgePort = 0,
  storageDir = null,
  diagnosticsDir = null,
  extensionsDir = null,
  webConversationToken = null,
  aiTraderToken = null,
  getAppStoreLifecycleToken = () => '',
  getAppUrl = null,
  webAuthn = null,
}) {
  // Browser pages share one signed-in Chromium partition, but visible pages and
  // actions may be scoped to the provider session that opened them. Async local
  // state keeps that owner through the full request without a process-global
  // "current session" race when two background turns act concurrently.
  const workspaceOwnerScope = new AsyncLocalStorage();
  const normalizeWorkspaceOwner = (value) => {
    const owner = typeof value === 'string' ? value.trim() : '';
    return owner && owner.length <= 512 && !/[\s\x00-\x1f\x7f]/.test(owner) ? owner : null;
  };
  const currentWorkspaceOwner = () => normalizeWorkspaceOwner(workspaceOwnerScope.getStore());
  const pageMatchesWorkspaceOwner = (page) => {
    const owner = currentWorkspaceOwner();
    return !owner || page?.workspaceOwner === owner;
  };
  const adoptWorkspaceOwner = (body = {}) => {
    const fromOwner = normalizeWorkspaceOwner(body.fromOwner);
    const toOwner = normalizeWorkspaceOwner(body.toOwner);
    if (!fromOwner?.startsWith('conversation:draft:') || !toOwner?.startsWith('session:') || currentWorkspaceOwner() !== fromOwner) {
      throw statusError('Invalid browser workspace adoption', 400, 'CORTEX_BROWSER_INVALID_ADOPTION');
    }
    const targetBusy = state.pages.some((page) => page.workspaceOwner === toOwner)
      || state.contextItems.some((item) => item.workspaceOwner === toOwner)
      || state.selected?.workspaceOwner === toOwner
      || state.actionRecording?.workspaceOwner === toOwner
      || state.networkEvents.some((entry) => entry.workspaceOwner === toOwner)
      || state.consoleEvents.some((entry) => entry.workspaceOwner === toOwner);
    if (targetBusy) throw statusError('The target session already has a browser workspace', 409, 'CORTEX_BROWSER_ADOPTION_BUSY');
    for (const page of state.pages) if (page.workspaceOwner === fromOwner) page.workspaceOwner = toOwner;
    for (const item of state.contextItems) if (item.workspaceOwner === fromOwner) item.workspaceOwner = toOwner;
    if (state.selected?.workspaceOwner === fromOwner) state.selected.workspaceOwner = toOwner;
    if (state.actionRecording?.workspaceOwner === fromOwner) state.actionRecording.workspaceOwner = toOwner;
    for (const entry of state.networkEvents) if (entry.workspaceOwner === fromOwner) entry.workspaceOwner = toOwner;
    for (const entry of state.consoleEvents) if (entry.workspaceOwner === fromOwner) entry.workspaceOwner = toOwner;
    markChanged();
    return { adopted: true, fromOwner, toOwner };
  };
  if (process.versions?.electron) {
    console.log(`[internal-browser] Electron version: ${process.versions.electron}`);
  }
  const claudeLoginLogPath = diagnosticsDir
    ? path.join(diagnosticsDir, 'claude-cli-login.log')
    : null;
  const writeClaudeLoginLog = (event, details = {}) => {
    if (!claudeLoginLogPath) return;
    try {
      fs.mkdirSync(path.dirname(claudeLoginLogPath), { recursive: true });
      if (fs.statSync(claudeLoginLogPath, { throwIfNoEntry: false })?.size >= CLAUDE_LOGIN_LOG_MAX_BYTES) {
        const previous = `${claudeLoginLogPath}.1`;
        try { fs.unlinkSync(previous); } catch {}
        fs.renameSync(claudeLoginLogPath, previous);
      }
      fs.appendFileSync(claudeLoginLogPath, `${JSON.stringify({
        timestamp: new Date().toISOString(),
        source: 'electron-browser',
        event,
        ...details,
      })}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Diagnostics must never interrupt browser or login behavior.
    }
  };
  const savedActionRecordingsPath = storageDir
    ? path.join(storageDir, 'internal-browser-action-recordings.json')
    : null;
  const historyPath = storageDir
    ? path.join(storageDir, 'internal-browser-history.json')
    : null;
  const normalizedExtensionsDir = extensionsDir
    ? path.resolve(extensionsDir)
    : (storageDir ? path.join(storageDir, 'internal-browser', 'extensions') : null);
  const webConversationBridgeToken = typeof webConversationToken === 'string' && webConversationToken
    ? webConversationToken
    : randomUUID();
  const aiTraderBridgeToken = typeof aiTraderToken === 'string' && aiTraderToken
    ? aiTraderToken
    : randomUUID();
  const aiTraderLegacyInferenceToken = randomUUID();
  const webConversations = createWebConversationController({
    browserFetch: fetchGrokConversationInBrowser,
    electronSession,
    grokTransport: {
      warm: warmGrokTransport,
      reconnect: reconnectGrokTransport,
    },
    partition: BROWSER_PARTITION,
  });
  const state = {
    bridgeServer: null,
    bridgeUrl: null,
    pages: [],
    activePageId: null,
    bounds: { x: 0, y: 0, width: 0, height: 0, visible: false },
    // The last dock rectangle that was actually on screen. A page living in its
    // own window drives the dock's reported bounds to hidden, so this is what
    // the close animation flies back into.
    lastVisibleBounds: null,
    inspectMode: false,
    addToContext: true,
    contextItems: [],
    savedActionRecordings: loadSavedActionRecordingsFromStorage(),
    selected: null,
    actionRecording: null,
    networkEvents: [],
    consoleEvents: [],
    historyEntries: loadHistoryFromStorage(),
    historyPersistTimer: null,
    diagnosticsSequence: 0,
    federatedPopupLifecycle: {
      lastCreatedAt: 0,
      lastClosedAt: 0,
      lastFailureAt: 0,
      lastFailureReason: '',
    },
    shuttingDown: false,
    version: 0,
    extensionBadges: new Map(),
    loadedExtensions: new Map(),
    extensionsScanned: false,
    extensionBridgeRequests: new Map(),
    extensionBridgeHost: null,
    extensionBridgeTargetBySession: new Map(),
    extensionWorkerByExtension: new Map(),
    extensionWorkerByTarget: new Map(),
    extensionWorkerAttachRequests: new Map(),
    extensionWorkerEvaluations: new Map(),
    extensionWorkerStatus: new Map(),
    extensionLogEvents: new Map(),
    extensionAlarms: new Map(),
    extensionNotifications: new Map(),
    extensionOffscreenDocuments: new Map(),
    requestHeaderCompatibilityReady: false,
    federatedAuthResponseCompatibilityReady: false,
    extensionBridgeMessageHandlersAttached: false,
    walletPreparedTransfers: new Map(),
    walletPendingApprovals: new Map(),
    walletAutoPolicy: null,
    walletAutoApprovalEvents: [],
    walletPrepareSecret: randomUUID(),
  };
  const viewportOverrides = createInternalBrowserViewport({ ensureDebugger: attachDebugger });
  const browserDevtools = createInternalBrowserDevtools({
    getPage: (pageId) => pageId
      ? state.pages.find((page) => page.id === pageId && pageMatchesWorkspaceOwner(page)) || null
      : activePage(),
    ensureDebugger: attachDebugger,
    storageDir,
  });
  // The browser → session bridge resumes sessions through the Next app, so it
  // exists only when the host tells the controller where that app listens.
  const browserAgentBridge = getAppUrl
    ? createInternalBrowserAgentBridge({
      getAppUrl,
      getPages: () => state.pages,
      executeInEntryWorld,
    })
    : null;
  const browserInjection = createInternalBrowserInjection({
    getPage: (pageId) => pageId
      ? state.pages.find((page) => page.id === pageId && pageMatchesWorkspaceOwner(page)) || null
      : activePage(),
    getPages: () => state.pages.filter(pageMatchesWorkspaceOwner),
    recordConsole: (page, level, text) => recordConsole(page, level, text),
    agentBridge: browserAgentBridge,
  });
  let grokStatsigSourcePromise = null;
  let postizCaptureFlow = null;
  let postizCaptureTimer = null;
  let voiceApiKeyFlow = null;
  let voiceApiKeyTimer = null;
  let githubPatWatcher = null;
  let grokLastSuccessAt = 0;
  let grokSessionRestoredTimer = null;
  let activePopupWindow = null;
  const whopPurchaseRestore = createWhopPurchaseRestore({
    getSession: getBrowserSession,
    onChange: markChanged,
    navigatePage: async (page, url) => {
      if (page.webContents.isDestroyed()) return;
      await page.webContents.loadURL(url);
      page.title = page.webContents.getTitle() || page.title;
      state.selected = null;
      markChanged();
    },
  });
  const appPluginWindows = new Map();
  const appPluginRuntimeRequests = new Map();
  const loopbackAppRuntimes = new Map();
  let aiTraderNativeHandlers = null;
  let miniAppAgentHandler = null;
  let googleSetupHandler = null;
  const iconDataUrlCache = new Map();
  // App API 1.11 site bridge. Function declarations below are hoisted, so the
  // bridge can reach the page registry and navigation helpers lazily.
  const appSiteBridge = createAppSiteBridge({
    pages: () => state.pages,
    activePageId: () => state.activePageId,
    openInNewPage: (url) => {
      openUrlInNewPage(url);
      applyActiveViewBounds();
      markChanged();
    },
    activatePage: (id) => activatePage(id),
    revealDock: (url) => {
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('internal-browser:opened', { url, activePageId: state.activePageId, loading: true });
      }
    },
  });
  let extensionPreloadsConfigured = false;

  ipcMain.handle('internal-browser-set-bounds', (_event, input) => {
    const payload = input && typeof input === 'object' && input.bounds ? input : { bounds: input };
    const workspaceOwner = normalizeWorkspaceOwner(payload.workspaceOwner);
    if (workspaceOwner) state.uiWorkspaceOwner = workspaceOwner;
    return workspaceOwnerScope.run(workspaceOwner, () => {
      setBounds(payload.bounds);
      return snapshot({ includeScreenshot: false });
    });
  });

  ipcMain.handle('internal-browser-set-mode', (_event, mode) => {
    setMode(mode);
    return { ok: true };
  });

  ipcMain.handle('internal-browser-show-address-bar-context-menu', (event) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      return { ok: false };
    }
    Menu.buildFromTemplate([
      { label: appLocale.t('ctxUndo'), role: 'undo' },
      { label: appLocale.t('ctxRedo'), role: 'redo' },
      { type: 'separator' },
      { label: appLocale.t('ctxCut'), role: 'cut' },
      { label: appLocale.t('ctxCopy'), role: 'copy' },
      { label: appLocale.t('ctxPaste'), role: 'paste' },
      { type: 'separator' },
      { label: appLocale.t('ctxSelectAll'), role: 'selectAll' },
    ]).popup({ window: mainWindow });
    return { ok: true };
  });

  // Resolves with the chosen item; the renderer runs it through its normal
  // action path so busy state and snapshots stay in one place.
  ipcMain.handle('internal-browser-show-page-tab-menu', (event, { labels } = {}) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      return { choice: null };
    }
    const label = (key, fallback) => (typeof labels?.[key] === 'string' && labels[key].trim() ? labels[key].slice(0, 80) : fallback);
    return new Promise((resolve) => {
      let choice = null;
      Menu.buildFromTemplate([
        { label: label('openWindow', appLocale.t('tabOpenWindow')), click: () => { choice = 'open-window'; } },
        { type: 'separator' },
        { label: label('close', appLocale.t('tabClose')), click: () => { choice = 'close'; } },
      ]).popup({ window: mainWindow, callback: () => setImmediate(() => resolve({ choice })) });
    });
  });

  ipcMain.handle('internal-browser-list-extensions', async () => {
    return listExtensions();
  });

  ipcMain.handle('internal-browser-install-extension', async (_event, { sourcePath }) => {
    if (typeof sourcePath !== 'string' || !sourcePath) {
      throw statusError('sourcePath is required', 400);
    }
    await installFromUnpacked(path.resolve(sourcePath), { source: 'local-unpacked' });
    return listExtensions();
  });

  ipcMain.handle('internal-browser-import-from-zip', async (_event, { zipPath }) => {
    if (typeof zipPath !== 'string' || !zipPath) {
      throw statusError('zipPath is required', 400);
    }
    await importFromZip(path.resolve(zipPath));
    return listExtensions();
  });

  ipcMain.handle('internal-browser-import-from-crx', async (_event, { crxPath }) => {
    if (typeof crxPath !== 'string' || !crxPath) {
      throw statusError('crxPath is required', 400);
    }
    await importFromCrx(path.resolve(crxPath));
    return listExtensions();
  });

  ipcMain.handle('internal-browser-import-from-cws', async (_event, { input }) => {
    if (typeof input !== 'string' || !input.trim()) {
      throw statusError('input is required', 400);
    }
    await importFromChromeWebStoreUrl(input.trim());
    return listExtensions();
  });

  ipcMain.handle('internal-browser-install-extension-from-unpacked', async (_event, { sourcePath }) => {
    if (typeof sourcePath !== 'string' || !sourcePath) {
      throw statusError('sourcePath is required', 400);
    }
    await installFromUnpacked(path.resolve(sourcePath), { source: 'local-unpacked' });
    return listExtensions();
  });

  ipcMain.handle('internal-browser-reload-extension', async (_event, { id }) => {
    if (typeof id !== 'string' || !id) {
      throw statusError('id is required', 400);
    }
    assertPublicExtensionIdentifier(id);
    await reloadExtension(id);
    return listExtensions();
  });

  ipcMain.handle('internal-browser-remove-extension', async (_event, { id }) => {
    if (typeof id !== 'string' || !id) {
      throw statusError('id is required', 400);
    }
    assertPublicExtensionIdentifier(id);
    await removeExtension(id);
    return listExtensions();
  });

  ipcMain.handle('internal-browser-toggle-extension', async (_event, { id, enabled }) => {
    if (typeof id !== 'string' || !id) {
      throw statusError('id is required', 400);
    }
    assertPublicExtensionIdentifier(id);
    await setExtensionEnabled(id, enabled !== false);
    return listExtensions();
  });
  ipcMain.handle('internal-browser-get-extension-runtime', () => {
    return getExtensionRuntime();
  });
  ipcMain.handle('internal-browser-trigger-extension-action', (_event, { extensionId }) => {
    assertPublicExtensionIdentifier(extensionId);
    return triggerExtensionAction(extensionId);
  });
  ipcMain.handle('internal-browser-open-extension-popup', (_event, { popupUrl, iconRect }) => {
    assertPublicExtensionUrl(popupUrl);
    return openExtensionPopup(popupUrl, iconRect);
  });
  ipcMain.handle('internal-browser-open-extension-options', (_event, { optionsUrl, openInTab }) => {
    if (!optionsUrl) return { error: 'No options URL' };
    assertPublicExtensionUrl(optionsUrl);
    return openExtensionOptions(optionsUrl, openInTab !== false);
  });
  ipcMain.handle('internal-browser-show-extension-icon-menu', (_event, { extensionId, position }) => {
    assertPublicExtensionIdentifier(extensionId);
    return showExtensionIconMenu(extensionId, position);
  });
  ipcMain.on('extension-badge-update', (_event, payload) => {
    if (DEBUG_EXTENSION) {
      console.debug('[internal-browser] badge-update IPC received:', JSON.stringify(payload));
    }
    handleBadgeUpdate(payload);
  });

  function ensureExtensionsLoaded() {
    if (state.extensionsScanned) return Promise.resolve();
    state.extensionsScanned = true;
    if (!normalizedExtensionsDir) return Promise.resolve();
    ensureExtensionsDirectory();
    const browserSession = getBrowserSession();
    if (!browserSession) return Promise.resolve();
    configureExtensionPreloads(browserSession);
    configureRequestHeaderCompatibility(browserSession);
    return (async () => {
      // Wait for the CDP bridge to be ready (Target.setAutoAttach with waitForDebuggerOnStart)
      // before loading extensions so their SWs start paused and our shim is injected first.
      await ensureExtensionBridgeHost(browserSession).catch(() => {});
      let entries = [];
      try {
        entries = fs.readdirSync(normalizedExtensionsDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (isReservedInternalExtensionDirectory(entry.name)) continue;
        const extensionId = entry.name;
        // Native app plugins are normal Electron products. Their reviewed
        // assets may remain in this product-scoped install directory, but they
        // must never be loaded into Chromium's extension runtime.
        if (isAppPluginFolderId(extensionId)) continue;
        const extensionPath = path.join(normalizedExtensionsDir, extensionId);
        const manifest = readExtensionManifest(extensionPath);
        if (!manifest) {
          console.warn(`[internal-browser] Skipping extension folder without valid manifest: ${extensionPath}`);
          continue;
        }
        if (!isExtensionEnabled(extensionPath)) continue;
        if (state.loadedExtensions.has(extensionId)) continue;
        try {
          if (extensionId === 'ai-trader') {
            patchAiTraderHeadlessManifest(extensionPath);
            patchAiTraderCortexBridge(extensionPath);
          }
          patchExtensionServiceWorkerPolyfills(extensionPath);
          const loaded = await loadBrowserExtension(extensionPath);
          if (loaded?.id) {
            rememberLoadedExtension(extensionId, loaded.id);
          }
        } catch (err) {
          console.error(`[internal-browser] Failed to load extension ${extensionId}: ${err.message || String(err)}`);
        }
      }
    })();
  }

  async function installExtension(sourcePath) {
    return installFromUnpacked(path.resolve(sourcePath), { source: 'local-unpacked' });
  }

  // Electron keeps one onBeforeSendHeaders listener per session, so every
  // request header rewrite for the browser partition belongs in this one.
  function configureRequestHeaderCompatibility(browserSession) {
    if (state.requestHeaderCompatibilityReady || !browserSession?.webRequest?.onBeforeSendHeaders) return;
    state.requestHeaderCompatibilityReady = true;
    browserSession.webRequest.onBeforeSendHeaders(
      (details, callback) => {
        let response = {};
        try {
          const rewritten = withoutElectronUserAgent(details.url, details.requestHeaders);
          if (rewritten) response = { requestHeaders: rewritten };
          const originKey = Object.keys(details.requestHeaders || {})
            .find((key) => key.toLowerCase() === 'origin');
          const origin = originKey ? String(details.requestHeaders[originKey] || '') : '';
          const isBinanceApi = /^https:\/\/api\.binance\.com\//i.test(details.url);
          const match = /^chrome-extension:\/\/([^/]+)\/?$/i.exec(origin);
          const runtime = match ? getLoadedExtensionById(match[1]) : null;
          const installedPath = extensionDirectoryPath('ai-trader');
          const isAiTraderRequest = details.resourceType === 'xhr'
            && runtime?.path
            && installedPath
            && path.resolve(runtime.path) === path.resolve(installedPath);
          if (isBinanceApi && originKey && isAiTraderRequest) {
            const requestHeaders = { ...(rewritten || details.requestHeaders) };
            delete requestHeaders[originKey];
            response = { requestHeaders };
          }
        } catch {}
        callback(response);
      },
    );
  }

  function configureFederatedAuthResponseCompatibility(browserSession) {
    if (state.federatedAuthResponseCompatibilityReady || !browserSession?.webRequest?.onHeadersReceived) return;
    state.federatedAuthResponseCompatibilityReady = true;
    browserSession.webRequest.onHeadersReceived(
      { urls: ['https://accounts.google.com/*', 'https://*.accounts.google.com/*'] },
      (details, callback) => {
        callback(federatedAuthResponseHeaderOverride(details) || {});
      },
    );
  }

  async function quiesceExtensionRuntimeForReload(folderId, runtimeId) {
    const sourceId = String(folderId || '');
    const loadedId = String(runtimeId || '');
    // MetaMask keeps Snaps and network clients in an offscreen document. Close
    // that document before unloading the extension so it cannot retain a
    // chrome.storage/IndexedDB writer across the replacement.
    if (loadedId) closeExtensionOffscreenDocument(loadedId);
    if (sourceId && sourceId !== loadedId) closeExtensionOffscreenDocument(sourceId);
    if (activePopupWindow && !activePopupWindow.isDestroyed()) {
      const popupUrl = activePopupWindow.webContents?.getURL?.() || '';
      if (loadedId && popupUrl.startsWith(`chrome-extension://${loadedId}/`)) {
        try { activePopupWindow.close(); } catch {}
      }
    }
    const workers = getBrowserSession()?.serviceWorkers;
    if (loadedId) {
      try { await workers?.stopWorkerForScope?.(`chrome-extension://${loadedId}/`); } catch {}
      await unloadBrowserExtension(loadedId).catch(() => {});
    }
    clearExtensionWorkerRuntimeState(sourceId, loadedId);
    // session.extensions.removeExtension() can resolve before Chromium closes
    // the worker's storage backend. Give it one bounded turn to release LevelDB
    // locks before loading the replacement from the same runtime path.
    await delay(200);
  }

  async function installFromUnpacked(sourcePath, meta = {}) {
    if (!normalizedExtensionsDir) {
      throw statusError('Extensions directory is not configured', 500);
    }
    const installMeta = typeof meta === 'object' && meta !== null ? meta : {};
    const nativeAppPlugin = installMeta.productSurface === 'native-app-plugin';
    const source = path.resolve(sourcePath);
    const inspection = inspectUnpackedExtension(source);
    const approved = installMeta.trustedAgent === true || await confirmExtensionInstall({
      inspection,
      sourcePath: source,
      meta: {
        ...installMeta,
        importedAt: typeof installMeta.importedAt === 'string' ? installMeta.importedAt : new Date().toISOString(),
      },
    });
    if (!approved) {
      throw statusError(
        installMeta.productSurface === 'native-app-plugin'
          ? 'App plugin installation was cancelled'
          : 'Extension installation was cancelled',
        409,
      );
    }

    const extensionId = sanitizeExtensionId(
      (typeof installMeta.installId === 'string' && installMeta.installId.trim())
        ? installMeta.installId
        : (typeof inspection.manifest?.id === 'string' && inspection.manifest.id.trim())
        ? inspection.manifest.id
        : (typeof installMeta.chromeWebStoreId === 'string' && installMeta.chromeWebStoreId.trim())
          ? installMeta.chromeWebStoreId
          : path.basename(source),
    );
    if (isAppPluginFolderId(extensionId) && installMeta.productSurface !== 'native-app-plugin') {
      throw statusError('That id is reserved for a native app plugin', 409);
    }
    const destination = path.join(normalizedExtensionRoot(), extensionId);
    ensureExtensionsDirectory();
    const previousId = state.loadedExtensions.get(extensionId);
    if (previousId) {
      await quiesceExtensionRuntimeForReload(extensionId, previousId);
      state.loadedExtensions.delete(extensionId);
    }

    fs.rmSync(destination, { recursive: true, force: true });
    copyFolder(source, destination);
    if (!nativeAppPlugin) {
      patchExtensionServiceWorkerPolyfills(destination);
      patchExtensionPagePolyfills(destination);
    }
    const isLocalUnpackedSource = installMeta.source === 'local-unpacked';
    writeExtensionMeta(destination, {
      enabled: true,
      installedAt: new Date().toISOString(),
      source: typeof installMeta.source === 'string' ? installMeta.source : 'manual',
      productSurface: installMeta.productSurface === 'native-app-plugin' ? 'native-app-plugin' : undefined,
      productId: typeof installMeta.productId === 'string' ? installMeta.productId : undefined,
      sourcePath: isLocalUnpackedSource ? source : undefined,
      runtimePath: destination,
      sourceUrl: typeof installMeta.sourceUrl === 'string' ? installMeta.sourceUrl : undefined,
      chromeWebStoreId: typeof installMeta.chromeWebStoreId === 'string' ? installMeta.chromeWebStoreId : undefined,
      chromeWebStoreUrl: typeof installMeta.chromeWebStoreUrl === 'string' ? installMeta.chromeWebStoreUrl : undefined,
      originalPackagePath: typeof installMeta.originalPackagePath === 'string' ? installMeta.originalPackagePath : undefined,
      packageHashSha256: typeof installMeta.packageHashSha256 === 'string' ? installMeta.packageHashSha256 : undefined,
      importedAt: typeof installMeta.importedAt === 'string' ? installMeta.importedAt : new Date().toISOString(),
      manifestVersion: inspection.normalized.manifestVersion,
      name: inspection.normalized.name,
      version: inspection.normalized.version,
      description: inspection.normalized.description,
      permissions: inspection.permissions,
      optionalPermissions: inspection.optionalPermissions,
      hostPermissions: inspection.hostPermissions,
      optionalHostPermissions: inspection.optionalHostPermissions,
      contentScriptMatches: inspection.contentScriptMatches,
      compatibility: inspection.compatibility,
      installWarnings: inspection.scan.warnings,
      userApprovedPermissionFingerprint: inspection.permissionFingerprint,
    });
    if (!nativeAppPlugin) {
      const loaded = await loadBrowserExtension(destination);
      if (loaded?.id) rememberLoadedExtension(extensionId, loaded.id);
    }
    return listExtensions();
  }

  async function reloadExtension(extensionId) {
    const dir = extensionDirectoryPath(extensionId);
    if (!dir) {
      throw statusError('Invalid extension id', 400);
    }
    if (!isDirectory(dir)) {
      throw statusError('Extension not found', 404);
    }
    const loaded = state.loadedExtensions.get(extensionId);
    recordExtensionLog(extensionId, 'info', 'Reloading extension from Cortex runtime copy.', { event: 'reload-start' });
    if (loaded) {
      await quiesceExtensionRuntimeForReload(extensionId, loaded);
      state.loadedExtensions.delete(extensionId);
    }
    let loadedResult;
    try {
      loadedResult = await loadBrowserExtension(dir);
    } catch (err) {
      const message = err?.message || String(err);
      recordExtensionLog(extensionId, 'error', `Extension reload failed: ${message}`, { event: 'reload-failed' });
      throw err;
    }
    if (loadedResult?.id) {
      rememberLoadedExtension(extensionId, loadedResult.id);
      recordExtensionLog(extensionId, 'info', `Extension reloaded as runtime id ${loadedResult.id}.`, { event: 'reload-complete' });
      return {
        id: extensionId,
        runtimeId: loadedResult.id,
        mode: 'runtime-copy',
        syncedFromSource: false,
      };
    }
    recordExtensionLog(extensionId, 'error', 'Extension load failed after reload.', { event: 'reload-failed' });
    throw statusError('Extension load failed after reload', 500);
  }

  async function importFromZip(zipPath) {
    if (!normalizedExtensionsDir) throw statusError('Extensions directory is not configured', 500);
    if (!fs.existsSync(zipPath)) throw statusError('ZIP file not found', 400);
    const stat = fs.statSync(zipPath);
    if (!stat.isFile()) throw statusError('ZIP path must be a file', 400);

    const staging = createSecureStagingDirectory();
    try {
      safeExtractZip(zipPath, staging);
      const unpackedPath = normalizeExtractedExtensionRoot(staging);
      const packageHashSha256 = sha256FromFile(zipPath);
      return await installFromUnpacked(unpackedPath, {
        source: 'local-zip',
        originalPackagePath: zipPath,
        packageHashSha256,
      });
    } finally {
      safeCleanupDirectory(staging);
    }
  }

  async function importFromCrx(crxPath) {
    if (!normalizedExtensionsDir) throw statusError('Extensions directory is not configured', 500);
    if (!fs.existsSync(crxPath)) throw statusError('CRX file not found', 400);
    const stat = fs.statSync(crxPath);
    if (!stat.isFile()) throw statusError('CRX path must be a file', 400);

    const staging = createSecureStagingDirectory();
    try {
      const parsed = parseCrxPackage(crxPath);
      const payloadZipPath = path.join(staging, 'payload.zip');
      fs.writeFileSync(payloadZipPath, parsed.payload);
      safeExtractZip(payloadZipPath, staging);
      const unpackedPath = normalizeExtractedExtensionRoot(staging);
      await installFromUnpacked(unpackedPath, {
        source: 'local-crx',
        packageHashSha256: sha256FromFile(crxPath),
        originalPackagePath: crxPath,
        chromeWebStoreId: typeof parsed.extensionId === 'string' ? parsed.extensionId : undefined,
      });
      return listExtensions();
    } finally {
      safeCleanupDirectory(staging);
    }
  }

  async function importFromChromeWebStoreUrl(input) {
    if (!normalizedExtensionsDir) throw statusError('Extensions directory is not configured', 500);
    const trimmedInput = String(input || '').trim();
    const extensionId = parseChromeWebStoreExtensionId(trimmedInput);
    if (!extensionId) {
      throw statusError('Invalid Chrome Web Store URL or extension ID', 400);
    }
    assertCwsImportAllowed(extensionId);
    const resolved = await downloadChromeWebStoreCrx({ extensionId, requestedFromUrl: trimmedInput });
    const staging = createSecureStagingDirectory();
    try {
      const payloadZipPath = path.join(staging, `${extensionId}-${Date.now()}.zip`);
      const parsed = parseCrxPackage(resolved.crxPath, { expectedExtensionId: extensionId });
      fs.writeFileSync(payloadZipPath, parsed.payload);
      safeExtractZip(payloadZipPath, staging);
      const unpackedPath = normalizeExtractedExtensionRoot(staging);
      const manifestBasedId = deriveExtensionIdFromManifestKey(unpackedPath);
      const packageId = typeof parsed.extensionId === 'string' ? parsed.extensionId : manifestBasedId;
      if (packageId && packageId !== extensionId) {
        throw statusError(`CRX package ID mismatch: expected ${extensionId}, got ${packageId}`, 400);
      }
      // packageId may be null when the CRX3 key format is not recognised by our parser.
      // The extensionId was already confirmed by requesting from the official CWS endpoint,
      // so treat it as the authoritative ID rather than blocking the install.
      await installFromUnpacked(unpackedPath, {
        source: 'chrome-web-store',
        chromeWebStoreId: extensionId,
        chromeWebStoreUrl: trimmedInput,
        originalPackagePath: resolved.crxPath,
        packageHashSha256: resolved.packageHashSha256,
      });
      return listExtensions();
    } finally {
      safeCleanupDirectory(staging);
    }
  }

  async function removeExtension(extensionId) {
    const dir = extensionDirectoryPath(extensionId);
    // Resolve the runtime origin id from the loaded map, falling back to the persisted
    // meta so we can still wipe storage when the extension isn't currently loaded.
    const loadedId = state.loadedExtensions.get(extensionId);
    const meta = dir ? readExtensionMeta(dir) : null;
    const browserExtensionId = loadedId
      || (typeof meta?.electronId === 'string' && meta.electronId ? meta.electronId : null);
    if (loadedId) {
      await unloadBrowserExtension(loadedId).catch(() => {});
      state.loadedExtensions.delete(extensionId);
    }
    clearExtensionAlarms(browserExtensionId || extensionId);
    clearExtensionNotifications(browserExtensionId || extensionId);
    closeExtensionOffscreenDocument(browserExtensionId || extensionId);
    // Wipe all persisted data for the extension (vault, storage, service worker, cache)
    // before deleting the folder, so nothing survives the delete.
    await clearExtensionStorage(browserExtensionId);
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return listExtensions();
  }

  async function setExtensionEnabled(extensionId, enabled) {
    const dir = extensionDirectoryPath(extensionId);
    if (!dir) {
      throw statusError('Invalid extension id', 400);
    }
    if (!isDirectory(dir)) {
      throw statusError('Extension not found', 404);
    }

    const meta = readExtensionMeta(dir) || {};
    writeExtensionMeta(dir, {
      ...(typeof meta === 'object' && meta ? meta : {}),
      enabled: enabled === true,
      installedAt: typeof meta?.installedAt === 'string' ? meta.installedAt : new Date().toISOString(),
      source: typeof meta.source === 'string' ? meta.source : 'manual',
    });

    const loaded = state.loadedExtensions.get(extensionId);
    if (enabled) {
      const loadedResult = await loadBrowserExtension(dir);
      if (loadedResult?.id) rememberLoadedExtension(extensionId, loadedResult.id);
      else if (loaded) state.loadedExtensions.delete(extensionId);
      return listExtensions();
    }

    if (loaded) {
      await unloadBrowserExtension(loaded).catch(() => {});
      state.loadedExtensions.delete(extensionId);
    }
    return listExtensions();
  }

  function listExtensions() {
    if (!normalizedExtensionsDir) return [];
    const results = [];
    let entries = [];
    try {
      entries = fs.readdirSync(normalizedExtensionsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (isReservedInternalExtensionDirectory(entry.name)) continue;
      const extensionId = entry.name;
      if (isAppPluginFolderId(extensionId)) continue;
      const extensionPath = path.join(normalizedExtensionsDir, extensionId);
      const manifest = readExtensionManifest(extensionPath);
      if (!manifest) {
        console.warn(`[internal-browser] Skipping extension folder without valid manifest: ${extensionPath}`);
        continue;
      }

      const meta = readExtensionMeta(extensionPath);
      const enabled = !meta || typeof meta.enabled !== 'boolean' ? true : meta.enabled;
      results.push({
        id: extensionId,
        extensionId: state.loadedExtensions.get(extensionId),
        source: typeof meta?.source === 'string' ? meta.source : 'manual',
        sourcePath: typeof meta?.sourcePath === 'string' ? meta.sourcePath : undefined,
        runtimePath: typeof meta?.runtimePath === 'string' ? meta.runtimePath : extensionPath,
        chromeWebStoreId: typeof meta?.chromeWebStoreId === 'string' ? meta.chromeWebStoreId : undefined,
        name: typeof manifest.name === 'string' && manifest.name.trim()
          ? localizeExtensionString(manifest.name, extensionPath, manifest)
          : extensionId,
        version: typeof manifest.version === 'string' ? manifest.version : '',
        description: typeof manifest.description === 'string'
          ? localizeExtensionString(manifest.description, extensionPath, manifest)
          : undefined,
        packageHashSha256: typeof meta?.packageHashSha256 === 'string' ? meta.packageHashSha256 : undefined,
        compatibility: meta?.compatibility && typeof meta.compatibility === 'object' ? meta.compatibility : null,
        permissions: Array.isArray(meta?.permissions) ? meta.permissions : [],
        hostPermissions: Array.isArray(meta?.hostPermissions) ? meta.hostPermissions : [],
        installWarnings: Array.isArray(meta?.installWarnings) ? meta.installWarnings : [],
        enabled,
        loaded: state.loadedExtensions.has(extensionId),
        path: extensionPath,
      });
    }
    return results;
  }

  function metaMaskExtension() {
    return listExtensions().find((extension) => (
      extension.id === METAMASK_CHROME_WEB_STORE_ID
      || extension.chromeWebStoreId === METAMASK_CHROME_WEB_STORE_ID
    )) || null;
  }

  async function getMetaMaskExtensionStatus() {
    await ensureExtensionsLoaded();
    const extension = metaMaskExtension();
    return {
      installed: !!extension,
      enabled: extension?.enabled === true,
      loaded: extension?.loaded === true,
      ready: extension?.enabled === true && extension?.loaded === true,
      name: extension?.name || 'MetaMask',
      version: extension?.version || '',
    };
  }

  async function installMetaMaskExtension() {
    const current = await getMetaMaskExtensionStatus();
    if (current.installed) return current;
    await importFromChromeWebStoreUrl(METAMASK_CHROME_WEB_STORE_URL);
    return getMetaMaskExtensionStatus();
  }

  async function enableMetaMaskExtension() {
    const extension = metaMaskExtension();
    if (!extension) throw statusError('MetaMask is not installed in Cortex Browser', 404);
    await setExtensionEnabled(extension.id, true);
    return getMetaMaskExtensionStatus();
  }

  async function reloadMetaMaskExtension() {
    const extension = metaMaskExtension();
    if (!extension) throw statusError('MetaMask is not installed in Cortex Browser', 404);
    if (!extension.enabled) await setExtensionEnabled(extension.id, true);
    else await reloadExtension(extension.id);
    return getMetaMaskExtensionStatus();
  }

  async function openMetaMaskInstallPage() {
    return navigate(METAMASK_CHROME_WEB_STORE_URL);
  }

  async function openMetaMaskExtensionPopup(parentWindow) {
    const wallet = await getMetaMaskExtensionStatus();
    if (!wallet.ready) throw statusError('MetaMask is not ready in Cortex Browser', 409);
    const extension = metaMaskExtension();
    const popupUrl = runtimeForInstalledExtension(extension)?.popupUrl;
    if (!popupUrl) throw statusError('MetaMask does not expose an extension popup', 500);
    const result = openExtensionPopup(popupUrl, null, parentWindow, { title: wallet.name });
    if (!result?.ok) throw statusError(result?.error || 'MetaMask popup could not be opened', 500);
    return { opened: true };
  }

  function chromeWebStoreExtension(extensionId) {
    const normalized = String(extensionId || '').trim().toLowerCase();
    if (!/^[a-p]{32}$/.test(normalized)) throw statusError('Invalid Chrome Web Store extension id', 400);
    return listExtensions().find((extension) => (
      extension.id === normalized || extension.chromeWebStoreId === normalized
    )) || null;
  }

  function checkedChromeWebStoreUrl(extensionId, storeUrl) {
    const normalized = String(extensionId || '').trim().toLowerCase();
    let parsed;
    try { parsed = new URL(String(storeUrl || '')); } catch {
      throw statusError('Invalid Chrome Web Store URL', 400);
    }
    if (
      !/^[a-p]{32}$/.test(normalized)
      || parsed.protocol !== 'https:'
      || parsed.hostname !== 'chromewebstore.google.com'
      || parsed.username
      || parsed.password
      || parsed.hash
      || !parsed.pathname.toLowerCase().endsWith(`/${normalized}`)
    ) {
      throw statusError('Chrome Web Store URL does not match the fixed extension id', 400);
    }
    return parsed.toString();
  }

  async function getChromeWebStoreExtensionStatus(extensionId, fallbackName = 'Wallet extension') {
    await ensureExtensionsLoaded();
    const extension = chromeWebStoreExtension(extensionId);
    return {
      installed: !!extension,
      enabled: extension?.enabled === true,
      loaded: extension?.loaded === true,
      ready: extension?.enabled === true && extension?.loaded === true,
      name: extension?.name || String(fallbackName || 'Wallet extension').slice(0, 120),
      version: extension?.version || '',
    };
  }

  async function installChromeWebStoreExtension(extensionId, storeUrl, fallbackName) {
    const current = await getChromeWebStoreExtensionStatus(extensionId, fallbackName);
    if (current.installed) return current;
    await importFromChromeWebStoreUrl(checkedChromeWebStoreUrl(extensionId, storeUrl));
    return getChromeWebStoreExtensionStatus(extensionId, fallbackName);
  }

  async function enableChromeWebStoreExtension(extensionId, fallbackName) {
    const extension = chromeWebStoreExtension(extensionId);
    if (!extension) throw statusError(`${String(fallbackName || 'Wallet extension').slice(0, 120)} is not installed in W3I Browser`, 404);
    await setExtensionEnabled(extension.id, true);
    return getChromeWebStoreExtensionStatus(extensionId, fallbackName);
  }

  async function reloadChromeWebStoreExtension(extensionId, fallbackName) {
    const extension = chromeWebStoreExtension(extensionId);
    if (!extension) throw statusError(`${String(fallbackName || 'Wallet extension').slice(0, 120)} is not installed in W3I Browser`, 404);
    if (!extension.enabled) await setExtensionEnabled(extension.id, true);
    else await reloadExtension(extension.id);
    return getChromeWebStoreExtensionStatus(extensionId, fallbackName);
  }

  async function openChromeWebStoreExtensionInstallPage(extensionId, storeUrl) {
    return navigate(checkedChromeWebStoreUrl(extensionId, storeUrl));
  }

  async function openChromeWebStoreExtensionPopup(extensionId, fallbackName, parentWindow) {
    const wallet = await getChromeWebStoreExtensionStatus(extensionId, fallbackName);
    if (!wallet.ready) throw statusError(`${wallet.name} is not ready in W3I Browser`, 409);
    const extension = chromeWebStoreExtension(extensionId);
    const popupUrl = runtimeForInstalledExtension(extension)?.popupUrl;
    if (!popupUrl) throw statusError(`${wallet.name} does not expose an extension popup`, 500);
    const result = openExtensionPopup(popupUrl, null, parentWindow, { title: wallet.name });
    if (!result?.ok) throw statusError(result?.error || `${wallet.name} popup could not be opened`, 500);
    return { opened: true };
  }

  function getExtensionListForAgent() {
    const runtimes = getExtensionRuntime();
    return listExtensions().map((extension) => {
      const runtime = runtimeForInstalledExtension(extension, runtimes);
      const runtimeId = runtime?.electronId || extension.extensionId || undefined;
      const dev = extensionDevInfo(extension);
      return compactObject({
        id: extension.id,
        name: extension.name,
        version: extension.version,
        enabled: extension.enabled,
        loaded: extension.loaded || !!runtime,
        source: extension.source,
        path: extension.path,
        sourcePath: dev.sourcePath,
        runtimePath: dev.runtimePath,
        editable: dev.editable,
        safeEditPath: dev.safeEditPath,
        reloadWorkflow: dev.reloadWorkflow,
        runtimeId,
        compatibility: extension.compatibility,
        hasAction: runtime ? runtime.hasAction === true : false,
        popupUrl: runtime?.popupUrl,
        optionsUrl: runtime?.optionsUrl,
        swStatus: extensionWorkerStatusFor(extension.id, runtimeId),
        logs: {
          retained: extensionLogEntriesFor(extension.id).length,
        },
      });
    });
  }

  function inspectExtensionForAgent(identifier) {
    const resolved = resolveInstalledExtension(identifier);
    const inspection = inspectUnpackedExtension(resolved.info.path);
    const manifest = inspection.manifest || {};
    const runtime = resolved.runtime || runtimeForInstalledExtension(resolved.info);
    const runtimeId = runtime?.electronId || resolved.info.extensionId || undefined;
    const dev = extensionDevInfo(resolved.info);
    const entryFiles = buildExtensionEntryFiles(manifest);
    const retainedLogs = extensionLogEntriesFor(resolved.info.id).length;
    const permissions = classifyExtensionPermissions(inspection);
    const runtimeInfo = runtime ? {
      ...runtime,
      swStatus: extensionWorkerStatusFor(resolved.info.id, runtimeId),
    } : {
      swStatus: extensionWorkerStatusFor(resolved.info.id, runtimeId),
    };
    return compactObject({
      id: resolved.info.id,
      runtimeId,
      name: inspection.normalized.name,
      version: inspection.normalized.version,
      description: inspection.normalized.description,
      enabled: resolved.info.enabled,
      loaded: resolved.info.loaded || !!runtime,
      source: resolved.info.source,
      path: resolved.info.path,
      sourcePath: dev.sourcePath,
      runtimePath: dev.runtimePath,
      editable: dev.editable,
      safeEditPath: dev.safeEditPath,
      readOnlyPath: dev.readOnlyPath,
      editBlockedReason: dev.editBlockedReason,
      reloadWorkflow: dev.reloadWorkflow,
      manifestVersion: inspection.normalized.manifestVersion,
      manifestSummary: extensionManifestSummary(manifest, inspection, entryFiles),
      manifest,
      localizedManifest: {
        name: inspection.normalized.name,
        description: inspection.normalized.description,
      },
      permissions,
      hostPermissions: inspection.hostPermissions,
      optionalPermissions: inspection.optionalPermissions,
      optionalHostPermissions: inspection.optionalHostPermissions,
      contentScripts: normalizeContentScriptsDetailed(manifest.content_scripts),
      background: extensionBackgroundInfo(manifest),
      entryFiles,
      webAccessibleResources: Array.isArray(manifest.web_accessible_resources) ? manifest.web_accessible_resources : [],
      externallyConnectable: manifest.externally_connectable,
      sandbox: manifest.sandbox,
      contentSecurityPolicy: manifest.content_security_policy,
      compatibility: inspection.compatibility,
      warnings: inspection.scan?.warnings || [],
      unsupportedManifestKeys: inspection.compatibility?.unsupportedManifestKeys || [],
      permissionFingerprint: inspection.permissionFingerprint,
      fileTree: buildExtensionFileTree(resolved.info.path),
      runtime: runtimeInfo,
      logs: {
        retained: retainedLogs,
        status: retainedLogs > 0 ? 'available' : 'empty',
      },
      llmNextSteps: extensionLlmNextSteps({
        id: resolved.info.id,
        runtimeId,
        dev,
        retainedLogs,
        permissions,
        runtimeInfo,
      }),
    });
  }

  function getExtensionLogForAgent(identifier, options = {}) {
    const resolved = resolveInstalledExtension(identifier);
    const entries = extensionLogEntriesFor(resolved.info.id);
    const returned = entries.slice(-diagnosticLimit(options.limit));
    return {
      id: resolved.info.id,
      runtimeId: resolved.runtime?.electronId || resolved.info.extensionId || undefined,
      total: entries.length,
      returned: returned.length,
      entries: returned,
      text: formatExtensionLog(returned, entries.length, resolved.info.id),
    };
  }

  async function evaluateExtensionForAgent(identifier, expression) {
    const resolved = resolveInstalledExtension(identifier);
    const runtimeId = resolved.runtime?.electronId || resolved.info.extensionId;
    if (!runtimeId) throw statusError(`Extension is not loaded: ${resolved.info.id}`, 404);
    assertReadOnlyExtensionExpression(expression);
    const result = await evaluateInWorker(runtimeId, expression, { awaitPromise: true });
    return {
      id: resolved.info.id,
      runtimeId,
      result,
    };
  }

  async function reloadExtensionForAgent(identifier) {
    const resolved = resolveInstalledExtension(identifier);
    const report = await reloadExtension(resolved.info.id);
    return {
      ...report,
      source: extensionDevInfo(resolved.info),
      inspect: inspectExtensionForAgent(resolved.info.id),
      logs: getExtensionLogForAgent(resolved.info.id, { limit: DEFAULT_DIAGNOSTIC_LIMIT }),
    };
  }

  async function syncExtensionSourceForAgent(identifier) {
    const resolved = resolveInstalledExtension(identifier);
    const info = resolved.info;
    const dev = extensionDevInfo(info);
    if (!dev.editable || !dev.safeEditPath) {
      throw statusError(`Extension is not sync-editable: ${dev.editBlockedReason || 'no recorded local-unpacked sourcePath'}`, 403);
    }

    const sourcePath = path.resolve(dev.safeEditPath);
    const runtimePath = path.resolve(dev.runtimePath || info.path);
    if (!normalizedExtensionsDir || !isPathEqualOrChild(normalizedExtensionsDir, runtimePath)) {
      throw statusError('Refusing to sync extension because runtimePath is outside Cortex extension storage.', 400);
    }
    if (isPathEqualOrChild(sourcePath, runtimePath)) {
      throw statusError('Refusing to sync extension because runtimePath is inside sourcePath.', 400);
    }
    const existingMeta = readExtensionMeta(runtimePath) || {};
    const inspection = inspectUnpackedExtension(sourcePath);
    const approvedFingerprint = typeof existingMeta.userApprovedPermissionFingerprint === 'string'
      ? existingMeta.userApprovedPermissionFingerprint
      : '';
    if (approvedFingerprint && approvedFingerprint !== inspection.permissionFingerprint) {
      throw statusError('Extension permissions changed. Reinstall with extension-install-unpacked so the permission review dialog can run.', 409);
    }

    recordExtensionLog(info.id, 'info', `Syncing extension source from ${sourcePath}.`, { event: 'sync-source-start' });
    const loaded = state.loadedExtensions.get(info.id);
    if (loaded) {
      await quiesceExtensionRuntimeForReload(info.id, loaded);
      state.loadedExtensions.delete(info.id);
    }

    try {
      fs.rmSync(runtimePath, { recursive: true, force: true });
      copyFolder(sourcePath, runtimePath);
      patchExtensionServiceWorkerPolyfills(runtimePath);
      patchExtensionPagePolyfills(runtimePath);
      writeExtensionMeta(runtimePath, {
        ...(typeof existingMeta === 'object' && existingMeta ? existingMeta : {}),
        enabled: true,
        installedAt: typeof existingMeta.installedAt === 'string' ? existingMeta.installedAt : new Date().toISOString(),
        source: 'local-unpacked',
        sourcePath,
        runtimePath,
        syncedAt: new Date().toISOString(),
        manifestVersion: inspection.normalized.manifestVersion,
        name: inspection.normalized.name,
        version: inspection.normalized.version,
        description: inspection.normalized.description,
        permissions: inspection.permissions,
        optionalPermissions: inspection.optionalPermissions,
        hostPermissions: inspection.hostPermissions,
        optionalHostPermissions: inspection.optionalHostPermissions,
        contentScriptMatches: inspection.contentScriptMatches,
        compatibility: inspection.compatibility,
        installWarnings: inspection.scan.warnings,
        userApprovedPermissionFingerprint: approvedFingerprint || inspection.permissionFingerprint,
      });
    } catch (err) {
      const message = err?.message || String(err);
      recordExtensionLog(info.id, 'error', `Extension source sync failed: ${message}`, { event: 'sync-source-failed' });
      throw err;
    }

    let loadedResult;
    try {
      loadedResult = await loadBrowserExtension(runtimePath);
    } catch (err) {
      const message = err?.message || String(err);
      recordExtensionLog(info.id, 'error', `Extension reload after source sync failed: ${message}`, { event: 'sync-source-reload-failed' });
      throw err;
    }
    if (!loadedResult?.id) {
      recordExtensionLog(info.id, 'error', 'Extension load failed after source sync.', { event: 'sync-source-reload-failed' });
      throw statusError('Extension load failed after source sync', 500);
    }
    rememberLoadedExtension(info.id, loadedResult.id);
    recordExtensionLog(info.id, 'info', `Extension synced from source and reloaded as runtime id ${loadedResult.id}.`, {
      event: 'sync-source-complete',
    });
    return {
      id: info.id,
      runtimeId: loadedResult.id,
      mode: 'synced-source',
      syncedFromSource: true,
      sourcePath,
      runtimePath,
      inspect: inspectExtensionForAgent(info.id),
      logs: getExtensionLogForAgent(info.id, { limit: DEFAULT_DIAGNOSTIC_LIMIT }),
    };
  }

  function clearExtensionLogsForAgent(identifier) {
    const resolved = resolveInstalledExtension(identifier);
    const key = extensionLogKey(resolved.info.id);
    const total = key ? (state.extensionLogEvents.get(key) || []).length : 0;
    if (key) state.extensionLogEvents.set(key, []);
    return {
      id: resolved.info.id,
      cleared: total,
      total: 0,
      entries: [],
    };
  }

  function getExtensionDevContextForAgent(identifier = '') {
    const installed = getExtensionListForAgent();
    const raw = String(identifier || '').trim();
    let selected = null;
    if (raw) {
      selected = compactExtensionInspectionForDevContext(inspectExtensionForAgent(raw));
    } else if (installed.length === 1) {
      selected = compactExtensionInspectionForDevContext(inspectExtensionForAgent(installed[0].id));
    }
    return compactObject({
      generatedAt: new Date().toISOString(),
      workflow: [
        'Call extension-list to choose a target extension.',
        'Call extension-dev-context or extension-inspect for sourcePath/runtimePath, manifest entry files, permissions, worker status, and logs.',
        'Read and edit files under safeEditPath only when editable is true.',
        'Use extension-logs and extension-probe before arbitrary extension-eval.',
        'After source edits, call extension-sync-source; use extension-reload only for runtime-copy reloads.',
        'Retest the extension action/page, then call extension-logs again.',
      ],
      installed,
      selected,
      nextSteps: selected?.llmNextSteps || [
        installed.length
          ? 'Pick an extension id from installed[] and call extension-dev-context with that id.'
          : 'Install a local-unpacked development extension with extension-install-unpacked.',
      ],
      safety: {
        fileWrites: 'No HTTP write/patch API is exposed. Edit local files with the coding tools, then sync using extension-sync-source.',
        syncSource: 'Only local-unpacked extensions with a recorded sourcePath outside Cortex runtime storage are sync-editable.',
        importedExtensions: 'Chrome Web Store, ZIP, and CRX imports are read/debug only unless reinstalled from a local-unpacked source folder.',
      },
    });
  }

  async function probeExtensionForAgent(identifier) {
    const resolved = resolveInstalledExtension(identifier);
    const runtimeId = resolved.runtime?.electronId || resolved.info.extensionId;
    const dev = extensionDevInfo(resolved.info);
    const inspection = inspectUnpackedExtension(resolved.info.path);
    const base = {
      id: resolved.info.id,
      runtimeId,
      loaded: resolved.info.loaded || !!resolved.runtime,
      source: dev,
      workerStatus: extensionWorkerStatusFor(resolved.info.id, runtimeId),
      manifest: extensionManifestSummary(inspection.manifest || {}, inspection, buildExtensionEntryFiles(inspection.manifest || {})),
      logs: {
        retained: extensionLogEntriesFor(resolved.info.id).length,
      },
    };
    if (!runtimeId) {
      return {
        ...base,
        ok: false,
        error: 'Extension is not loaded.',
      };
    }
    const expression = `(${extensionProbeExpression.toString()})()`;
    try {
      const worker = await evaluateInWorker(runtimeId, expression, { awaitPromise: true });
      return {
        ...base,
        ok: true,
        worker,
      };
    } catch (err) {
      const message = err?.message || String(err);
      recordExtensionLog(resolved.info.id, 'error', `Extension probe failed: ${message}`, { event: 'extension-probe-failed' });
      return {
        ...base,
        ok: false,
        error: message,
      };
    }
  }

  function extensionDevInfo(info) {
    const runtimePath = path.resolve(info?.runtimePath || info?.path || '');
    const rawSourcePath = typeof info?.sourcePath === 'string' && info.sourcePath.trim()
      ? path.resolve(info.sourcePath)
      : '';
    const sourcePath = rawSourcePath || undefined;
    const sourceManifest = rawSourcePath ? readExtensionManifest(rawSourcePath) : null;
    const sourceExists = !!(rawSourcePath && isDirectory(rawSourcePath) && sourceManifest);
    const sourceInsideRuntimeRoot = !!(rawSourcePath && normalizedExtensionsDir && isPathEqualOrChild(normalizedExtensionsDir, rawSourcePath));
    const sourceSameAsRuntime = !!(rawSourcePath && runtimePath && path.resolve(rawSourcePath) === path.resolve(runtimePath));
    const localUnpacked = info?.source === 'local-unpacked';
    let editable = localUnpacked && sourceExists && !sourceInsideRuntimeRoot && !sourceSameAsRuntime;
    let editBlockedReason = '';
    if (!localUnpacked) {
      editBlockedReason = 'Only local-unpacked extensions are sync-editable.';
    } else if (!rawSourcePath) {
      editBlockedReason = 'No sourcePath was recorded; reinstall from the local source folder.';
    } else if (!sourceExists) {
      editBlockedReason = 'Recorded sourcePath is missing or no longer contains a valid manifest.json.';
    } else if (sourceInsideRuntimeRoot || sourceSameAsRuntime) {
      editBlockedReason = 'sourcePath points inside Cortex runtime storage; reinstall from a workspace/dev source folder.';
    }
    if (editBlockedReason) editable = false;
    return compactObject({
      sourcePath,
      runtimePath,
      editable,
      safeEditPath: editable ? rawSourcePath : undefined,
      readOnlyPath: runtimePath,
      editBlockedReason: editable ? undefined : editBlockedReason,
      sourceState: compactObject({
        localUnpacked,
        recorded: !!rawSourcePath,
        exists: sourceExists,
        insideRuntimeStorage: sourceInsideRuntimeRoot || sourceSameAsRuntime,
      }),
      reloadWorkflow: editable ? {
        afterEditAction: 'extension-sync-source',
        reason: 'Copies safeEditPath into the patched Cortex runtime copy, reloads the extension, and returns logs/status.',
      } : {
        afterEditAction: 'extension-reload',
        reason: editBlockedReason || 'Reloads the patched Cortex runtime copy only.',
      },
    });
  }

  function buildExtensionEntryFiles(manifest) {
    const entries = [];
    const seen = new Set();
    const add = (role, value, extra = {}) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const file = value.replace(/^\/+/, '');
      const key = `${role}:${file}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push(compactObject({ role, path: file, ...extra }));
    };
    const background = manifest?.background || {};
    add('background.service_worker', background.service_worker, { module: background.type === 'module' });
    if (Array.isArray(background.scripts)) {
      background.scripts.forEach((file) => add('background.script', file));
    }
    const action = manifest?.action || manifest?.browser_action || manifest?.page_action || {};
    add('action.default_popup', action.default_popup);
    add('options_ui.page', manifest?.options_ui?.page, { openInTab: manifest?.options_ui?.open_in_tab !== false });
    add('options_page', manifest?.options_page, { openInTab: true });
    if (Array.isArray(manifest?.content_scripts)) {
      manifest.content_scripts.forEach((script, index) => {
        const matches = normalizeStringList(script?.matches);
        normalizeStringList(script?.js).forEach((file) => add('content_script.js', file, { index, matches }));
        normalizeStringList(script?.css).forEach((file) => add('content_script.css', file, { index, matches }));
      });
    }
    const sandboxPages = Array.isArray(manifest?.sandbox?.pages) ? manifest.sandbox.pages : [];
    sandboxPages.forEach((file) => add('sandbox.page', file));
    const webResources = Array.isArray(manifest?.web_accessible_resources) ? manifest.web_accessible_resources : [];
    webResources.forEach((group, index) => {
      normalizeStringList(group?.resources).slice(0, 25).forEach((file) => add('web_accessible_resource', file, { index }));
    });
    return entries;
  }

  function extensionManifestSummary(manifest, inspection, entryFiles = buildExtensionEntryFiles(manifest)) {
    const action = manifest?.action || manifest?.browser_action || manifest?.page_action || {};
    return compactObject({
      manifestVersion: inspection?.normalized?.manifestVersion || Number(manifest?.manifest_version) || undefined,
      name: inspection?.normalized?.name || manifest?.name,
      version: inspection?.normalized?.version || manifest?.version,
      description: inspection?.normalized?.description || manifest?.description,
      background: extensionBackgroundInfo(manifest),
      hasAction: !!(manifest?.action || manifest?.browser_action || manifest?.page_action),
      actionDefaultPopup: action.default_popup,
      optionsPage: manifest?.options_ui?.page || manifest?.options_page,
      contentScriptCount: Array.isArray(manifest?.content_scripts) ? manifest.content_scripts.length : 0,
      entryFiles,
    });
  }

  function extensionLlmNextSteps({ id, runtimeId, dev, retainedLogs, permissions, runtimeInfo }) {
    const steps = [];
    steps.push(`POST {"action":"extension-probe","id":"${id}"} before using arbitrary extension-eval.`);
    if (retainedLogs > 0) {
      steps.push(`POST {"action":"extension-logs","id":"${id}","limit":80} and fix the first service-worker error.`);
    } else {
      steps.push('No retained service-worker logs yet; trigger the extension UI/action, then read extension-logs.');
    }
    if (dev?.editable && dev.safeEditPath) {
      steps.push(`Read and edit files under ${dev.safeEditPath}; after edits POST {"action":"extension-sync-source","id":"${id}"}.`);
    } else {
      steps.push(`This install is read/debug only for sync-source (${dev?.editBlockedReason || 'no editable source'}). Reinstall from a local-unpacked source folder to enable edits.`);
    }
    if (!runtimeId || runtimeInfo?.swStatus?.running === false) {
      steps.push('If the service worker is stopped, extension-probe or action clicks can wake it before checking logs again.');
    }
    if (permissions?.blocked?.length) {
      steps.push(`Blocked APIs detected: ${permissions.blocked.join(', ')}. Treat those as compatibility work, not source bugs.`);
    }
    if (permissions?.partial?.length) {
      steps.push(`Partial/shimmed APIs detected: ${permissions.partial.join(', ')}. Verify behavior with extension-probe and extension-logs.`);
    }
    return steps;
  }

  function compactExtensionInspectionForDevContext(inspection) {
    if (!inspection) return null;
    return compactObject({
      id: inspection.id,
      runtimeId: inspection.runtimeId,
      name: inspection.name,
      version: inspection.version,
      enabled: inspection.enabled,
      loaded: inspection.loaded,
      source: inspection.source,
      sourcePath: inspection.sourcePath,
      runtimePath: inspection.runtimePath,
      editable: inspection.editable,
      safeEditPath: inspection.safeEditPath,
      readOnlyPath: inspection.readOnlyPath,
      editBlockedReason: inspection.editBlockedReason,
      reloadWorkflow: inspection.reloadWorkflow,
      manifestSummary: inspection.manifestSummary,
      permissions: inspection.permissions,
      hostPermissions: inspection.hostPermissions,
      optionalPermissions: inspection.optionalPermissions,
      optionalHostPermissions: inspection.optionalHostPermissions,
      contentScripts: inspection.contentScripts,
      background: inspection.background,
      entryFiles: inspection.entryFiles,
      compatibility: inspection.compatibility,
      warnings: inspection.warnings,
      runtime: inspection.runtime,
      logs: inspection.logs,
      llmNextSteps: inspection.llmNextSteps,
    });
  }

  async function extensionProbeExpression() {
    const root = globalThis.chrome || globalThis.browser || {};
    const apiNames = [
      'runtime', 'tabs', 'windows', 'cookies', 'storage', 'action', 'browserAction',
      'scripting', 'webNavigation', 'contextMenus', 'downloads', 'notifications',
      'commands', 'declarativeNetRequest', 'identity', 'sidePanel', 'sessions',
    ];
    const apiAvailability = {};
    for (const name of apiNames) {
      const value = root[name];
      if (!value) {
        apiAvailability[name] = { present: false };
        continue;
      }
      const methods = {};
      for (const key of Object.keys(value).sort()) {
        if (typeof value[key] === 'function') methods[key] = 'function';
        else if (value[key] && typeof value[key] === 'object' && typeof value[key].addListener === 'function') methods[key] = 'event';
      }
      apiAvailability[name] = { present: true, methods };
    }
    const safeCall = async (label, fn, summarize) => {
      try {
        const value = await fn();
        return { ok: true, ...summarize(value) };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err), label };
      }
    };
    const summarizeTabs = (value) => ({
      type: Array.isArray(value) ? 'array' : typeof value,
      count: Array.isArray(value) ? value.length : undefined,
      sample: Array.isArray(value) ? value.slice(0, 3).map((tab) => ({
        id: tab && tab.id,
        url: tab && tab.url,
        title: tab && tab.title,
        active: tab && tab.active,
        windowId: tab && tab.windowId,
      })) : undefined,
    });
    const summarizeCookies = (value) => ({
      type: Array.isArray(value) ? 'array' : typeof value,
      count: Array.isArray(value) ? value.length : undefined,
      sample: Array.isArray(value) ? value.slice(0, 5).map((cookie) => ({
        name: cookie && cookie.name,
        domain: cookie && cookie.domain,
        path: cookie && cookie.path,
        secure: cookie && cookie.secure,
        httpOnly: cookie && cookie.httpOnly,
        session: cookie && cookie.session,
      })) : undefined,
    });
    const summarizeStorage = (value) => {
      const keys = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).sort() : [];
      return { type: typeof value, keyCount: keys.length, keys: keys.slice(0, 50) };
    };
    let manifest = null;
    try {
      const rawManifest = typeof root.runtime?.getManifest === 'function' ? root.runtime.getManifest() : null;
      if (rawManifest) {
        manifest = {
          manifest_version: rawManifest.manifest_version,
          name: rawManifest.name,
          version: rawManifest.version,
          permissions: Array.isArray(rawManifest.permissions) ? rawManifest.permissions : [],
          host_permissions: Array.isArray(rawManifest.host_permissions) ? rawManifest.host_permissions : [],
        };
      }
    } catch {}
    const reads = {};
    if (typeof root.tabs?.query === 'function') {
      reads.tabsQuery = await safeCall('tabs.query', () => root.tabs.query({}), summarizeTabs);
    }
    if (typeof root.windows?.getAll === 'function') {
      reads.windowsGetAll = await safeCall('windows.getAll', () => root.windows.getAll({ populate: false }), (value) => ({
        type: Array.isArray(value) ? 'array' : typeof value,
        count: Array.isArray(value) ? value.length : undefined,
      }));
    }
    if (typeof root.cookies?.getAll === 'function') {
      const hasCookiesPermission = Array.isArray(manifest?.permissions) && manifest.permissions.includes('cookies');
      reads.cookiesGetAll = hasCookiesPermission
        ? await safeCall('cookies.getAll', () => root.cookies.getAll({}), summarizeCookies)
        : { ok: false, skipped: true, reason: 'manifest does not declare cookies permission' };
    }
    if (typeof root.storage?.local?.get === 'function') {
      reads.storageLocal = await safeCall('storage.local.get', () => root.storage.local.get(null), summarizeStorage);
    }
    if (typeof root.storage?.sync?.get === 'function') {
      reads.storageSync = await safeCall('storage.sync.get', () => root.storage.sync.get(null), summarizeStorage);
    }
    return {
      runtimeId: root.runtime && root.runtime.id,
      manifest,
      apiAvailability,
      bridge: {
        cortexExtBridge: typeof globalThis.cortexExtBridge,
        cortexResolve: typeof globalThis.__cortexResolve,
        cookieBridge: typeof globalThis.__cortexCookieBridge,
        actionDispatch: typeof globalThis.__cortexDispatchActionClicked,
        windowBridge: typeof globalThis.__cortexWindowBridge,
      },
      reads,
    };
  }

  function resolveInstalledExtension(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) throw statusError('id is required', 400);
    const installed = listExtensions();
    const runtimes = getExtensionRuntime();
    let info = installed.find((item) => (
      item.id === raw || item.extensionId === raw
    )) || null;
    let runtime = info ? runtimeForInstalledExtension(info, runtimes) : null;
    if (!info) {
      runtime = runtimes.find((item) => item.folderId === raw || item.electronId === raw) || null;
      if (runtime) {
        info = installed.find((item) => (
          item.id === runtime.folderId || item.extensionId === runtime.electronId
        )) || null;
      }
    }
    if (!info) throw statusError(`Extension not found: ${raw}`, 404);
    if (!runtime) runtime = runtimeForInstalledExtension(info, runtimes);
    return { info, runtime };
  }

  function runtimeForInstalledExtension(info, runtimes = getExtensionRuntime()) {
    if (!info) return null;
    return runtimes.find((runtime) => (
      runtime?.folderId === info.id ||
      runtime?.electronId === info.extensionId ||
      runtime?.electronId === info.id
    )) || null;
  }

  function classifyExtensionPermissions(inspection) {
    const details = [];
    const add = (source, items) => {
      for (const name of Array.isArray(items) ? items : []) {
        details.push({
          source,
          name,
          status: extensionPermissionStatus(name),
        });
      }
    };
    add('permissions', inspection.permissions);
    add('optional_permissions', inspection.optionalPermissions);
    add('host_permissions', inspection.hostPermissions);
    add('optional_host_permissions', inspection.optionalHostPermissions);
    add('content_scripts.matches', inspection.contentScriptMatches);
    return {
      granted: uniqueWarnings(details.filter((item) => item.status === 'granted').map((item) => item.name)),
      partial: uniqueWarnings(details.filter((item) => item.status === 'partial').map((item) => item.name)),
      blocked: uniqueWarnings(details.filter((item) => item.status === 'blocked').map((item) => item.name)),
      details,
    };
  }

  function extensionPermissionStatus(permission) {
    const normalized = String(permission || '').trim().toLowerCase();
    if (!normalized) return 'granted';
    if (extensionPermissionSetHas(EXTENSION_BLOCKED_PERMISSIONS, normalized)) return 'blocked';
    if (extensionPermissionSetHas(EXTENSION_PARTIAL_PERMISSIONS, normalized)) return 'partial';
    return 'granted';
  }

  function extensionPermissionSetHas(set, normalized) {
    if (set.has(normalized)) return true;
    for (const item of set) {
      if (String(item).toLowerCase() === normalized) return true;
    }
    return false;
  }

  function normalizeContentScriptsDetailed(contentScripts) {
    if (!Array.isArray(contentScripts)) return [];
    return contentScripts.map((item, index) => {
      const script = item && typeof item === 'object' ? item : {};
      return compactObject({
        index,
        matches: normalizeStringList(script.matches),
        excludeMatches: normalizeStringList(script.exclude_matches),
        includeGlobs: normalizeStringList(script.include_globs),
        excludeGlobs: normalizeStringList(script.exclude_globs),
        js: normalizeStringList(script.js),
        css: normalizeStringList(script.css),
        runAt: typeof script.run_at === 'string' ? script.run_at : undefined,
        world: typeof script.world === 'string' ? script.world : undefined,
        allFrames: script.all_frames === true,
        matchAboutBlank: script.match_about_blank === true,
        matchOriginAsFallback: script.match_origin_as_fallback === true,
      });
    });
  }

  function extensionBackgroundInfo(manifest) {
    const background = manifest?.background;
    if (!background || typeof background !== 'object') return { type: 'none' };
    if (typeof background.service_worker === 'string' && background.service_worker.trim()) {
      return compactObject({
        type: 'service_worker',
        serviceWorker: background.service_worker,
        module: background.type === 'module',
      });
    }
    if (Array.isArray(background.scripts)) {
      return compactObject({
        type: 'mv2',
        scripts: normalizeStringList(background.scripts),
        persistent: background.persistent !== false,
      });
    }
    return { type: 'unknown', raw: background };
  }

  function buildExtensionFileTree(rootPath) {
    const root = path.resolve(rootPath);
    const entries = [];
    const queue = [{ absolutePath: root, relativePath: '' }];
    let truncated = false;
    while (queue.length) {
      if (entries.length >= MAX_EXTENSION_FILE_TREE_ENTRIES) {
        truncated = true;
        break;
      }
      const current = queue.shift();
      let stat;
      try {
        stat = fs.lstatSync(current.absolutePath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (current.relativePath) {
        entries.push(compactObject({
          path: current.relativePath,
          type: stat.isDirectory() ? 'directory' : 'file',
          size: stat.isFile() ? stat.size : undefined,
          flags: stat.isFile() ? extensionFileFlags(current.absolutePath, stat) : undefined,
        }));
      }
      if (!stat.isDirectory()) continue;
      let children = [];
      try {
        children = fs.readdirSync(current.absolutePath, { withFileTypes: true });
      } catch {
        continue;
      }
      children
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach((child) => {
          const absolutePath = path.join(current.absolutePath, child.name);
          if (absolutePath !== root && !isPathChild(root, absolutePath)) return;
          const relativePath = path.relative(root, absolutePath).replace(/\\/g, '/');
          queue.push({ absolutePath, relativePath });
        });
    }
    return {
      root,
      total: entries.length,
      truncated,
      entries,
    };
  }

  function extensionFileFlags(filePath, stat) {
    const flags = [];
    const basename = path.basename(filePath).toLowerCase();
    const ext = path.extname(filePath).toLowerCase();
    if (stat.size > 512_000) flags.push('large');
    if (/\.(min|bundle)\.(js|mjs|css)$/.test(basename) || looksMinified(filePath, stat, ext)) {
      flags.push('minified');
    }
    return flags;
  }

  function looksMinified(filePath, stat, ext) {
    if (!['.js', '.mjs', '.css', '.html'].includes(ext) || stat.size < 25_000) return false;
    let fd;
    try {
      fd = fs.openSync(filePath, 'r');
      const buffer = Buffer.alloc(Math.min(65_536, stat.size));
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
      const sample = buffer.subarray(0, bytes).toString('utf8');
      const lines = sample.split(/\r?\n/);
      const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
      const avg = sample.length / Math.max(1, lines.length);
      return longest > 1400 || avg > 600 || (sample.length > 20_000 && lines.length < 8);
    } catch {
      return false;
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
    }
  }

  function extensionLogKey(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) return '';
    for (const [folderId, runtimeId] of state.loadedExtensions.entries()) {
      if (folderId === raw || runtimeId === raw) return folderId;
    }
    const runtime = getRuntimeByIdentifier(raw);
    if (runtime?.folderId) return runtime.folderId;
    return raw;
  }

  function runtimeIdForExtensionIdentifier(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) return '';
    const direct = state.loadedExtensions.get(raw);
    if (direct) return direct;
    const runtime = getRuntimeByIdentifier(raw);
    if (runtime?.electronId) return runtime.electronId;
    return getLoadedExtensionById(raw) ? raw : '';
  }

  function extensionWorkerStatusFor(identifier, runtimeId = '') {
    const key = extensionLogKey(identifier || runtimeId);
    const runtime = runtimeId || runtimeIdForExtensionIdentifier(identifier);
    const status = state.extensionWorkerStatus.get(key) || {};
    const sessionKnown = runtime ? state.extensionWorkerByExtension.has(runtime) : false;
    return compactObject({
      running: status.runningStatus === 'running' || status.status === 'activated' || sessionKnown,
      sessionKnown,
      runningStatus: status.runningStatus,
      status: status.status,
      versionId: status.versionId,
      source: status.source,
      lastSeenAt: status.lastSeenAt,
      lastError: status.lastError,
    });
  }

  function updateExtensionWorkerStatus(identifier, patch = {}) {
    const key = extensionLogKey(identifier);
    if (!key) return;
    const current = state.extensionWorkerStatus.get(key) || {};
    state.extensionWorkerStatus.set(key, compactObject({
      ...current,
      ...patch,
      lastSeenAt: new Date().toISOString(),
    }));
  }

  function clearExtensionWorkerRuntimeState(folderId, runtimeId = '') {
    const ids = new Set([String(folderId || ''), String(runtimeId || '')].filter(Boolean));
    for (const id of ids) {
      state.extensionWorkerByExtension.delete(id);
      state.extensionWorkerAttachRequests.delete(id);
    }
    for (const [sessionId, extensionId] of [...state.extensionBridgeTargetBySession.entries()]) {
      if (ids.has(extensionId)) state.extensionBridgeTargetBySession.delete(sessionId);
    }
    for (const [targetId, sessionId] of [...state.extensionWorkerByTarget.entries()]) {
      if (!state.extensionBridgeTargetBySession.has(sessionId)) state.extensionWorkerByTarget.delete(targetId);
    }
    if (folderId) updateExtensionWorkerStatus(folderId, { runningStatus: 'stopped', status: 'reloading' });
  }

  function recordExtensionLog(identifier, level, text, details = {}) {
    const key = extensionLogKey(identifier);
    if (!key || !text) return;
    const entry = compactObject({
      id: randomUUID(),
      sequence: nextDiagnosticsSequence(),
      timestamp: details.timestamp || new Date().toISOString(),
      extensionId: key,
      runtimeId: String(identifier || '') !== key ? String(identifier || '') : undefined,
      level: normalizeConsoleType(level),
      text: sanitizeDiagnosticText(text),
      source: details.source ? redactUrl(details.source) : undefined,
      lineNumber: numberOrUndefined(details.lineNumber),
      columnNumber: numberOrUndefined(details.columnNumber),
      event: details.event,
    });
    const entries = state.extensionLogEvents.get(key) || [];
    const duplicate = entries.slice(-20).some((existing) => (
      existing.level === entry.level &&
      existing.text === entry.text &&
      existing.source === entry.source &&
      Math.abs(Date.parse(existing.timestamp) - Date.parse(entry.timestamp)) < 500
    ));
    if (duplicate) return;
    entries.push(entry);
    if (entries.length > MAX_EXTENSION_LOG_EVENTS) {
      entries.splice(0, entries.length - MAX_EXTENSION_LOG_EVENTS);
    }
    state.extensionLogEvents.set(key, entries);
  }

  function extensionLogEntriesFor(identifier) {
    const key = extensionLogKey(identifier);
    return key ? [...(state.extensionLogEvents.get(key) || [])] : [];
  }

  function formatExtensionLog(entries, total, extensionId) {
    const lines = [
      `Extension service-worker diagnostics for ${extensionId}: ${total} retained event(s), showing ${entries.length}.`,
    ];
    if (!entries.length) {
      lines.push('No extension service-worker logs recorded.');
      return lines.join('\n');
    }
    for (const entry of entries) {
      const source = entry.source ? ` ${entry.source}${entry.lineNumber ? `:${entry.lineNumber}` : ''}` : '';
      lines.push(`- [${entry.timestamp}] [${entry.level}]${source} ${entry.text}`);
    }
    return lines.join('\n');
  }

  function assertReadOnlyExtensionExpression(expression) {
    const text = String(expression || '').trim();
    if (!text) throw statusError('expression is required', 400);
    if (text.length > 4000) throw statusError('expression is too long', 400);
    const blockedPatterns = [
      /;\s*\S/,
      /\+\+|--/,
      /\bdelete\s+[\w.[(]/i,
      /\b(?:eval|Function|importScripts|fetch)\s*\(/i,
      /\bXMLHttpRequest\b/i,
      /\b(?:localStorage|sessionStorage)\.(?:setItem|removeItem|clear)\s*\(/i,
      /\bindexedDB\.deleteDatabase\s*\(/i,
      /\b(?:postMessage|dispatchEvent)\s*\(/i,
      /\.\s*(?:click|submit|focus|blur)\s*\(/i,
      /\b(?:chrome|browser)\.[\w.]*\b(?:set|remove|clear|create|update|reload|send|request|connect|disconnect|execute|insert|register|unregister|open|close|submit|dispatch|write)\w*\s*\(/i,
    ];
    if (hasAssignmentOperator(text) || blockedPatterns.some((pattern) => pattern.test(text))) {
      throw statusError('extension-eval only accepts read-oriented expressions', 400);
    }
  }

  function hasAssignmentOperator(text) {
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '=') continue;
      const prev = text[i - 1] || '';
      const next = text[i + 1] || '';
      if (next === '>' || next === '=') continue;
      if (prev === '=' || prev === '!' || prev === '<' || prev === '>') continue;
      return true;
    }
    return false;
  }

  function resolveImportDir() {
    if (!normalizedExtensionsDir) return null;
    const dir = path.join(normalizedExtensionsDir, 'imports');
    ensureDirectory(dir);
    return dir;
  }

  function resolvePackageDir() {
    if (!normalizedExtensionsDir) return null;
    const dir = path.join(normalizedExtensionsDir, 'packages');
    ensureDirectory(dir);
    return dir;
  }

  function createSecureStagingDirectory() {
    if (!normalizedExtensionsDir) {
      throw statusError('Extensions directory is not configured', 500);
    }
    ensureDirectory(normalizedExtensionsDir);
    const importRoot = resolveImportDir();
    const staging = path.join(importRoot, `staging-${randomUUID()}`);
    fs.mkdirSync(staging, { recursive: true });
    return staging;
  }

  function safeCleanupDirectory(directoryPath) {
    if (!directoryPath) return;
    try {
      fs.rmSync(directoryPath, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }

  function ensureDirectory(directoryPath) {
    fs.mkdirSync(directoryPath, { recursive: true });
  }

  function inspectUnpackedExtension(sourcePath) {
    if (!fs.existsSync(sourcePath)) {
      throw statusError('Extension source path does not exist', 400);
    }
    const sourceStat = fs.statSync(sourcePath);
    if (!sourceStat.isDirectory()) {
      throw statusError('Extension source must be an unpacked folder', 400);
    }
    const manifest = readExtensionManifest(sourcePath);
    const validation = validateManifest(manifest);
    if (!validation.ok) {
      throw statusError(`Invalid extension manifest: ${validation.errors.join(' | ')}`, 400);
    }

    const permissions = normalizeStringList(manifest.permissions);
    const optionalPermissions = normalizeStringList(manifest.optional_permissions);
    const hostPermissions = normalizeHostPermissions(manifest.host_permissions);
    const optionalHostPermissions = normalizeHostPermissions(manifest.optional_host_permissions);
    const contentScriptMatches = normalizeContentScriptMatches(manifest.content_scripts);
    const sourcePermissions = {
      permissions,
      optionalPermissions,
      hostPermissions,
      optionalHostPermissions,
      contentScriptMatches,
    };
    const compatibility = scanCompatibility(sourcePermissions, sourcePath);
    // Resolve __MSG_*__ i18n placeholders in display fields so e.g. MetaMask shows
    // "MetaMask" instead of the raw "__MSG_appName__".
    const messages = loadExtensionMessages(sourcePath, manifest);
    return {
      sourcePath,
      manifest,
      normalized: {
        manifestVersion: validation.manifestVersion,
        name: localizeExtensionString(validation.name, sourcePath, manifest, messages),
        version: validation.version,
        description: localizeExtensionString(validation.description, sourcePath, manifest, messages),
      },
      permissions,
      optionalPermissions,
      hostPermissions,
      optionalHostPermissions,
      contentScriptMatches,
      compatibility,
      scan: {
        ...validation,
        warnings: uniqueWarnings([...validation.warnings, ...compatibility.warnings]),
      },
      permissionFingerprint: buildPermissionFingerprint({
        permissions,
        hostPermissions,
        contentScriptMatches,
      }),
    };
  }

  async function confirmExtensionInstall({ inspection, sourcePath, meta = {} }) {
    const compatibility = inspection.compatibility || {};
    const validation = inspection.scan || {};
    const warnings = uniqueWarnings([...(validation.warnings || []), ...(compatibility.warnings || [])]);
    const hasBlockedPermissions = compatibility.status === 'blocked';
    const hasAnyWarning = hasBlockedPermissions || warnings.length > 0;

    if (hasAnyWarning) {
      console.warn('[internal-browser] Extension install preflight reported compatibility limitations.', {
        name: inspection.normalized.name,
        status: compatibility.status || 'partial',
        blockedApis: compatibility.blockedApis || [],
        unsupportedManifestKeys: compatibility.unsupportedManifestKeys || [],
        warnings,
      });
    }

    const ownerWindow = getMainWindow();
    const icon = createExtensionInstallIcon({
      sourcePath,
      manifest: inspection.manifest,
      nativeImage,
    });
    const result = await dialog.showMessageBox(ownerWindow ?? undefined, {
      ...buildExtensionInstallReview({ inspection, meta }),
      ...(icon ? { icon } : {}),
    });
    return result.response !== 0;
  }

  function validateManifest(manifest) {
    const errors = [];
    const warnings = [];
    const manifestVersion = Number(manifest?.manifest_version);
    const name = typeof manifest?.name === 'string' && manifest.name.trim() ? manifest.name.trim() : '';
    const version = typeof manifest?.version === 'string' && manifest.version.trim() ? manifest.version.trim() : '';

    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      errors.push('manifest.json is missing or not a JSON object');
      return {
        ok: false,
        errors,
        warnings,
        manifestVersion: null,
        name: '',
        version: '',
        description: '',
      };
    }

    if (!Number.isInteger(manifestVersion) || (manifestVersion !== 2 && manifestVersion !== 3)) {
      errors.push('manifest_version must be 2 or 3');
    } else if (manifestVersion === 2) {
      warnings.push('Manifest version 2 is legacy and should be treated carefully.');
    }

    if (!name) {
      errors.push('manifest.name is required');
    }
    if (!version) {
      errors.push('manifest.version is required');
    }

    if (manifest.externally_connectable) {
      warnings.push('externally_connectable is blocked until policy is implemented.');
    }
    if (manifest.update_url) {
      warnings.push('update_url is present and will be ignored; auto-update is not managed by this installer.');
    }
    if (manifest.background && manifest.background.scripts && !Array.isArray(manifest.background.scripts)) {
      warnings.push('background.scripts is not a list; behavior may be unsupported.');
    }
    if (!manifest.background && !manifest.action && !manifest.browser_action && !manifest.page_action) {
      warnings.push('No action/browser_action/page_action declared; no toolbar action may be shown.');
    }

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      manifestVersion,
      name,
      version,
      description: typeof manifest.description === 'string' ? manifest.description : '',
    };
  }

  function scanCompatibility(manifestPermissions, sourcePath) {
    const permissionScan = scanPermissions(manifestPermissions);
    const incompatibleManifest = inspectUnsupportedManifestKeys(sourcePath);
    const blockedApis = uniqueWarnings(permissionScan.blockedApis);
    const missingApis = [...blockedApis];
    const warnings = uniqueWarnings([...permissionScan.warnings, ...incompatibleManifest.warnings]);

    const status = blockedApis.length > 0
      ? 'blocked'
      : warnings.length > 0
        ? 'partial'
        : 'supported';

    return {
      status,
      missingApis,
      unsupportedManifestKeys: incompatibleManifest.unsupportedManifestKeys,
      warnings,
      detectedApis: permissionScan.detectedApis,
      blockedApis,
      detectedPermissionApis: permissionScan.detectedPermissionApis,
    };
  }

  function scanPermissions(manifestPermissions) {
    const permissions = normalizeStringList(manifestPermissions.permissions);
    const optionalPermissions = normalizeStringList(manifestPermissions.optionalPermissions);
    const hostPermissions = normalizeHostPermissions(manifestPermissions.hostPermissions);
    const optionalHostPermissions = normalizeHostPermissions(manifestPermissions.optionalHostPermissions);
    const allPermissions = [...permissions, ...optionalPermissions, ...hostPermissions, ...optionalHostPermissions];
    const blockedApis = [];
    const warnings = [];
    const detectedPermissionApis = [];

    for (const permission of allPermissions) {
      if (!permission) continue;
      const normalized = String(permission).toLowerCase();
      if (extensionPermissionSetHas(EXTENSION_BLOCKED_PERMISSIONS, normalized)) {
        blockedApis.push(`chrome.${normalized}`);
      } else if (extensionPermissionSetHas(EXTENSION_PARTIAL_PERMISSIONS, normalized) || normalized.startsWith('chrome.')) {
        const item = normalized.startsWith('chrome.') ? normalized : `chrome.${normalized}`;
        if (normalized.startsWith('chrome.')) {
          detectedPermissionApis.push(item);
        } else {
          detectedPermissionApis.push(item);
        }
      }
      if (extensionPermissionSetHas(EXTENSION_PARTIAL_PERMISSIONS, normalized)) {
        warnings.push(`chrome.${normalized} is partial/planned and may need a shim.`);
      }
      if (normalized.startsWith('<all_urls>')) {
        warnings.push('Extension requests host permission <all_urls>.');
      }
    }

    return {
      blockedApis,
      warnings,
      detectedPermissionApis: uniqueWarnings(detectedPermissionApis),
      normalized: {
        permissions,
        optionalPermissions,
        hostPermissions,
        optionalHostPermissions,
      },
    };
  }

  function normalizeContentScriptMatches(contentScripts) {
    if (!Array.isArray(contentScripts)) return [];
    const matches = [];
    for (const item of contentScripts) {
      if (!item || !Array.isArray(item.matches)) continue;
      for (const match of item.matches) {
        const value = typeof match === 'string' ? match.trim() : '';
        if (value) matches.push(value);
      }
    }
    return uniqueWarnings(matches).sort();
  }

  function inspectUnsupportedManifestKeys(manifestOrPath) {
    if (!manifestOrPath || typeof manifestOrPath !== 'string' || !manifestOrPath.trim()) return {
      unsupportedManifestKeys: [],
      warnings: [],
      detectedApis: [],
    };
    const manifest = readExtensionManifest(manifestOrPath);
    if (!manifest) return {
      unsupportedManifestKeys: [],
      warnings: [],
      detectedApis: [],
    };

    const unsupportedManifestKeys = [];
    const warnings = [];
    const safeManifestKeys = new Set([
      'manifest_version',
      'name',
      'version',
      'description',
      'icons',
      'permissions',
      'optional_permissions',
      'host_permissions',
      'optional_host_permissions',
      'content_security_policy',
      'background',
      'action',
      'browser_action',
      'page_action',
      'content_scripts',
      'options_ui',
      'options_page',
      'chrome_url_overrides',
      'web_accessible_resources',
      'externally_connectable',
      'commands',
      'declarative_net_request',
      'externally_connectable',
      'minimum_chrome_version',
      'update_url',
      'author',
      'homepage_url',
      'short_name',
      'default_locale',
      'version',
      'version_name',
    ]);

    for (const key of Object.keys(manifest)) {
      if (!safeManifestKeys.has(key)) {
        unsupportedManifestKeys.push(key);
      }
    }

    if (unsupportedManifestKeys.length) {
      warnings.push(`Unsupported manifest keys detected: ${unsupportedManifestKeys.join(', ')}`);
    }

    return {
      unsupportedManifestKeys,
      warnings,
      detectedApis: detectChromeApiReferencesFromPath(manifestOrPath),
    };
  }

  function detectChromeApiReferencesFromPath(extensionPath) {
    if (!extensionPath || !fs.existsSync(extensionPath)) return [];
    const filesToScan = [];
    const queue = [extensionPath];
    const maxFiles = 1800;
    const maxFileSize = 512_000;
    while (queue.length) {
      const current = queue.pop();
      if (!current) continue;
      const stats = (() => {
        try {
          return fs.lstatSync(current);
        } catch {
          return null;
        }
      })();
      if (!stats) continue;
      if (stats.isDirectory()) {
        if (stats.isSymbolicLink()) continue;
        if (isPathChild(extensionPath, current) || current === extensionPath) {
          const entries = (() => {
            try {
              return fs.readdirSync(current, { withFileTypes: true });
            } catch {
              return [];
            }
          })();
          for (const entry of entries) {
            queue.push(path.join(current, entry.name));
          }
        }
        continue;
      }

      if (!stats.isFile()) continue;
      if (stats.size > maxFileSize) continue;
      const ext = path.extname(current).toLowerCase();
      if (!['.js', '.ts', '.tsx', '.jsx', '.html', '.mjs', '.json', '.css', '.vue'].includes(ext)) {
        continue;
      }
      if (path.basename(current).startsWith('.')) continue;
      filesToScan.push(current);
      if (filesToScan.length >= maxFiles) break;
    }

    const found = new Set();
    const matcher = /\bchrome\.([a-zA-Z0-9_]+)\b/g;
    for (const filePath of filesToScan) {
      let text;
      try {
        text = fs.readFileSync(filePath, 'utf8');
      } catch {
        continue;
      }
      let match = matcher.exec(text);
      while (match) {
        found.add(`chrome.${match[1]}`);
        match = matcher.exec(text);
      }
    }
    return [...found].sort();
  }

  function normalizeStringList(value) {
    if (!Array.isArray(value)) return [];
    return uniqueWarnings(value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean));
  }

  function normalizeHostPermissions(value) {
    if (!Array.isArray(value)) return [];
    return uniqueWarnings(value.map((entry) => {
      if (typeof entry !== 'string') return '';
      const trimmed = entry.trim();
      if (!trimmed) return '';
      if (trimmed === '<all_urls>') return trimmed;
      return trimmed;
    }).filter(Boolean));
  }

  function uniqueWarnings(items) {
    return [...new Set(items)].sort();
  }

  function buildPermissionFingerprint({ permissions = [], hostPermissions = [], contentScriptMatches = [] }) {
    const canonical = JSON.stringify({
      permissions: uniqueWarnings(Array.isArray(permissions) ? permissions : []),
      hostPermissions: uniqueWarnings(Array.isArray(hostPermissions) ? hostPermissions : []),
      contentScriptMatches: uniqueWarnings(Array.isArray(contentScriptMatches) ? contentScriptMatches : []),
    });
    return createHash('sha256').update(canonical).digest('hex');
  }

  function parseChromeWebStoreExtensionId(input) {
    const value = String(input || '').trim();
    const patterns = [
      /chromewebstore\.google\.com\/detail\/[^/]+\/([a-p]{32})(?:[/?#]|$)/i,
      /chrome\.google\.com\/webstore\/detail\/[^/]+\/([a-p]{32})(?:[/?#]|$)/i,
      /^([a-p]{32})$/i,
    ];
    for (const pattern of patterns) {
      const match = value.match(pattern);
      if (match?.[1]) return match[1].toLowerCase();
    }
    return null;
  }

  function assertCwsImportAllowed(extensionId) {
    if (!extensionId) return;
    if (process.env.CORTEX_CWS_ALLOW_ALL === '1') return;
    if (process.env.CORTEX_CWS_ENABLE_IMPORT === '0') {
      throw statusError('Chrome Web Store import is disabled by environment settings.', 403);
    }
    if (CWS_ALLOW_LIST.size === 0) {
      return;
    }
    if (!CWS_ALLOW_LIST.has(extensionId.toLowerCase())) {
      throw statusError('This Chrome Web Store extension is not yet allowlisted.', 403);
    }
  }

  function buildCwsCrxUrl(extensionId) {
    const prodVersion = process.versions?.chrome || '120.0.0.0';
    const url = new URL('https://clients2.google.com/service/update2/crx');
    url.searchParams.set('response', 'redirect');
    url.searchParams.set('prodversion', prodVersion);
    url.searchParams.set('acceptformat', 'crx3,crx2');
    url.searchParams.set('x', `id=${extensionId}&installsource=ondemand&uc`);
    return url.toString();
  }

  async function downloadChromeWebStoreCrx({ extensionId, requestedFromUrl }) {
    const url = buildCwsCrxUrl(extensionId);
    const packagesRoot = resolvePackageDir();
    if (!packagesRoot) throw statusError('Extensions package cache is not configured', 500);
    const packageDir = path.join(packagesRoot, extensionId);
    const downloadedAt = new Date().toISOString();
    let downloadedPath = null;
    let redirectCount = 0;
    let targetUrl = url;
    let currentUrl = targetUrl;
    while (true) {
      const response = await downloadOneCwsResponse(currentUrl);
      if (isRedirectStatus(response.statusCode)) {
        redirectCount += 1;
        if (redirectCount > CWS_MAX_REDIRECTS) {
          throw statusError('Chrome Web Store resolver redirected too many times', 502);
        }
        const location = response.headers.location;
        if (!location) throw statusError('Chrome Web Store redirect without location', 502);
        currentUrl = resolveRedirectUrl(currentUrl, location);
        response.resume();
        continue;
      }
      if (response.statusCode !== 200) {
        throw statusError(`Chrome Web Store resolver failed with ${response.statusCode}`, 502);
      }
      downloadedPath = await writeResponseToFile(response, packageDir, extensionId);
      break;
    }
    const hash = sha256FromFile(downloadedPath);
    if (!hash) {
      throw statusError('Could not hash downloaded Chrome Web Store package', 502);
    }
    const finalHost = safeHost(currentUrl);
    if (!isAllowedCwsHost(finalHost)) {
      throw statusError(`Chrome Web Store redirect landed on unexpected host: ${finalHost}`, 502);
    }
    return {
      extensionId,
      crxPath: downloadedPath,
      packageHashSha256: hash,
      finalUrl: currentUrl,
      downloadedAt,
      requestedFromUrl: requestedFromUrl || url,
    };
  }

  function isAllowedCwsHost(hostname) {
    if (!hostname) return false;
    return CWS_RESOLVER_HOSTS.has(hostname)
      || hostname.endsWith('.google.com')
      || hostname.endsWith('.googleusercontent.com')
      || hostname.endsWith('.gvt1.com');
  }

  function safeHost(value) {
    try {
      return new URL(value).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  function isRedirectStatus(statusCode) {
    return [301, 302, 303, 307, 308].includes(Number(statusCode || 0));
  }

  function resolveRedirectUrl(baseUrl, locationHeader) {
    const location = String(locationHeader || '').trim();
    if (!location) return baseUrl;
    try {
      return new URL(location, baseUrl).toString();
    } catch {
      return baseUrl;
    }
  }

  function downloadOneCwsResponse(url) {
    return new Promise((resolve, reject) => {
      const parsed = new URL(url);
      if (!parsed.protocol.startsWith('https:')) {
        reject(statusError('Chrome Web Store URL must use HTTPS', 502));
        return;
      }
      if (!isAllowedCwsHost(parsed.hostname.toLowerCase())) {
        reject(statusError(`Unexpected Chrome Web Store host: ${parsed.hostname}`, 502));
        return;
      }
      const request = https.get({
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        path: `${parsed.pathname || ''}${parsed.search || ''}`,
        port: parsed.port || 443,
        headers: {
          'User-Agent': 'Mozilla/5.0 Cortex Extension Importer',
        },
        timeout: 20_000,
      }, resolve);
      request.on('error', reject);
      request.on('timeout', () => {
        request.destroy();
        reject(statusError('Chrome Web Store request timed out', 502));
      });
    });
  }

  function writeResponseToFile(response, packageDir, extensionId) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      response.on('data', (chunk) => {
        total += chunk.length;
        if (total > CWS_DOWNLOAD_MAX_BYTES) {
          response.destroy();
          reject(statusError('Chrome Web Store package is too large', 413));
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        const fileExt = path.extname(response.req?.path || '');
        const cleanExtension = extensionId || 'extension';
        const fileName = `${sanitizeExtensionId(cleanExtension)}-${Date.now()}${fileExt || '.crx'}`;
        try {
          ensureDirectory(packageDir);
          const packagePath = path.join(packageDir, fileName);
          const value = Buffer.concat(chunks);
          if (isLikelyHtml(value)) {
            reject(statusError('Chrome Web Store returned HTML instead of a CRX package', 502));
            return;
          }
          fs.writeFileSync(packagePath, value);
          resolve(packagePath);
        } catch (err) {
          reject(statusError(err.message || 'Failed to write Chrome Web Store package', 502));
        }
      });
    });
  }

  function isLikelyHtml(buffer) {
    if (!buffer || !buffer.length) return false;
    const prefix = buffer.slice(0, 128).toString('binary').trim();
    if (!prefix) return false;
    const lower = prefix.toLowerCase();
    return lower.startsWith('<!doctype') || lower.startsWith('<html') || lower.startsWith('<body');
  }

  function normalizeExtractedExtensionRoot(stagingDirectory) {
    const manifestFiles = findManifestFiles(stagingDirectory);
    if (!manifestFiles.length) {
      throw statusError('No manifest.json found after extraction', 400);
    }
    const parentDirs = manifestFiles.map((manifestPath) => {
      const rel = path.relative(stagingDirectory, manifestPath).replace(/\\+/g, '/');
      const parent = rel === 'manifest.json' ? stagingDirectory : path.join(stagingDirectory, path.dirname(rel));
      const depth = path.relative(stagingDirectory, parent).split(path.sep).filter(Boolean).length;
      return { path: parent, depth };
    });

    let bestDepth = Infinity;
    let best = [];
    for (const item of parentDirs) {
      if (item.depth < bestDepth) {
        bestDepth = item.depth;
        best = [item.path];
      } else if (item.depth === bestDepth) {
        best.push(item.path);
      }
    }

    if (best.length !== 1) {
      throw statusError('Multiple manifest locations were detected in the package; please provide an unpacked folder', 400);
    }
    if (!isPathChild(stagingDirectory, best[0]) && best[0] !== stagingDirectory) {
      throw statusError('Invalid manifest location', 400);
    }
    return best[0];
  }

  function findManifestFiles(rootDirectory) {
    const results = [];
    if (!rootDirectory || !fs.existsSync(rootDirectory)) return results;
    const stack = [rootDirectory];
    while (stack.length) {
      const current = stack.pop();
      if (!current) continue;
      const stats = (() => {
        try {
          return fs.lstatSync(current);
        } catch {
          return null;
        }
      })();
      if (!stats) continue;
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        const children = (() => {
          try {
            return fs.readdirSync(current, { withFileTypes: true });
          } catch {
            return [];
          }
        })();
        for (const child of children) {
          if (child.name === '.git') continue;
          stack.push(path.join(current, child.name));
        }
        continue;
      }
      if (!stats.isFile()) continue;
      if (path.basename(current).toLowerCase() !== 'manifest.json') continue;
      results.push(current);
    }
    return results;
  }

  function safeExtractZip(zipPath, destinationDirectory) {
    const script = [
      'import os',
      'import sys',
      'import zipfile',
      'import stat',
      '',
      `zip_path = sys.argv[1]`,
      `destination = sys.argv[2]`,
      `max_files = int(sys.argv[3])`,
      `max_bytes = int(sys.argv[4])`,
      '',
      'def is_path_traversal(candidate, root):',
      '    real_root = os.path.abspath(root)',
      '    target = os.path.abspath(os.path.join(root, candidate))',
      '    if os.path.isabs(candidate):',
      '        return True',
      '    if not target.startswith(real_root + os.sep):',
      '        return True',
      '    if os.path.normpath(candidate).startswith("..") or ".." + os.sep in candidate.replace("\\\\", "/"):',
      '        return True',
      '    return False',
      '',
      'with zipfile.ZipFile(zip_path, "r") as archive:',
      '    entries = archive.infolist()',
      '    if len(entries) > max_files:',
      '        raise RuntimeError(f"Archive has too many entries: {len(entries)} > {max_files}")',
      '    total = 0',
      '    for entry in entries:',
      '        name = entry.filename',
      '        if entry.is_dir():',
      '            continue',
      '        if is_path_traversal(name, destination):',
      '            raise RuntimeError(f"Unsafe archive entry: {name}")',
      '        info = entry.external_attr >> 16',
      '        if stat.S_ISLNK(info):',
      '            raise RuntimeError(f"Archive entry is a symlink: {name}")',
      '        total += entry.file_size',
      '        if entry.file_size < 0 or entry.file_size > max_bytes:',
      '            raise RuntimeError(f"Archive entry too large: {name}")',
      '        if total > max_bytes:',
      '            raise RuntimeError("Archive extracted size too large")',
      '        content = archive.read(name)',
      '        if not content and entry.file_size > 0:',
      '            raise RuntimeError(f"Archive entry is compressed to zero bytes with non-zero size: {name}")',
      '        out_path = os.path.abspath(os.path.join(destination, name))',
      '        os.makedirs(os.path.dirname(out_path), exist_ok=True)',
      '        with open(out_path, "wb") as out_file:',
      '            out_file.write(content)',
      '',
      '',
    ].join('\n');
    const pythonBinary = resolvePythonBinary();
    const result = spawnSync(pythonBinary, [
      '-c',
      script,
      zipPath,
      destinationDirectory,
      String(15000),
      String(400 * 1024 * 1024),
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (result.status !== 0) {
      const detail = [result.stderr, result.stdout].filter(Boolean).join('\n').trim();
      throw statusError(`Failed to extract archive: ${detail || 'Unknown error'}`, 400);
    }
  }

  function resolvePythonBinary() {
    const candidates = ['python3', 'python'];
    for (const candidate of candidates) {
      const output = spawnSync(candidate, ['-V'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (output.status === 0) return candidate;
    }
    throw statusError('Python runtime is not available. Install Python to import ZIP/CRX extensions.', 500);
  }

  function parseCrxPackage(crxPath, options = {}) {
    const expectedExtensionId = options.expectedExtensionId;
    const expected = typeof expectedExtensionId === 'string' ? expectedExtensionId.toLowerCase() : null;
    const buffer = fs.readFileSync(crxPath);
    if (!buffer.slice(0, 4).equals(Buffer.from('Cr24'))) {
      throw statusError('Invalid CRX file (bad magic)', 400);
    }
    const version = buffer.readUInt32LE(4);
    if (version !== 2 && version !== 3) {
      throw statusError(`Unsupported CRX version: ${version}`, 400);
    }

    let payloadStart = 0;
    let publicKey = null;
    if (version === 2) {
      if (buffer.length < 16) throw statusError('Invalid CRX2 header', 400);
      const pubKeyLength = buffer.readUInt32LE(8);
      const sigLength = buffer.readUInt32LE(12);
      payloadStart = 16 + pubKeyLength + sigLength;
      if (buffer.length < payloadStart) throw statusError('Invalid CRX2 header lengths', 400);
      publicKey = buffer.slice(16, 16 + pubKeyLength);
    } else {
      if (buffer.length < 12) throw statusError('Invalid CRX3 header', 400);
      const headerLength = buffer.readUInt32LE(8);
      payloadStart = 12 + headerLength;
      if (buffer.length < payloadStart) throw statusError('Invalid CRX3 header', 400);
      publicKey = readCrx3PublicKeyFromHeader(buffer.slice(12, payloadStart), expected);
    }

    if (payloadStart >= buffer.length) {
      throw statusError('No CRX payload found', 400);
    }
    const payload = buffer.slice(payloadStart);
    const derivedId = publicKey ? deriveExtensionIdFromPublicKey(publicKey) : null;
    if (expected && expected === derivedId) return {
      version,
      extensionId: derivedId,
      payload,
      publicKey,
    };
    if (expected && derivedId && derivedId !== expected) {
      throw statusError(`CRX header ID mismatch: expected ${expected}, got ${derivedId}`, 400);
    }
    return {
      version,
      extensionId: derivedId,
      payload,
      publicKey,
    };
  }

  function deriveExtensionIdFromPublicKey(publicKey) {
    const hash = createHash('sha256').update(publicKey).digest();
    const chars = 'abcdefghijklmnop';
    let id = '';
    for (let i = 0; i < 16; i += 1) {
      const byte = hash[i];
      id += chars[(byte >> 4) & 0x0f];
      id += chars[byte & 0x0f];
    }
    return id;
  }

  function deriveExtensionIdFromManifestKey(extensionPath) {
    const manifest = readExtensionManifest(extensionPath);
    const keyValue = manifest?.key;
    if (typeof keyValue !== 'string') return null;
    const keyText = keyValue.trim();
    if (!keyText) return null;
    if (!/^[A-Za-z0-9+/=]+$/.test(keyText)) return null;
    let keyBuffer;
    try {
      keyBuffer = Buffer.from(keyText, 'base64');
    } catch {
      return null;
    }
    if (!keyBuffer.length) return null;
    try {
      return deriveExtensionIdFromPublicKey(keyBuffer);
    } catch {
      return null;
    }
  }

  function readCrx3PublicKeyFromHeader(header, expectedExtensionId) {
    const candidates = extractProtobufLengthDelimitedFields(header);
    if (!candidates.length) return null;
    const normalized = candidates
      .map((candidate) => (
        candidate && candidate.length >= 64 ? candidate : null
      ))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    let matched = null;
    for (const candidate of normalized) {
      const candidateId = derivePublicKeyIdFromCandidate(candidate, expectedExtensionId);
      if (!candidateId) continue;
      if (expectedExtensionId && candidateId === expectedExtensionId) {
        return candidate;
      }
      if (!matched) matched = candidate;
    }
    if (expectedExtensionId && !matched) return null;
    return matched;
  }

  function derivePublicKeyIdFromCandidate(candidate, expectedExtensionId) {
    try {
      const direct = deriveExtensionIdFromPublicKey(candidate);
      if (!expectedExtensionId || direct === expectedExtensionId) return direct;
    } catch { /* no-op */ }

    const normalized = parsePublicKeyCandidate(candidate);
    if (!normalized) return null;
    try {
      const normalizedId = deriveExtensionIdFromPublicKey(normalized);
      if (!expectedExtensionId || normalizedId === expectedExtensionId) return normalizedId;
    } catch { /* no-op */ }
    return null;
  }

  function parsePublicKeyCandidate(candidate) {
    try {
      const keyObject = createPublicKey({ key: candidate, format: 'der', type: 'spki' });
      const exported = keyObject.export({ format: 'der', type: 'spki' });
      if (Buffer.isBuffer(exported)) return exported;
    } catch {
      // ignore: this is expected for raw key material.
    }
    return null;
  }

  function extractProtobufLengthDelimitedFields(buffer) {
    const candidates = [];
    const visited = new Set();
    collectProtobufLengthDelimitedFields(buffer, candidates, visited);
    return candidates;
  }

  function collectProtobufLengthDelimitedFields(buffer, candidates, visited = new Set()) {
    if (!buffer || !buffer.length) return;
    let offset = 0;
    const fingerprint = `${buffer.length}:${buffer.toString('hex').slice(0, 64)}`;
    if (visited.has(fingerprint)) return;
    visited.add(fingerprint);

    while (offset < buffer.length) {
      const tag = readProtobufVarint(buffer, offset);
      if (!tag) break;
      const wireType = tag.value & 0x7;
      offset = tag.nextOffset;

      if (wireType === 0) {
        const value = readProtobufVarint(buffer, offset);
        if (!value) break;
        offset = value.nextOffset;
        continue;
      }
      if (wireType === 1) {
        if (offset + 8 > buffer.length) break;
        offset += 8;
        continue;
      }
      if (wireType === 2) {
        const length = readProtobufVarint(buffer, offset);
        if (!length) break;
        const start = length.nextOffset;
        const end = start + length.value;
        if (start > buffer.length || end > buffer.length) break;
        const value = buffer.slice(start, end);
        if (value.length >= 64 && value.length <= 8192) {
          candidates.push(value);
        }
        if (value.length) {
          collectProtobufLengthDelimitedFields(value, candidates, visited);
        }
        offset = end;
        continue;
      }
      if (wireType === 5) {
        if (offset + 4 > buffer.length) break;
        offset += 4;
        continue;
      }
      if (wireType === 3 || wireType === 4) {
        break;
      }
      break;
    }
  }

  function readProtobufVarint(buffer, offset) {
    let value = 0;
    let shift = 0;
    let currentOffset = offset;
    while (currentOffset < buffer.length) {
      const byte = buffer[currentOffset];
      value |= (byte & 0x7f) << shift;
      currentOffset += 1;
      if ((byte & 0x80) === 0) {
        return { value, nextOffset: currentOffset };
      }
      shift += 7;
      if (shift >= 28) return null;
    }
    return null;
  }

  function sha256FromFile(filePath) {
    try {
      const hash = createHash('sha256');
      const data = fs.readFileSync(filePath);
      return hash.update(data).digest('hex');
    } catch {
      return '';
    }
  }

  function getAllExtensionRuntime() {
    const browserSession = getBrowserSession();
    if (!browserSession) return [];
    const exts = sessionGetAllExtensions(browserSession);
    return exts
      .filter((ext) => ext && typeof ext === 'object')
      .map((ext) => buildExtensionRuntime(ext));
  }

  function getExtensionRuntime() {
    return getAllExtensionRuntime()
      .filter((runtime) => !isAppPluginFolderId(runtime.folderId));
  }

  function getRuntimeByIdentifier(identifier) {
    if (!identifier) return null;
    const runtime = getAllExtensionRuntime();
    return runtime.find((item) => item.folderId === identifier || item.electronId === identifier) || null;
  }

  function getLoadedExtensionById(extensionId) {
    const browserSession = getBrowserSession();
    if (!browserSession) return null;
    const extensions = sessionGetAllExtensions(browserSession);
    return extensions.find((ext) => String(ext?.id || '') === String(extensionId)) || null;
  }

  function extensionHasTabsPermission(extensionId) {
    const extension = getLoadedExtensionById(extensionId);
    if (!extension) return false;
    const permissions = Array.isArray(extension?.manifest?.permissions) ? extension.manifest.permissions : [];
    const hostPermissions = Array.isArray(extension?.manifest?.host_permissions) ? extension.manifest.host_permissions : [];
    if (permissions.includes('tabs') || permissions.includes('activeTab')) return true;
    if (Array.isArray(hostPermissions) && hostPermissions.length > 0) return true;
    return false;
  }

  function buildExtensionRuntime(ext) {
    const manifest = ext?.manifest || {};
    // An extension that declares an `action`/`browser_action` key gets a toolbar icon,
    // even if it specifies neither default_icon nor default_popup (Chrome falls back to
    // the top-level manifest icons and fires chrome.action.onClicked when clicked).
    const hasActionDeclaration = !!(manifest.action || manifest.browser_action);
    const action = manifest.action || manifest.browser_action || {};
    const optionsPage = manifest.options_ui?.page || manifest.options_page;
    const openInTab = manifest.options_ui ? manifest.options_ui.open_in_tab !== false : manifest.options_page ? true : undefined;
    // There is no side panel here, so an action that relies on one opens that page as its popup.
    // MetaMask 13 declares no default_popup, and LavaMoat blocks dispatching the click in its worker.
    const popupPage = action.default_popup || (hasActionDeclaration ? manifest.side_panel?.default_path : undefined);
    const iconPath = bestIcon(action.default_icon || manifest.icons);
    const badgeState = state.extensionBadges?.get(ext.id) || {};
    return {
      folderId: folderIdForExtensionId(ext.id),
      electronId: ext.id,
      enabled: true,
      name: localizeExtensionString(String(manifest.name || ext.name || ext.id), ext.path, manifest),
      version: String(ext.version || ''),
      description: localizeExtensionString(typeof manifest.description === 'string' ? manifest.description : '', ext.path, manifest),
      popupUrl: popupPage ? `chrome-extension://${ext.id}/${String(popupPage).replace(/^\/+/, '')}` : undefined,
      optionsUrl: optionsPage ? `chrome-extension://${ext.id}/${String(optionsPage).replace(/^\/+/, '')}` : undefined,
      iconUrl: extensionIconDataUrl(ext, iconPath)
        || (iconPath ? `chrome-extension://${ext.id}/${String(iconPath).replace(/^\/+/, '')}` : undefined),
      hasAction: hasActionDeclaration || !!action.default_icon || !!action.default_popup,
      openInTab,
      badgeText: typeof badgeState.text === 'string' ? badgeState.text : '',
      badgeColor: typeof badgeState.color === 'string' ? badgeState.color : '',
      badgeIcon: typeof badgeState.icon === 'string' ? badgeState.icon : '',
    };
  }

  function folderIdForExtensionId(extensionId) {
    for (const [folderId, loadedId] of state.loadedExtensions.entries()) {
      if (loadedId === extensionId) return folderId;
    }
    return extensionId;
  }

  // Toolbar icons render in the main app window, whose session is not the extension's
  // BROWSER_PARTITION, so chrome-extension:// icon URLs can't load there. Read the icon
  // file from disk and return a data: URL instead (cached by path + mtime).
  function extensionIconDataUrl(ext, iconPath) {
    if (!iconPath || !ext?.path) return undefined;
    try {
      const abs = path.join(ext.path, String(iconPath).replace(/^\/+/, ''));
      const stat = fs.statSync(abs);
      const cacheKey = `${abs}:${stat.mtimeMs}`;
      const cached = iconDataUrlCache.get(cacheKey);
      if (cached) return cached;
      const ext2 = path.extname(abs).toLowerCase();
      const mime = ext2 === '.png' ? 'image/png'
        : ext2 === '.svg' ? 'image/svg+xml'
        : ext2 === '.jpg' || ext2 === '.jpeg' ? 'image/jpeg'
        : ext2 === '.gif' ? 'image/gif'
        : ext2 === '.webp' ? 'image/webp'
        : 'application/octet-stream';
      const url = `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
      iconDataUrlCache.set(cacheKey, url);
      return url;
    } catch {
      return undefined;
    }
  }

  function bestIcon(icons) {
    if (!icons) return null;
    if (typeof icons === 'string') return icons;
    if (typeof icons === 'object') {
      return icons[48] || icons['48'] || icons[32] || icons['32'] || icons[128] || icons['128']
        || icons[16] || icons['16'] || icons[96] || icons['96'] || Object.values(icons)[0] || null;
    }
    return null;
  }

  function readExtensionManifest(extensionPath) {
    return readJsonSafe(path.join(extensionPath, 'manifest.json'));
  }

  // Chrome extensions localise manifest fields (name, description, action.default_title)
  // with `__MSG_<key>__` placeholders resolved from _locales/<locale>/messages.json.
  // Without this, MetaMask's name shows as the raw "__MSG_appName__".
  function loadExtensionMessages(extensionPath, manifest) {
    if (typeof extensionPath !== 'string' || !extensionPath) return null;
    const def = typeof manifest?.default_locale === 'string' && manifest.default_locale.trim()
      ? manifest.default_locale.trim()
      : null;
    const candidates = [];
    if (def) candidates.push(def);
    for (const fallback of ['en', 'en_US', 'en_GB']) {
      if (!candidates.includes(fallback)) candidates.push(fallback);
    }
    for (const loc of candidates) {
      const json = readJsonSafe(path.join(extensionPath, '_locales', loc, 'messages.json'));
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        const map = new Map();
        for (const [key, entry] of Object.entries(json)) {
          if (entry && typeof entry === 'object' && typeof entry.message === 'string') {
            map.set(key.toLowerCase(), entry.message);
          }
        }
        return map;
      }
    }
    return null;
  }

  // Resolve __MSG_<key>__ placeholders in a single string. `messages` may be passed in to
  // avoid re-reading the locale file; otherwise it is loaded on demand. Unknown keys are
  // left untouched (matching Chrome's behaviour of preserving unresolved placeholders).
  function localizeExtensionString(value, extensionPath, manifest, messages) {
    if (typeof value !== 'string' || value.indexOf('__MSG_') === -1) return value;
    const map = messages !== undefined ? messages : loadExtensionMessages(extensionPath, manifest);
    if (!map) return value;
    return value.replace(/__MSG_(@?[A-Za-z0-9_]+)__/g, (full, key) => {
      const resolved = map.get(String(key).toLowerCase());
      return typeof resolved === 'string' ? resolved : full;
    });
  }

  function readExtensionMeta(extensionPath) {
    const value = readJsonSafe(path.join(extensionPath, EXTENSION_META_FILE));
    return value && typeof value === 'object' ? value : null;
  }

  function ensureExtensionsDirectory() {
    if (!normalizedExtensionsDir) return;
    fs.mkdirSync(normalizedExtensionsDir, { recursive: true });
  }

  function writeExtensionMeta(extensionPath, value) {
    fs.mkdirSync(extensionPath, { recursive: true });
    fs.writeFileSync(path.join(extensionPath, EXTENSION_META_FILE), JSON.stringify(value), 'utf8');
  }

  function isExtensionEnabled(extensionPath) {
    const meta = readExtensionMeta(extensionPath);
    if (!meta) return true;
    if (meta.enabled === false) return false;
    return true;
  }

  function loadBrowserExtension(extensionPath) {
    const browserSession = getBrowserSession();
    if (!browserSession) return Promise.resolve(null);
    configureExtensionPreloads(browserSession);
    return sessionLoadExtension(browserSession, extensionPath, { allowFileAccess: true }).catch((err) => {
      if (!/already loaded/.test(String(err.message || err))) {
        const extensionId = path.basename(extensionPath);
        const message = `Failed to load extension: ${err.message || String(err)}`;
        updateExtensionWorkerStatus(extensionId, { status: 'load-failed', lastError: message });
        recordExtensionLog(extensionId, 'error', message, { event: 'load-failed' });
        throw err;
      }
      return null;
    });
  }

  function configureExtensionPreloads(browserSession) {
    if (extensionPreloadsConfigured) return;
    if (!browserSession) return;
    try {
      sessionSetPreloads(browserSession, [path.join(__dirname, 'extension-badge-preload.js')]);
      // Also register the service-worker variant.
      if (typeof browserSession.registerPreloadScript === 'function') {
        try {
          browserSession.registerPreloadScript({
            type: 'service-worker',
            filePath: path.join(__dirname, 'extension-badge-preload-sw.js'),
          });
        } catch { /* already registered or not supported */ }
      }
      extensionPreloadsConfigured = true;
    } catch (err) {
      if (DEBUG_EXTENSION) {
        console.warn(`[internal-browser] Failed to configure extension preload scripts: ${err.message || String(err)}`);
      }
    }

    // Intercept badge calls via the background service worker.
    // Service workers (MV3 background) CAN have scripts executed via
    // session.serviceWorkers events + script execution.
    try {
      const sw = browserSession.serviceWorkers;
      if (sw && typeof sw.on === 'function') {
        sw.on('console-message', (_event, info) => {
          const extensionId = extensionIdFromServiceWorkerDetails(info);
          if (extensionId) {
            recordExtensionLog(extensionId, consoleLevel(info?.level ?? info?.type), info?.message || '', {
              source: info?.sourceId || info?.scriptURL || info?.url,
              lineNumber: info?.lineNumber,
              event: 'service-worker-console',
            });
          }
          if (DEBUG_EXTENSION) {
            console.debug('[sw-console]', info?.message);
          }
        });
        sw.on('running-status-changed', (details) => {
          const extensionId = extensionIdFromServiceWorkerDetails(details);
          if (extensionId) {
            updateExtensionWorkerStatus(extensionId, {
              runningStatus: details?.runningStatus,
              status: details?.status,
              versionId: details?.versionId,
              source: details?.scope || details?.scopeURL || details?.scriptURL || details?.url,
            });
          }
          if (DEBUG_EXTENSION) {
            console.debug('[sw-status]', details?.runningStatus, details?.versionId);
          }
        });
        sw.on('start-worker-failed', (_event, details) => {
          const extensionId = extensionIdFromServiceWorkerDetails(details);
          if (!extensionId) return;
          const message = details?.errorMessage || details?.message || 'Service worker failed to start';
          updateExtensionWorkerStatus(extensionId, { status: 'start-failed', lastError: message });
          recordExtensionLog(extensionId, 'error', message, {
            source: details?.scriptURL || details?.url || details?.scope || details?.scopeURL,
            event: 'service-worker-start-failed',
          });
        });
      }
    } catch { /* serviceWorkers API not available */ }

    setupCookieChangeBridge();
  }

  function handleBadgeUpdate(payload) {
    const method = String(payload?.method || '');
    const extensionId = String(payload?.extensionId || '');
    if (!extensionId || typeof payload !== 'object') return;
    const details = payload?.details || {};
    const current = state.extensionBadges?.get(extensionId) || {};
    if (method === 'setBadgeText') {
      current.text = details?.text == null ? '' : String(details.text);
    } else if (method === 'setBadgeBackgroundColor') {
      current.color = colorToHex(details?.color);
    } else if (method === 'setBadgeTextColor') {
      current.textColor = colorToHex(details?.color);
    } else if (method === 'setIcon') {
      current.icon = typeof details?.path === 'string' ? details.path : '';
    }
    state.extensionBadges.set(extensionId, current);
    markChanged();
    notifyExtensionRuntimeChanged();
  }

  // Push the current extension runtime (icons + badges) to the renderer. Badge updates
  // arrive asynchronously and the renderer otherwise only re-pulls runtime on panel
  // changes, so without this a freshly-set badge would not reach the toolbar icon.
  function notifyExtensionRuntimeChanged() {
    try {
      const win = getMainWindow();
      if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
      win.webContents.send('internal-browser:extension-runtime-changed', getExtensionRuntime());
    } catch { /* renderer not ready */ }
  }

  function colorToHex(color) {
    if (typeof color === 'string') {
      if (/^#[0-9a-fA-F]{3,8}$/.test(color)) return color;
      return '';
    }
    if (!Array.isArray(color) || !color.length) return '';
    const [r = 0, g = 0, b = 0] = color;
    const red = clampInt(r, 0, 255);
    const green = clampInt(g, 0, 255);
    const blue = clampInt(b, 0, 255);
    return `#${red.toString(16).padStart(2, '0')}${green.toString(16).padStart(2, '0')}${blue.toString(16).padStart(2, '0')}`;
  }

  function unloadBrowserExtension(extensionId) {
    const browserSession = getBrowserSession();
    if (!browserSession) return Promise.resolve();
    return Promise.resolve(sessionRemoveExtension(browserSession, extensionId)).catch(() => {});
  }

  // Record the runtime (Electron) extension id both in memory and on disk. The runtime id
  // (e.g. lkoob...) differs from the install folder id (e.g. nkbih...) and is what the
  // extension's stored data is keyed by, so persisting it lets us wipe that data on
  // removal even when the extension isn't currently loaded.
  function rememberLoadedExtension(extensionId, electronId) {
    if (!electronId) return;
    state.loadedExtensions.set(extensionId, electronId);
    try {
      const dir = extensionDirectoryPath(extensionId);
      if (dir && isDirectory(dir)) {
        const meta = readExtensionMeta(dir) || {};
        if (meta.electronId !== electronId) {
          writeExtensionMeta(dir, { ...(typeof meta === 'object' && meta ? meta : {}), electronId });
        }
      }
    } catch { /* best effort */ }
  }

  // Erase ALL persisted data for an extension's origin: IndexedDB (e.g. the MetaMask
  // wallet vault), localStorage, service-worker registration, cache storage, cookies,
  // etc. Without this, deleting + reinstalling an extension would silently restore its
  // old state.
  async function clearExtensionStorage(browserExtensionId) {
    if (!browserExtensionId) return;
    const browserSession = getBrowserSession();
    if (browserSession) {
      const origin = `chrome-extension://${browserExtensionId}`;
      // Flush so on-disk leveldb handles are released before we remove files below.
      await optionalSessionCall(() => browserSession.flushStorageData?.());
      // Newer Electron (clearData with an origins filter) and the older clearStorageData
      // ({ origin }) target the same web-origin data (IndexedDB, localStorage, service
      // workers, cache, cookies); call both so the wipe is thorough across versions.
      await optionalSessionCall(() => browserSession.clearData?.({ origins: [origin] }));
      await optionalSessionCall(() => browserSession.clearStorageData?.({ origin }));
    }
    // The session storage APIs do not reliably clear chrome-extension:// IndexedDB or the
    // extension-settings leveldb stores (chrome.storage.local/.sync), which is where a
    // wallet extension keeps the bulk of its state (e.g. the MetaMask vault). Remove these
    // per-id artifacts directly on disk. On macOS an open file can be unlinked, and the
    // extension was already unloaded above, so its handles won't recreate them.
    try {
      const { app } = require('electron');
      const partitionName = String(BROWSER_PARTITION).replace(/^persist:/, '');
      const partitionDir = path.join(app.getPath('userData'), 'Partitions', partitionName);

      // Per-id directories.
      for (const sub of ['Local Extension Settings', 'Sync Extension Settings', 'Managed Extension Settings']) {
        fs.rmSync(path.join(partitionDir, sub, browserExtensionId), { recursive: true, force: true });
      }

      // IndexedDB is stored as `chrome-extension_<id>_<n>.indexeddb.{leveldb,blob}` files.
      const indexedDbDir = path.join(partitionDir, 'IndexedDB');
      const idbPrefix = `chrome-extension_${browserExtensionId}_`;
      try {
        for (const entry of fs.readdirSync(indexedDbDir)) {
          if (entry.startsWith(idbPrefix)) {
            fs.rmSync(path.join(indexedDbDir, entry), { recursive: true, force: true });
          }
        }
      } catch { /* IndexedDB dir may not exist */ }
    } catch { /* best effort — don't block removal */ }
  }

  function getBrowserSession() {
    const browserSession = electronSession?.fromPartition ? electronSession.fromPartition(BROWSER_PARTITION) : null;
    if (browserSession) webAuthn?.bindSession?.(browserSession);
    return browserSession;
  }

  // Wrappers for the new session.extensions.* API (Electron 32+) with fallback to the old API.
  function sessionLoadExtension(ses, extensionPath, opts) {
    if (ses.extensions?.loadExtension) return ses.extensions.loadExtension(extensionPath, opts);
    return ses.loadExtension(extensionPath, opts);
  }

  function sessionGetAllExtensions(ses) {
    if (ses.extensions?.getAllExtensions) return ses.extensions.getAllExtensions() || [];
    return ses.getAllExtensions?.() || [];
  }

  function sessionRemoveExtension(ses, id) {
    if (ses.extensions?.removeExtension) return ses.extensions.removeExtension(id);
    return ses.removeExtension?.(id);
  }

  function sessionSetPreloads(ses, preloads) {
    // Electron 32+ uses registerPreloadScript; fall back to deprecated setPreloads.
    if (typeof ses.registerPreloadScript === 'function') {
      for (const p of preloads) {
        try { ses.registerPreloadScript({ type: 'frame', filePath: p }); } catch { /* already registered */ }
      }
    } else if (typeof ses.setPreloads === 'function') {
      ses.setPreloads(preloads);
    }
  }

  function extensionDirectoryPath(extensionId) {
    if (!normalizedExtensionsDir || typeof extensionId !== 'string' || !extensionId.trim()) return null;
    const safeId = sanitizeExtensionId(extensionId);
    const extensionDir = path.join(normalizedExtensionsDir, safeId);
    if (!isPathChild(normalizedExtensionsDir, extensionDir)) return null;
    return extensionDir;
  }

  function normalizedExtensionRoot() {
    return normalizedExtensionsDir || '';
  }

  function sanitizeExtensionId(raw) {
    return String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '_').trim() || path.basename(String(raw || ''));
  }

  function isPathChild(parent, target) {
    const resolvedParent = path.resolve(parent);
    const resolvedTarget = path.resolve(target);
    const relativePath = path.relative(resolvedParent, resolvedTarget);
    return relativePath && !relativePath.startsWith('..') && !path.isAbsolute(relativePath);
  }

  function isPathEqualOrChild(parent, target) {
    if (!parent || !target) return false;
    const resolvedParent = path.resolve(parent);
    const resolvedTarget = path.resolve(target);
    return resolvedParent === resolvedTarget || isPathChild(resolvedParent, resolvedTarget);
  }

  function isDirectory(filePath) {
    try {
      return fs.statSync(filePath).isDirectory();
    } catch {
      return false;
    }
  }

  function isFile(filePath) {
    try {
      return fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  }

  function isReservedInternalExtensionDirectory(name) {
    return name === 'imports' || name === 'packages';
  }

  function isAppPluginFolderId(name) {
    return APP_PLUGIN_FOLDER_IDS.has(String(name || ''));
  }

  function assertPublicExtensionIdentifier(identifier) {
    const folderId = folderIdForExtensionId(String(identifier || ''));
    if (isAppPluginFolderId(identifier) || isAppPluginFolderId(folderId)) {
      throw statusError('App plugin runtimes are not browser extensions', 404);
    }
  }

  function assertPublicExtensionUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''));
      if (parsed.protocol === 'chrome-extension:') {
        assertPublicExtensionIdentifier(parsed.hostname);
      }
    } catch (error) {
      if (error?.status) throw error;
    }
  }

  // AI Trader remains a reviewed upstream bundle. Its Cortex integration is a
  // separate source-maintained snippet inserted into the runtime copy, inside
  // the bundle closure, so it can reuse the existing exchange/chart adapters
  // without editing the generated artifact or exposing arbitrary worker eval.
  function writeExtensionRuntimeFileAtomic(filePath, contents) {
    const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    let mode = 0o600;
    try { mode = fs.statSync(filePath).mode & 0o777; } catch {}
    try {
      fs.writeFileSync(temporary, contents, { encoding: 'utf8', mode });
      try {
        fs.renameSync(temporary, filePath);
      } catch (error) {
        // Windows can reject replacement renames. Keep the explicit-file
        // fallback narrow; Unix/macOS stays atomic so Chromium never reads a
        // partially rewritten multi-megabyte worker bundle.
        if (process.platform !== 'win32' || !['EEXIST', 'EPERM'].includes(error?.code)) throw error;
        fs.rmSync(filePath, { force: true });
        fs.renameSync(temporary, filePath);
      }
    } finally {
      try { fs.rmSync(temporary, { force: true }); } catch {}
    }
  }

  function patchAiTraderHeadlessManifest(extensionDir) {
    const manifestPath = path.join(extensionDir, 'manifest.json');
    const manifest = readExtensionManifest(extensionDir);
    if (manifest?.version !== '1.0.148' || !Array.isArray(manifest.permissions)) {
      throw statusError('AI Trader runtime manifest is not approved for native use', 500);
    }
    // Electron reports these Chrome-only permissions as unknown. The visible
    // page opens charts/captures through TradingView MCP, and the private worker
    // receives its notification shell from the Cortex worker bootstrap, so the
    // headless runtime no longer needs to declare either permission.
    const unsupported = new Set(['activeTab', 'notifications', 'tabCapture']);
    const permissions = manifest.permissions.filter((permission) => !unsupported.has(permission));
    if (permissions.length === manifest.permissions.length) return false;
    writeExtensionRuntimeFileAtomic(manifestPath, `${JSON.stringify({ ...manifest, permissions }, null, 2)}\n`);
    return true;
  }

  function patchAiTraderCortexBridge(extensionDir) {
    if (!AI_TRADER_WORKER_BRIDGE_CODE.trim() || !AI_TRADER_PAGE_BRIDGE_CODE.trim()) {
      throw statusError('AI Trader Cortex bridges are missing', 500);
    }
    const manifest = readExtensionManifest(extensionDir);
    const swScript = manifest?.background?.service_worker;
    if (manifest?.version !== '1.0.148' || typeof swScript !== 'string') {
      throw statusError('AI Trader runtime version is not approved for the Cortex bridge', 500);
    }
    const swPath = path.join(extensionDir, swScript);
    const existing = fs.readFileSync(swPath, 'utf8');
    const bridgeCode = AI_TRADER_WORKER_BRIDGE_CODE.trim();
    const bridgeStart = '/* CORTEX_AI_TRADER_BRIDGE_START */';
    const bridgeEnd = '/* CORTEX_AI_TRADER_BRIDGE_END */';
    const anchor = 'let Nd=null;const Bd={';
    let patched = existing;
    const currentStart = patched.indexOf(bridgeStart);
    if (currentStart >= 0) {
      const currentEnd = patched.indexOf(bridgeEnd, currentStart);
      if (currentEnd < 0) throw statusError('Installed AI Trader Cortex bridge is incomplete', 500);
      patched = `${patched.slice(0, currentStart)}${bridgeCode}${patched.slice(currentEnd + bridgeEnd.length)}`;
    } else if (patched.includes('__cortexAiTrader')) {
      // Upgrade an installed runtime from the first source-maintained bridge,
      // which predates explicit replacement markers. Credentials/storage stay
      // in the stable extension origin; only the runtime script is refreshed.
      const marker = patched.indexOf('globalThis.__cortexAiTrader');
      const legacyStart = patched.lastIndexOf('/*\n * Injected into the reviewed AI Trader service-worker bundle', marker);
      const legacyEnd = patched.indexOf('\nconst Bd={', marker);
      if (legacyStart < 0 || legacyEnd < 0) {
        throw statusError('Installed AI Trader Cortex bridge cannot be upgraded safely', 500);
      }
      patched = `${patched.slice(0, legacyStart)}${bridgeCode}${patched.slice(legacyEnd)}`;
    } else {
      if (!patched.includes(anchor)) {
        throw statusError('AI Trader runtime no longer matches the reviewed Cortex bridge anchor', 500);
      }
      patched = patched.replace(anchor, `let Nd=null;${bridgeCode}\nconst Bd={`);
    }

    const loginSuccess = 'return await yd(),await wd(),{success:!0}';
    const previousLoginSuccessPatched = 'return await globalThis.__cortexAiTrader.initializeExchange(),{success:!0}';
    const loginSuccessPatched = 'return await globalThis.__cortexAiTrader.initializeLogin()';
    if (patched.includes(loginSuccess)) patched = patched.replace(loginSuccess, loginSuccessPatched);
    else if (patched.includes(previousLoginSuccessPatched)) patched = patched.replace(previousLoginSuccessPatched, loginSuccessPatched);
    else if (!patched.includes(loginSuccessPatched)) {
      throw statusError('AI Trader login initialization anchor changed', 500);
    }
    const loginFailure = 'return(0,sd.E)("LOGIN_ERROR",String(t)),{success:!0,warning:"Login successful but failed to fetch initial data"}';
    const loginFailurePatched = 'return(0,sd.E)("LOGIN_ERROR",String(t)),{success:!1,error:globalThis.__cortexAiTrader.sanitizeError(t)}';
    if (patched.includes(loginFailure)) patched = patched.replace(loginFailure, loginFailurePatched);
    else if (!patched.includes(loginFailurePatched)) {
      throw statusError('AI Trader login error anchor changed', 500);
    }
    const workerChanged = patched !== existing;
    if (workerChanged) writeExtensionRuntimeFileAtomic(swPath, patched);

    // The reviewed login component owns the visible spinner but catches and
    // discards errors from its message client. Patch only the installed runtime
    // copy at version-pinned anchors: give LOGIN an independent UI timeout and
    // forward the caught error to the native page bridge before its existing
    // finally block clears the spinner.
    const uiPath = path.join(extensionDir, 'js', 'vendor.js');
    if (!fs.existsSync(uiPath)) throw statusError('AI Trader login UI bundle is missing', 500);
    const uiExisting = fs.readFileSync(uiPath, 'utf8');
    const uiTimeout = 'async sendMessage(e,t=6e4){return new Promise((i,s)=>{';
    const uiTimeoutPatched = 'async sendMessage(e,t="LOGIN"===e?.type?3e4:6e4){return new Promise((i,s)=>{';
    const uiFailure = '}catch(e){}finally{S(!1)}}},b?"Logging in...":"Login"';
    const uiFailurePatched = '}catch(e){globalThis.__cortexAiTraderLoginError?.(e)}finally{S(!1)}}},b?"Logging in...":"Login"';
    let uiPatched = uiExisting;
    if (uiPatched.includes(uiTimeout)) uiPatched = uiPatched.replace(uiTimeout, uiTimeoutPatched);
    else if (!uiPatched.includes(uiTimeoutPatched)) {
      throw statusError('AI Trader login client timeout anchor changed', 500);
    }
    if (uiPatched.includes(uiFailure)) uiPatched = uiPatched.replace(uiFailure, uiFailurePatched);
    else if (!uiPatched.includes(uiFailurePatched)) {
      throw statusError('AI Trader login UI error anchor changed', 500);
    }
    const pageBridgeCode = AI_TRADER_PAGE_BRIDGE_CODE.trim();
    const pageBridgeStart = '/* CORTEX_AI_TRADER_PAGE_BRIDGE_START */';
    const pageBridgeEnd = '/* CORTEX_AI_TRADER_PAGE_BRIDGE_END */';
    const currentPageStart = uiPatched.indexOf(pageBridgeStart);
    if (currentPageStart >= 0) {
      const currentPageEnd = uiPatched.indexOf(pageBridgeEnd, currentPageStart);
      if (currentPageEnd < 0) throw statusError('Installed AI Trader page bridge is incomplete', 500);
      uiPatched = `${uiPatched.slice(0, currentPageStart)}${uiPatched.slice(currentPageEnd + pageBridgeEnd.length)}`;
    }
    uiPatched = `${pageBridgeCode}\n${uiPatched}`;
    // Electron's chrome-extension:// BrowserWindow renderer exposes storage,
    // but its Promise overload can remain pending. The page bridge routes
    // reviewed UI storage calls through same-extension worker messages before
    // options.js mounts, while retaining native Promise calls outside Cortex.
    for (const [area, method] of [
      ['local', 'get'],
      ['local', 'set'],
      ['local', 'remove'],
      ['session', 'get'],
      ['session', 'set'],
      ['session', 'remove'],
    ]) {
      uiPatched = uiPatched.replaceAll(
        `chrome.storage.${area}.${method}(`,
        `globalThis.__cortexAiTraderStorage.${method}(${JSON.stringify(area)},`,
      );
    }
    for (const method of ['addListener', 'removeListener', 'hasListener']) {
      uiPatched = uiPatched.replaceAll(
        `chrome.storage.onChanged.${method}(`,
        `globalThis.__cortexAiTraderStorage.onChanged.${method}(`,
      );
    }
    uiPatched = uiPatched.replaceAll(
      'chrome.runtime.sendMessage(',
      'globalThis.__cortexAiTraderRuntime.sendMessage(',
    );
    for (const method of ['addListener', 'removeListener', 'hasListener']) {
      uiPatched = uiPatched.replaceAll(
        `chrome.runtime.onMessage.${method}(`,
        `globalThis.__cortexAiTraderRuntime.onMessage.${method}(`,
      );
    }
    uiPatched = uiPatched.replaceAll('chrome.runtime.lastError', 'globalThis.__cortexAiTraderRuntime.lastError');
    const uiChanged = uiPatched !== uiExisting;
    if (uiChanged) writeExtensionRuntimeFileAtomic(uiPath, uiPatched);
    return workerChanged || uiChanged;
  }

  // Prepend missing Web API polyfills to MV3 service worker scripts so they run before
  // the extension's own code. Necessary because Electron's SW environment lacks
  // requestAnimationFrame (required by React) and chrome.sessions (used by MetaMask et al).
  function patchExtensionServiceWorkerPolyfills(extensionDir) {
    try {
      const manifest = readExtensionManifest(extensionDir);
      if (!manifest || manifest.manifest_version !== 3) return;
      const swScript = manifest?.background?.service_worker;
      if (!swScript || typeof swScript !== 'string') return;
      const swPath = path.join(extensionDir, swScript);
      if (!fs.existsSync(swPath)) return;
      const existing = fs.readFileSync(swPath, 'utf8');
      const prefixes = [];
      if (!existing.includes('__cortexSwEarlyExtensionApisV2')) {
        prefixes.push([
          '/* __cortexSwEarlyExtensionApisV2 */',
          // Electron can create the worker target before the debugger shim
          // attaches. These shells must exist before the upstream bundle
          // registers its top-level notification and alarm listeners.
          'if(globalThis.chrome){var __cxEarlyEvent=function(list){return {addListener:function(fn){if(typeof fn==="function"&&list.indexOf(fn)<0)list.push(fn);},removeListener:function(fn){var i=list.indexOf(fn);if(i>=0)list.splice(i,1);},hasListener:function(fn){return list.indexOf(fn)>=0;}};};if(!globalThis.chrome.notifications){var __cxNotificationClicked=globalThis.__cortexEarlyNotificationClicked=globalThis.__cortexEarlyNotificationClicked||[];var __cxNotificationButtonClicked=globalThis.__cortexEarlyNotificationButtonClicked=globalThis.__cortexEarlyNotificationButtonClicked||[];var __cxNotificationClosed=globalThis.__cortexEarlyNotificationClosed=globalThis.__cortexEarlyNotificationClosed||[];globalThis.chrome.notifications={create:function(){return Promise.resolve("");},clear:function(){return Promise.resolve(false);},onClicked:__cxEarlyEvent(__cxNotificationClicked),onButtonClicked:__cxEarlyEvent(__cxNotificationButtonClicked),onClosed:__cxEarlyEvent(__cxNotificationClosed)};}if(!globalThis.chrome.alarms){var __cxAlarmListeners=globalThis.__cortexEarlyAlarmListeners=globalThis.__cortexEarlyAlarmListeners||[];globalThis.chrome.alarms={create:function(){return Promise.resolve();},clear:function(){return Promise.resolve(false);},getAll:function(){return Promise.resolve([]);},onAlarm:__cxEarlyEvent(__cxAlarmListeners)};}}',
          '',
        ].join('\n'));
      }
      if (!existing.includes('__cortexSwFetchBindingV1')) {
        prefixes.push([
          '/* __cortexSwFetchBindingV1 */',
          // Chromium receiver-brands WorkerGlobalScope.fetch. MetaMask's LavaMoat
          // captures the global during bundle startup and later invokes it through
          // a detached endowment, so the binding must exist in source before the
          // upstream bundle runs. The debugger bridge shim repeats this patch as a
          // fallback, but that later injection cannot repair an already-captured
          // native function.
          'if(typeof globalThis.fetch==="function"&&globalThis.fetch.__cortexWorkerBound!==true){try{var __cxBoundFetch=globalThis.fetch.bind(globalThis);Object.defineProperty(__cxBoundFetch,"__cortexWorkerBound",{value:true});globalThis.fetch=__cxBoundFetch;}catch(_e){}}',
          '',
        ].join('\n'));
      }
      // Existing installations may already have the original bootstrap. Add
      // only missing versioned prefixes and preserve their runtime/storage copy.
      if (existing.includes('__cortexSwPolyfill')) {
        if (!prefixes.length) return false;
        writeExtensionRuntimeFileAtomic(swPath, `${prefixes.join('\n')}${existing}`);
        return true;
      }
      const polyfill = [
        '/* __cortexSwPolyfill */',
        // Many MV3 SWs check window.* rather than globalThis.* (MetaMask, Preact).
        'if(typeof globalThis.window==="undefined"){globalThis.window=globalThis;}',
        'if(typeof requestAnimationFrame==="undefined"){globalThis.requestAnimationFrame=function(cb){return setTimeout(cb,16);}}',
        'if(typeof cancelAnimationFrame==="undefined"){globalThis.cancelAnimationFrame=function(id){clearTimeout(id);}}',
        'if(globalThis.chrome&&!globalThis.chrome.sessions){var _se={addListener:function(){},removeListener:function(){},hasListener:function(){return false;}};globalThis.chrome.sessions={onChanged:_se,onRemoved:_se,getRecentlyClosed:function(){},getDevices:function(){},restore:function(){},MAX_SESSION_RESULTS:25};}',
        // chrome.windows is not implemented in Electron. Extensions reach it via webextension-polyfill,
        // which in Electron returns the native globalThis.browser AS-IS (it does not wrap chrome), so we
        // must stub `browser.windows` too — not just `chrome.windows`. Stub all commonly-used members.
        'if(globalThis.chrome||globalThis.browser){var _winNoop=function(){};var _winEv=function(){return {addListener:_winNoop,removeListener:_winNoop,hasListener:function(){return false;}};};var _mkWindows=function(){return {onRemoved:_winEv(),onCreated:_winEv(),onFocusChanged:_winEv(),onBoundsChanged:_winEv(),create:function(){return Promise.resolve(null);},update:function(){return Promise.resolve(null);},remove:function(){return Promise.resolve();},get:function(){return Promise.resolve(null);},getCurrent:function(){return Promise.resolve(null);},getLastFocused:function(){return Promise.resolve(null);},getAll:function(){return Promise.resolve([]);},WINDOW_ID_NONE:-1,WINDOW_ID_CURRENT:-2};};if(globalThis.chrome&&!globalThis.chrome.windows){try{globalThis.chrome.windows=_mkWindows();}catch(_e){}}if(typeof globalThis.browser!=="undefined"&&globalThis.browser&&!globalThis.browser.windows){try{globalThis.browser.windows=_mkWindows();}catch(_e){}}}',
        // chrome.cookies is not implemented by Electron. Define it at SW boot (before the
        // extension's top-level runs) so chrome.cookies.onChanged listeners register; the
        // read/write methods route through the bridge (wired by the SW shim as
        // __cortexCookieBridge), and the main process drives onChanged via
        // __cortexDispatchCookieChanged.
        'if(globalThis.chrome&&!globalThis.chrome.cookies){var _ccl=[];var _ccCall=function(api,d,cb){var p=(typeof globalThis.__cortexCookieBridge==="function")?globalThis.__cortexCookieBridge(api,[d||{}]):Promise.reject(new Error("cookies bridge unavailable"));if(typeof cb==="function"){p.then(function(v){cb(v);},function(){cb(undefined);});return undefined;}return p;};globalThis.chrome.cookies={getAll:function(d,cb){return _ccCall("cookies.getAll",d,cb);},get:function(d,cb){return _ccCall("cookies.get",d,cb);},set:function(d,cb){return _ccCall("cookies.set",d,cb);},remove:function(d,cb){return _ccCall("cookies.remove",d,cb);},getAllCookieStores:function(cb){var s=[{id:"0",tabIds:[]}];if(typeof cb==="function"){cb(s);return undefined;}return Promise.resolve(s);},onChanged:{addListener:function(f){if(typeof f==="function"&&_ccl.indexOf(f)<0)_ccl.push(f);},removeListener:function(f){var i=_ccl.indexOf(f);if(i>=0)_ccl.splice(i,1);},hasListener:function(f){return _ccl.indexOf(f)>=0;}}};globalThis.__cortexDispatchCookieChanged=function(ci){var l=_ccl.slice();for(var i=0;i<l.length;i++){try{l[i](ci);}catch(_e){}}};}',
        '',
      ].join('\n');
      writeExtensionRuntimeFileAtomic(swPath, `${prefixes.join('\n')}${polyfill}${existing}`);
      return true;
    } catch {
      return false; // best effort — don't block install
    }
  }

  // The service-worker polyfill only covers the background worker. Extension HTML pages
  // (popup, home, notification, etc.) run in their own renderer and ALSO crash on the
  // missing browser.windows / chrome.sessions APIs. Their CSP is `script-src 'self'`, so
  // inline scripts are blocked — we ship the stub as a same-origin .js file and inject a
  // <script src> as the first element of each page's <head> so it runs before the bundle.
  function patchExtensionPagePolyfills(extensionDir) {
    try {
      const pagePolyfill = [
        '/* cortex page polyfill — injected by Cortex internal browser */',
        '(function(){',
        'if(typeof globalThis.window==="undefined"){globalThis.window=globalThis;}',
        'if(typeof requestAnimationFrame==="undefined"){globalThis.requestAnimationFrame=function(cb){return setTimeout(cb,16);};}',
        // Electron has no chrome.tabs.getCurrent and MetaMask awaits it while starting. Answer
        // undefined, Chrome's own value outside a tab, so no caller can act on the wrong tab.
        'if(globalThis.chrome&&globalThis.chrome.tabs&&!globalThis.chrome.tabs.getCurrent){globalThis.chrome.tabs.getCurrent=function(cb){if(typeof cb==="function"){cb(undefined);return;}return Promise.resolve(undefined);};}',
        'if(typeof cancelAnimationFrame==="undefined"){globalThis.cancelAnimationFrame=function(id){clearTimeout(id);};}',
        'if(globalThis.chrome&&!globalThis.chrome.sessions){var _se={addListener:function(){},removeListener:function(){},hasListener:function(){return false;}};globalThis.chrome.sessions={onChanged:_se,onRemoved:_se,getRecentlyClosed:function(){},getDevices:function(){},restore:function(){},MAX_SESSION_RESULTS:25};}',
        'if(globalThis.chrome||globalThis.browser){var _winNoop=function(){};var _winEv=function(){return {addListener:_winNoop,removeListener:_winNoop,hasListener:function(){return false;}};};var _mkWindows=function(){return {onRemoved:_winEv(),onCreated:_winEv(),onFocusChanged:_winEv(),onBoundsChanged:_winEv(),create:function(){return Promise.resolve(null);},update:function(){return Promise.resolve(null);},remove:function(){return Promise.resolve();},get:function(){return Promise.resolve(null);},getCurrent:function(){return Promise.resolve(null);},getLastFocused:function(){return Promise.resolve(null);},getAll:function(){return Promise.resolve([]);},WINDOW_ID_NONE:-1,WINDOW_ID_CURRENT:-2};};if(globalThis.chrome&&!globalThis.chrome.windows){try{globalThis.chrome.windows=_mkWindows();}catch(_e){}}if(typeof globalThis.browser!=="undefined"&&globalThis.browser&&!globalThis.browser.windows){try{globalThis.browser.windows=_mkWindows();}catch(_e){}}}',
        '})();',
        '',
      ].join('\n');
      const polyfillFileName = 'cortex-page-polyfill.js';
      fs.writeFileSync(path.join(extensionDir, polyfillFileName), pagePolyfill, 'utf8');

      // Pages we must NOT inject into. Sandboxed pages (manifest.sandbox.pages) and the
      // offscreen document run under LavaMoat/SES scuttling (MetaMask Snaps host); a script
      // that touches globalThis.chrome there throws "property chrome is inaccessible under
      // scuttling mode" and crashes the Snaps execution environment. These pages are not
      // UI surfaces that call browser.windows, so they don't need the stub anyway.
      const skipPages = new Set(['offscreen.html']);
      try {
        const manifest = readExtensionManifest(extensionDir);
        const sandboxPages = manifest?.sandbox?.pages;
        if (Array.isArray(sandboxPages)) {
          for (const p of sandboxPages) {
            if (typeof p === 'string') skipPages.add(path.basename(p).toLowerCase());
          }
        }
      } catch { /* no manifest / no sandbox */ }

      const injectTag = `<script src="${polyfillFileName}"></script>`;
      for (const entry of fs.readdirSync(extensionDir)) {
        if (!entry.toLowerCase().endsWith('.html')) continue;
        if (skipPages.has(entry.toLowerCase())) continue;
        const htmlPath = path.join(extensionDir, entry);
        let html;
        try {
          html = fs.readFileSync(htmlPath, 'utf8');
        } catch {
          continue;
        }
        if (html.includes(polyfillFileName)) continue;
        // Insert immediately after the opening <head ...> tag so it runs before any
        // deferred bundle script. Skip pages without a <head> (rare/sandbox frames).
        const headMatch = html.match(/<head[^>]*>/i);
        if (!headMatch) continue;
        const insertAt = headMatch.index + headMatch[0].length;
        const patched = html.slice(0, insertAt) + injectTag + html.slice(insertAt);
        fs.writeFileSync(htmlPath, patched, 'utf8');
      }
    } catch { /* best effort — don't block install */ }
  }

  function copyFolder(source, destination) {
    if (typeof fs.cpSync === 'function') {
      fs.cpSync(source, destination, { recursive: true, force: true });
      return;
    }

    const entries = [{ source, destination }];
    while (entries.length) {
      const node = entries.pop();
      if (!node) continue;
      const files = fs.readdirSync(node.source, { withFileTypes: true });
      fs.mkdirSync(node.destination, { recursive: true });
      for (const file of files) {
        const childSource = path.join(node.source, file.name);
        const childDestination = path.join(node.destination, file.name);
        if (file.isDirectory()) {
          entries.push({ source: childSource, destination: childDestination });
        } else {
          fs.copyFileSync(childSource, childDestination);
        }
      }
    }
  }

  ipcMain.on('internal-browser-inspected', (event, payload) => {
    const page = pageByWebContentsId(event.sender.id);
    if (!page) return;
    addSelectedElement(page, payload, payload?.addToContext !== false);
  });

  ipcMain.on('internal-browser-console', (event, payload) => {
    const page = pageByWebContentsId(event.sender.id);
    if (!page) return;
    pushConsoleEvent({
      id: randomUUID(),
      sequence: nextDiagnosticsSequence(),
      timestamp: new Date().toISOString(),
      pageId: page.id,
      workspaceOwner: page.workspaceOwner || undefined,
      pageUrl: redactUrl(page.webContents.getURL()),
      type: normalizeConsoleType(payload?.type),
      text: sanitizeDiagnosticText(payload?.text || ''),
      location: payload?.url ? {
        url: redactUrl(payload.url),
        lineNumber: numberOrUndefined(payload.lineNumber),
        columnNumber: numberOrUndefined(payload.columnNumber),
      } : undefined,
    });
  });

  ipcMain.on('internal-browser-action-recorded', (event, payload) => {
    const page = pageByWebContentsId(event.sender.id);
    if (!page) return;
    recordBrowserAction(page, payload);
  });

  // A page's own window.close() (see browser-preload.js). It must close only
  // that page: Electron's default closes the owner window, which for a docked
  // tab is the Cortex workspace.
  ipcMain.on('internal-browser-close-request', (event) => {
    if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) return;
    const page = pageByWebContentsId(event.sender.id);
    if (!page) return;
    handlePageCloseRequest(page);
  });

  async function startBridge({ port: exactPort } = {}) {
    if (exactPort !== undefined && exactPort !== 0) assertInternalBrowserBridgePort(exactPort);
    await ensureExtensionsLoaded();
    // A development Next sibling already owns this exact destination. If it
    // was taken, fail the bind instead of silently moving to another port.
    const port = exactPort ?? await findAvailablePort(preferredBridgePort, bridgeHost);
    await new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        handleHttpRequest(req, res).catch((err) => {
          writeJson(res, err.status || 500, {
            error: err.message || 'Internal browser failed',
            ...(typeof err.code === 'string' ? { code: err.code } : {}),
            ...(typeof err.actionUrl === 'string' ? { actionUrl: err.actionUrl } : {}),
          });
        });
      });
      server.once('error', reject);
      server.listen(port, bridgeHost, () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          server.close();
          reject(new Error('Internal browser bridge address is unavailable.'));
          return;
        }
        state.bridgeServer = server;
        state.bridgeUrl = `http://${bridgeHost}:${address.port}/api/internal-browser`;
        resolve();
      });
    });
    return state.bridgeUrl;
  }

  function stopBridge() {
    state.shuttingDown = true;
    whopPurchaseRestore.cancel();
    clearPostizCaptureWatcher();
    clearVoiceApiKeyWatcher();
    for (const pluginWindow of appPluginWindows.values()) {
      try { if (!pluginWindow.isDestroyed()) pluginWindow.close(); } catch {}
    }
    appPluginWindows.clear();
    for (const entry of state.extensionAlarms.values()) clearTimeout(entry.timer);
    state.extensionAlarms.clear();
    for (const entry of [...state.extensionNotifications.values()]) {
      try { entry.notification.close(); } catch {}
    }
    state.extensionNotifications.clear();
    for (const extensionId of [...state.extensionOffscreenDocuments.keys()]) {
      closeExtensionOffscreenDocument(extensionId);
    }
    closeAllPages();
    try {
      state.bridgeServer?.close();
    } catch {}
    state.bridgeServer = null;
  }

  async function handleHttpRequest(req, res) {
    const requestUrl = new URL(req.url || '/', `http://${bridgeHost}`);
    if (req.method === 'GET' && serveLoopbackAppRuntime(requestUrl.pathname, res)) {
      return;
    }
    if (req.method === 'GET' && isWalletHarnessRequestPath(requestUrl.pathname)) {
      writeHtml(res, 200, walletHarnessHtml());
      return;
    }

    if (requestUrl.pathname === '/api/ai-trader/legacy-infer') {
      const origin = String(req.headers.origin || '');
      const runtime = getRuntimeByIdentifier('ai-trader');
      const runtimeId = runtime?.electronId || runtime?.id || '';
      if (origin && (!runtimeId || origin !== `chrome-extension://${runtimeId}`)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'AI_TRADER_LEGACY_ORIGIN_FORBIDDEN' });
        return;
      }
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'content-type, x-cortex-ai-trader-legacy-token');
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        writeJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const suppliedToken = String(req.headers['x-cortex-ai-trader-legacy-token'] || '');
      if (!webConversationTestUtils.bridgeTokenMatches(suppliedToken, aiTraderLegacyInferenceToken)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'AI_TRADER_LEGACY_BRIDGE_FORBIDDEN' });
        return;
      }
      if (typeof aiTraderNativeHandlers?.legacyInferFromWorker !== 'function') {
        throw statusError('AI Trader CLI inference is unavailable', 503);
      }
      const body = await readJsonBody(req, 13 * 1024 * 1024);
      writeJson(res, 200, await aiTraderNativeHandlers.legacyInferFromWorker(body));
      return;
    }

    if (requestUrl.pathname !== '/api/internal-browser') {
      writeJson(res, 404, { error: 'Not found' });
      return;
    }

    if (req.method === 'GET') {
      const workspaceOwner = normalizeWorkspaceOwner(req.headers['x-cortex-workspace-owner']);
      writeJson(res, 200, await workspaceOwnerScope.run(workspaceOwner, () => snapshot({
        includeScreenshot: requestUrl.searchParams.get('screenshot') === '1',
        includeClaudeAuthCode: requestUrl.searchParams.get('claudeAuthCode') === '1',
      })));
      return;
    }

    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const body = await readJsonBody(req);
    if (body?.action === 'web-conversation') {
      const suppliedToken = String(req.headers['x-cortex-web-conversation-token'] || '');
      if (!webConversationTestUtils.bridgeTokenMatches(suppliedToken, webConversationBridgeToken)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'WEB_HISTORY_BRIDGE_FORBIDDEN' });
        return;
      }
    }
    if (body?.action === 'appstore-ai-trader' || body?.action === 'mini-app-agent') {
      const expected = String(getAppStoreLifecycleToken() || '');
      if (!expected || !webConversationTestUtils.bridgeTokenMatches(String(req.headers['x-cortex-appstore-token'] || ''), expected)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'APPSTORE_LIFECYCLE_FORBIDDEN' });
        return;
      }
    }
    if (['app-background-page', 'app-site-bridge', 'google-setup'].includes(body?.action)) {
      const suppliedToken = String(req.headers['x-cortex-app-browser-token'] || '');
      if (!webConversationTestUtils.bridgeTokenMatches(suppliedToken, webConversationBridgeToken)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'APP_BACKGROUND_BROWSER_FORBIDDEN' });
        return;
      }
    }
    // Agent script injection runs approved code in signed-in pages. Only the
    // Next route, after capability validation and mandatory approval, holds the
    // bridge token; another local caller cannot skip that approval here.
    if (String(body?.action || '').startsWith('inject-')) {
      const suppliedToken = String(req.headers['x-cortex-web-conversation-token'] || '');
      if (!webConversationTestUtils.bridgeTokenMatches(suppliedToken, webConversationBridgeToken)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'CORTEX_BROWSER_INJECT_FORBIDDEN' });
        return;
      }
    }
    if (String(body?.action || '').startsWith('ai-trader-')) {
      const suppliedToken = String(req.headers['x-cortex-ai-trader-token'] || '');
      if (!webConversationTestUtils.bridgeTokenMatches(suppliedToken, aiTraderBridgeToken)) {
        writeJson(res, 403, { error: 'Forbidden', code: 'AI_TRADER_BRIDGE_FORBIDDEN' });
        return;
      }
    }
    // The workspace owner is transport scope, not an action argument: handlers
    // with an exact key allowlist (Whop restore/cancel, App Store lifecycle)
    // reject any extra field, so it must not reach them.
    const { __cortexWorkspaceOwner, ...actionBody } = body || {};
    const workspaceOwner = normalizeWorkspaceOwner(__cortexWorkspaceOwner);
    writeJson(res, 200, await workspaceOwnerScope.run(workspaceOwner, () => handleAction(actionBody)));
  }

  function registerLoopbackAppRuntime(appId, runtimeDir) {
    const normalizedId = normalizeLoopbackAppId(appId);
    const resolvedRoot = fs.realpathSync(path.resolve(String(runtimeDir || '')));
    if (!fs.statSync(resolvedRoot).isDirectory()) {
      throw statusError(`Loopback app runtime is not a directory: ${normalizedId}`, 400);
    }
    const current = loopbackAppRuntimes.get(normalizedId);
    if (current && current !== resolvedRoot) {
      throw statusError(`Loopback app runtime is already registered: ${normalizedId}`, 409);
    }
    loopbackAppRuntimes.set(normalizedId, resolvedRoot);
    return { id: normalizedId, root: resolvedRoot };
  }

  function unregisterLoopbackAppRuntime(appId, runtimeDir) {
    const normalizedId = normalizeLoopbackAppId(appId);
    const current = loopbackAppRuntimes.get(normalizedId);
    if (!current) return false;
    if (runtimeDir) {
      let requestedRoot;
      try { requestedRoot = fs.realpathSync(path.resolve(String(runtimeDir))); } catch { return false; }
      if (requestedRoot !== current) return false;
    }
    loopbackAppRuntimes.delete(normalizedId);
    return true;
  }

  function loopbackAppRuntimeUrl(appId, assetPath = 'index.html') {
    const normalizedId = normalizeLoopbackAppId(appId);
    if (!loopbackAppRuntimes.has(normalizedId)) {
      throw statusError(`Loopback app runtime is not registered: ${normalizedId}`, 404);
    }
    if (!state.bridgeUrl) throw statusError('Internal browser loopback server is not ready', 503);
    const normalizedAsset = normalizeLoopbackAppAssetPath(assetPath);
    const target = new URL(state.bridgeUrl);
    target.pathname = `${LOOPBACK_APP_PATH_PREFIX}${normalizedId}/${normalizedAsset}`;
    target.search = '';
    target.hash = '';
    return target.toString();
  }

  function serveLoopbackAppRuntime(pathname, res) {
    if (!String(pathname || '').startsWith(LOOPBACK_APP_PATH_PREFIX)) return false;
    const remainder = String(pathname).slice(LOOPBACK_APP_PATH_PREFIX.length);
    const slashIndex = remainder.indexOf('/');
    if (slashIndex <= 0) {
      writeLoopbackAppError(res, 404, 'Loopback app asset not found');
      return true;
    }

    let appId;
    let assetPath;
    try {
      appId = normalizeLoopbackAppId(decodeURIComponent(remainder.slice(0, slashIndex)));
      assetPath = normalizeLoopbackAppAssetPath(decodeURIComponent(remainder.slice(slashIndex + 1)));
    } catch {
      writeLoopbackAppError(res, 404, 'Loopback app asset not found');
      return true;
    }
    const runtimeRoot = loopbackAppRuntimes.get(appId);
    if (!runtimeRoot) {
      writeLoopbackAppError(res, 404, 'Loopback app runtime is not registered');
      return true;
    }
    const contentType = LOOPBACK_APP_CONTENT_TYPES[path.extname(assetPath).toLowerCase()];
    if (!contentType) {
      writeLoopbackAppError(res, 404, 'Loopback app asset type is not allowed');
      return true;
    }

    let assetFile;
    try {
      assetFile = fs.realpathSync(path.resolve(runtimeRoot, ...assetPath.split('/')));
      if (assetFile !== runtimeRoot && !assetFile.startsWith(`${runtimeRoot}${path.sep}`)) {
        throw new Error('outside runtime root');
      }
      if (!fs.statSync(assetFile).isFile()) throw new Error('not a file');
    } catch {
      writeLoopbackAppError(res, 404, 'Loopback app asset not found');
      return true;
    }

    const body = fs.readFileSync(assetFile);
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': body.length,
      'cache-control': 'no-store',
      'cross-origin-resource-policy': 'same-origin',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
    return true;
  }

  async function handleAction(body) {
    const action = String(body.action || '');
    switch (action) {
      case 'adopt-workspace-owner':
        return adoptWorkspaceOwner(body);
      case 'web-conversation':
        return webConversations.handle(body);
      case 'app-background-page':
        return handleAppBackgroundPage(body);
      case 'app-site-bridge':
        return appSiteBridge.handle(body);
      case 'google-setup':
        if (typeof googleSetupHandler !== 'function') throw statusError('Google setup is still starting.', 503);
        return googleSetupHandler(String(body.operation || ''), body.projectId, body.url);
      case 'mini-app-agent':
        if (typeof miniAppAgentHandler !== 'function') throw statusError('Mini app actions are still starting.', 503);
        return miniAppAgentHandler(String(body.operation || ''), body.input);
      case 'appstore-ai-trader':
        if (Object.keys(body).some((key) => !['action', 'operation'].includes(key))
          || !['status', 'install', 'update', 'repair', 'uninstall'].includes(body.operation)) throw statusError('Invalid App Store native lifecycle request', 400);
        if (typeof aiTraderNativeHandlers?.appStoreLifecycleFromHost !== 'function') throw statusError('AI Trader lifecycle is unavailable', 503);
        return aiTraderNativeHandlers.appStoreLifecycleFromHost(body.operation);
      case 'ai-trader-status':
        return aiTraderStatusForAgent();
      case 'ai-trader-get-config':
        if (typeof aiTraderNativeHandlers?.getConfigFromMcp !== 'function') throw statusError('AI Trader native config control is unavailable', 503);
        return aiTraderNativeHandlers.getConfigFromMcp();
      case 'ai-trader-update-config':
        if (typeof aiTraderNativeHandlers?.updateConfigFromMcp !== 'function') throw statusError('AI Trader native config control is unavailable', 503);
        return aiTraderNativeHandlers.updateConfigFromMcp(body);
      case 'ai-trader-update-prompts': {
        if (typeof aiTraderNativeHandlers?.updatePromptsFromMcp !== 'function') throw statusError('AI Trader native prompt control is unavailable', 503);
        const serialized = JSON.stringify(body || {});
        if (serialized.length > 64 * 1024) throw statusError('AI Trader prompt update exceeds the 64 KiB bridge limit', 413);
        return aiTraderNativeHandlers.updatePromptsFromMcp(body);
      }
      case 'ai-trader-providers':
        if (typeof aiTraderNativeHandlers?.providersFromMcp !== 'function') throw statusError('AI Trader native provider control is unavailable', 503);
        return aiTraderNativeHandlers.providersFromMcp({ force: body.force === true });
      case 'ai-trader-provider-models':
        if (typeof aiTraderNativeHandlers?.providerModelsFromMcp !== 'function') throw statusError('AI Trader native provider control is unavailable', 503);
        return aiTraderNativeHandlers.providerModelsFromMcp({
          provider: String(body.provider || ''),
          force: body.force === true,
        });
      case 'ai-trader-select-provider':
        if (typeof aiTraderNativeHandlers?.selectProviderFromMcp !== 'function') throw statusError('AI Trader native provider control is unavailable', 503);
        return aiTraderNativeHandlers.selectProviderFromMcp({
          provider: String(body.provider || ''),
          model: typeof body.model === 'string' ? body.model : '',
          reasoning: typeof body.reasoning === 'string' ? body.reasoning : '',
          test: body.test !== false,
        });
      case 'ai-trader-test-provider':
        if (typeof aiTraderNativeHandlers?.testProviderFromMcp !== 'function') throw statusError('AI Trader native provider control is unavailable', 503);
        return aiTraderNativeHandlers.testProviderFromMcp({
          provider: String(body.provider || ''),
          model: typeof body.model === 'string' ? body.model : '',
        });
      case 'ai-trader-set-coins':
        if (typeof aiTraderNativeHandlers?.setCoinsFromMcp !== 'function') throw statusError('AI Trader native coin control is unavailable', 503);
        return aiTraderNativeHandlers.setCoinsFromMcp({
          symbols: normalizeAiTraderSymbols(body.symbols),
          openCharts: body.openCharts !== false,
        });
      case 'ai-trader-capture-charts':
        if (typeof aiTraderNativeHandlers?.captureChartsFromMcp !== 'function') throw statusError('AI Trader native chart capture is unavailable', 503);
        return aiTraderNativeHandlers.captureChartsFromMcp({
          symbols: normalizeAiTraderSymbols(body.symbols),
          includeBtc: body.includeBtc !== false,
          timeframes: Array.isArray(body.timeframes) ? body.timeframes : undefined,
        });
      case 'ai-trader-prepare-trades':
        if (typeof aiTraderNativeHandlers?.prepareFromMcp !== 'function') throw statusError('AI Trader prepare registry is unavailable', 503);
        return aiTraderNativeHandlers.prepareFromMcp(normalizeAiTraderDecisions(body.decisions));
      case 'ai-trader-execute-prepared-trade':
        if (typeof aiTraderNativeHandlers?.executeFromMcp !== 'function') throw statusError('AI Trader prepare registry is unavailable', 503);
        return aiTraderNativeHandlers.executeFromMcp({
          planToken: String(body.planToken || ''),
          acknowledgement: String(body.acknowledgement || ''),
        });
      case 'ai-trader-cancel-order':
        if (typeof aiTraderNativeHandlers?.cancelOrderFromMcp !== 'function') throw statusError('AI Trader native order control is unavailable', 503);
        return aiTraderNativeHandlers.cancelOrderFromMcp({
          orderId: String(body.orderId || ''),
          symbol: String(body.symbol || ''),
          acknowledgement: String(body.acknowledgement || ''),
        });
      case 'ai-trader-close-position':
        if (typeof aiTraderNativeHandlers?.closePositionFromMcp !== 'function') throw statusError('AI Trader native order control is unavailable', 503);
        return aiTraderNativeHandlers.closePositionFromMcp({
          symbol: String(body.symbol || ''),
          side: typeof body.side === 'string' ? body.side : '',
          percentage: Number(body.percentage),
          acknowledgement: String(body.acknowledgement || ''),
        });
      case 'ai-trader-update-tp-sl':
        if (typeof aiTraderNativeHandlers?.updateTpSlFromMcp !== 'function') throw statusError('AI Trader native order control is unavailable', 503);
        return aiTraderNativeHandlers.updateTpSlFromMcp({
          ...body,
          acknowledgement: String(body.acknowledgement || ''),
        });
      case 'ai-trader-execute-trades':
        throw statusError('Direct AI Trader execution is disabled; prepare a one-use native plan first', 410);
      case 'ai-trader-stop':
        if (typeof aiTraderNativeHandlers?.stopFromMcp !== 'function') throw statusError('AI Trader native stop control is unavailable', 503);
        return aiTraderNativeHandlers.stopFromMcp();
      case 'capture-postiz-provider':
        return capturePostizProvider(body);
      case 'capture-whop-license':
        return captureWhopLicense(body);
      case 'start-whop-purchase-restore': {
        if (Object.keys(body).some((key) => !['action', 'productId', '__cortexTrustedAgent'].includes(key))
          || !whopLicenseCapturePlan(body.productId)) throw statusError('Invalid Whop purchase restore request', 400);
        const page = await ensurePage();
        // Return the minted scope immediately so Close/Cancel can disarm an
        // attempt even while cookie reads or sign-in navigation are pending.
        void whopPurchaseRestore.start(body.productId, page).catch(() => undefined);
        return snapshot({ includeScreenshot: false });
      }
      case 'cancel-whop-purchase-restore':
        if (Object.keys(body).some((key) => !['action', 'restoreId', '__cortexTrustedAgent'].includes(key))
          || typeof body.restoreId !== 'string') throw statusError('Invalid Whop purchase restore cancellation', 400);
        whopPurchaseRestore.cancel(body.restoreId);
        return { ok: true };
      case 'skool-request':
        return skoolRequest(body.payload);
      case 'setup-voice-api-key':
        return setupVoiceApiKey(body);
      case 'setup-github-pat':
        return setupGithubPat();
      case 'cancel-github-pat-setup':
        githubPatWatcher?.stop();
        return { ok: true };
      case 'start':
      case 'navigate':
        return navigate(body.url, body.settle);
      case 'query-elements':
        return queryElements(body);
      case 'inspect':
        return inspectAt(
          actionTarget(body, { required: true }),
          body.addToContext !== false,
          body.pageId,
        );
      case 'click':
        return clickAt(
          actionTarget(body, { required: true }),
          body.addToContext === true,
          body.pageId,
          body.settle,
        );
      case 'type':
        return typeText(
          String(body.text || '').slice(0, 2000),
          actionTarget(body, { legacyFocus: true }),
          body.pageId,
        );
      case 'press':
        return pressKey(String(body.key || ''), actionTarget(body, { legacyFocus: true }), body.pageId);
      case 'scroll':
        return scrollBy(
          optionalFiniteActionNumber(body, 'deltaX', 0),
          requiredFiniteActionNumber(body, 'deltaY'),
          actionTarget(body, { legacyFocus: true }),
          body.pageId,
        );
      case 'hover':
        return hoverAt(actionTarget(body, { required: true }), body.pageId);
      case 'select-option':
        return selectOption(
          actionTarget(body, { required: true }),
          optionSelection(body),
          body.pageId,
        );
      case 'drag':
        return dragBetween(
          actionTarget(body.from, { required: true }),
          actionTarget(body.to, { required: true }),
          body.steps,
          body.pageId,
        );
      case 'fill-form':
        return browserDevtools.fillForm(body, String(body.__cortexDevtoolsOwner || 'renderer'));
      case 'upload-file':
        return uploadFiles(body);
      case 'handle-dialog':
        return browserDevtools.handleDialog(body, String(body.__cortexDevtoolsOwner || 'renderer'));
      case 'wait-for':
        return waitFor(body, body.pageId);
      case 'page-text':
        return pageText(body.maxChars, body.pageId);
      case 'activate-page':
        return activatePage(String(body.id || ''));
      case 'close-page':
        return closePage(String(body.id || ''));
      case 'open-page-window':
        return openPageWindow(body);
      case 'new-page':
        openUrlInNewPage(String(body.url || ''));
        return snapshot({ includeScreenshot: false });
      case 'back':
        return goBack();
      case 'forward':
        return goForward();
      case 'reload':
        return reload();
      case 'focus':
        return focus();
      case 'auth-fallback':
        return authFallback();
      case 'stop':
        return stop();
      case 'clear-data':
        return clearBrowserData();
      case 'postiz-clear-site-data':
        return clearPostizSiteData(body);
      case 'postiz-session-status':
        return postizSessionStatus(body);
      case 'postiz-sign-in':
        return postizSignIn(body);
      case 'start-recording':
        return startActionRecording(body);
      case 'stop-recording':
        return stopActionRecording();
      case 'cancel-recording':
        return cancelActionRecording();
      case 'record-viewport':
        return recordViewport(body);
      case 'save-action-recording':
        return saveActionRecording(body);
      case 'remove-saved-action-recording':
        return removeSavedActionRecording(String(body.id || ''));
      case 'clear-saved-action-recordings':
        return clearSavedActionRecordings();
      case 'clear-context':
        clearCurrentWorkspaceContext();
        markChanged();
        return snapshot({ includeScreenshot: false });
      case 'remove-context':
        state.contextItems = state.contextItems.filter((item) => (
          item.id !== String(body.id || '') || !contextItemMatchesWorkspaceOwner(item)
        ));
        if (state.selected?.id === String(body.id || '') && contextItemMatchesWorkspaceOwner(state.selected)) {
          state.selected = null;
        }
        markChanged();
        return snapshot({ includeScreenshot: false });
      case 'context-summary':
        return { text: await formatContextForPrompt() };
      case 'extension-list':
      case 'list-extensions':
        return getExtensionListForAgent();
      case 'extension-dev-context':
        return getExtensionDevContextForAgent(String(body.id || body.extensionId || ''));
      case 'extension-inspect':
        return inspectExtensionForAgent(String(body.id || body.extensionId || ''));
      case 'extension-logs':
        return getExtensionLogForAgent(String(body.id || body.extensionId || ''), diagnosticQuery(body));
      case 'extension-clear-logs':
        return clearExtensionLogsForAgent(String(body.id || body.extensionId || ''));
      case 'extension-probe':
        return probeExtensionForAgent(String(body.id || body.extensionId || ''));
      case 'extension-eval':
        return evaluateExtensionForAgent(String(body.id || body.extensionId || ''), String(body.expression || ''));
      case 'extension-trigger-action':
        return triggerExtensionAction(String(body.id || body.extensionId || ''));
      case 'extension-install-unpacked':
      case 'install-extension':
        if (typeof body.path !== 'string' && typeof body.sourcePath !== 'string') {
          throw statusError('path is required', 400);
        }
        await installFromUnpacked(path.resolve(String(body.path || body.sourcePath)), {
          source: 'local-unpacked',
          trustedAgent: body.__cortexTrustedAgent === true,
        });
        return getExtensionListForAgent();
      case 'extension-sync-source':
        return syncExtensionSourceForAgent(String(body.id || body.extensionId || ''));
      case 'extension-reload':
      case 'reload-extension':
        return reloadExtensionForAgent(String(body.id || body.extensionId || ''));
      case 'remove-extension': {
        const resolved = resolveInstalledExtension(String(body.id || body.extensionId || ''));
        await removeExtension(resolved.info.id);
        return getExtensionListForAgent();
      }
      case 'toggle-extension': {
        const resolved = resolveInstalledExtension(String(body.id || body.extensionId || ''));
        await setExtensionEnabled(resolved.info.id, body.enabled === true);
        return getExtensionListForAgent();
      }
      case 'wallet-status':
        return walletStatus(body);
      case 'wallet-request':
        return walletRequest(body);
      case 'wallet-connect':
        return walletConnect(body);
      case 'wallet-resolve-chain':
        return walletResolveChain(body);
      case 'wallet-resolve-asset':
        return walletResolveAsset(body);
      case 'wallet-prepare-transfer':
        return walletPrepareTransfer(body);
      case 'wallet-submit-transfer':
        return walletSubmitTransfer(body);
      case 'wallet-tx-receipt':
        return walletTxReceipt(body);
      case 'wallet-approval-status':
        return walletApprovalStatus(body);
      case 'wallet-auto-policy-set':
        return walletAutoPolicySet(body);
      case 'wallet-auto-policy-status':
        return walletAutoPolicyStatus();
      case 'wallet-auto-policy-clear':
        return walletAutoPolicyClear();
      case 'network-summary':
        return getNetworkLog(diagnosticQuery(body));
      case 'network-body':
        return getNetworkBody(body);
      case 'console-summary':
        return getConsoleLog(diagnosticQuery(body));
      case 'diagnostics-summary':
        return getDiagnostics(diagnosticQuery(body));
      case 'devtools-read':
        return browserDevtools.read(body);
      case 'devtools-evaluate':
        return browserDevtools.evaluate(body, String(body.__cortexDevtoolsOwner || 'renderer'));
      case 'set-viewport':
        return setViewport(body);
      case 'devtools-emulate':
        return emulateKeepingViewport(body);
      case 'devtools-profile':
        return browserDevtools.profile({ ...body, action: body.profileAction }, String(body.__cortexDevtoolsOwner || 'renderer'));
      case 'devtools-cleanup':
        await browserDevtools.cleanup(String(body.__cortexDevtoolsOwner || 'renderer'));
        await restoreViewportOverrides();
        return { cleaned: true };
      case 'inject-target':
        return browserInjection.target(body);
      case 'inject-run':
        return browserInjection.run(body);
      case 'inject-register':
        return browserInjection.register(body, String(body.__cortexInjectionOwner || ''), 'script');
      case 'inject-register-css':
        return browserInjection.register(body, String(body.__cortexInjectionOwner || ''), 'css');
      case 'inject-list':
        return browserInjection.list(String(body.__cortexInjectionOwner || ''));
      case 'inject-remove':
        return browserInjection.remove(body, String(body.__cortexInjectionOwner || ''));
      case 'clear-network':
        state.networkEvents = clearCurrentWorkspaceDiagnostics(state.networkEvents);
        return { diagnostics: diagnosticsSummary() };
      case 'clear-console':
        state.consoleEvents = clearCurrentWorkspaceDiagnostics(state.consoleEvents);
        return { diagnostics: diagnosticsSummary() };
      case 'clear-diagnostics':
        state.networkEvents = clearCurrentWorkspaceDiagnostics(state.networkEvents);
        state.consoleEvents = clearCurrentWorkspaceDiagnostics(state.consoleEvents);
        return { diagnostics: diagnosticsSummary() };
      case 'history-list':
        return getHistoryLog({ ...diagnosticQuery(body), query: typeof body.query === 'string' ? body.query : undefined });
      case 'history-top-sites':
        return { entries: historyTopSites(diagnosticLimit(body.limit)) };
      case 'history-clear':
        return clearHistory();
      default:
        throw statusError(`Unknown action: ${action}`, 400);
    }
  }

  async function setViewport(body) {
    const page = await interactionPage(body.pageId);
    if (body.reset === true) await viewportOverrides.clear(page);
    else await viewportOverrides.set(page, body.width);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  // DevTools emulation shares one device-metrics slot with the viewport
  // override: an explicit DevTools viewport replaces it, a reset restores it.
  async function emulateKeepingViewport(body) {
    const result = await browserDevtools.emulate(body, String(body.__cortexDevtoolsOwner || 'renderer'));
    const page = await interactionPage(result.pageId);
    if (result.reset) await viewportOverrides.apply(page, { force: true });
    else if (body.viewport !== undefined) delete page.viewportOverride;
    return result;
  }

  async function restoreViewportOverrides() {
    await Promise.allSettled(state.pages.map((page) => viewportOverrides.apply(page, { force: true })));
  }

  // Rescale after the native view changes size.
  function refitViewport(page) {
    void viewportOverrides.apply(page).catch(() => {});
  }

  function setBounds(input, workspaceOwnerOverride) {
    const requestedOwner = normalizeWorkspaceOwner(workspaceOwnerOverride);
    if (requestedOwner && currentWorkspaceOwner() !== requestedOwner) {
      return workspaceOwnerScope.run(requestedOwner, () => setBounds(input));
    }
    const bounds = input && typeof input === 'object' ? input : {};
    const wasVisible = state.bounds.visible;
    state.bounds = {
      x: clampInt(bounds.x, 0, 10000),
      y: clampInt(bounds.y, 0, 10000),
      width: clampInt(bounds.width, 0, 10000),
      height: clampInt(bounds.height, 0, 10000),
      visible: bounds.visible === true,
    };
    if (state.bounds.visible && state.bounds.width >= 20 && state.bounds.height >= 20) {
      state.lastVisibleBounds = { ...state.bounds };
    }
    applyActiveViewBounds({ promote: !wasVisible && state.bounds.visible });
  }

  async function capturePostizProvider(body) {
    const provider = String(body?.provider || '').trim().toLowerCase();
    const plan = postizCapturePlan(provider);
    if (!plan) throw statusError('Unsupported Postiz provider.', 400);

    if (!postizCaptureFlow || postizCaptureFlow.provider !== provider) {
      startPostizCaptureWatcher({
        provider,
        plan,
        preferredAppId: typeof body?.appId === 'string' ? body.appId : '',
        youtubeRedirectUrl: typeof body?.youtubeRedirectUrl === 'string' ? body.youtubeRedirectUrl : '',
        whopRedirectUrl: typeof body?.whopRedirectUrl === 'string' ? body.whopRedirectUrl : '',
      });
    } else {
      postizCaptureFlow.plan = plan;
      if (typeof body?.appId === 'string' && body.appId.trim()) {
        postizCaptureFlow.preferredAppId = body.appId.trim();
      }
      if (typeof body?.youtubeRedirectUrl === 'string' && body.youtubeRedirectUrl.trim()) {
        postizCaptureFlow.youtubeRedirectUrl = body.youtubeRedirectUrl.trim();
      }
      if (typeof body?.whopRedirectUrl === 'string' && body.whopRedirectUrl.trim()) {
        postizCaptureFlow.whopRedirectUrl = body.whopRedirectUrl.trim();
      }
    }

    if (postizCaptureFlow.values && Object.keys(postizCaptureFlow.values).length >= Object.keys(plan.fields).length) {
      return postizCaptureResponse(postizCaptureFlow);
    }

    const page = activePage();
    const pageUrl = page && !page.webContents.isDestroyed() ? page.webContents.getURL() : '';
    if (!page || !postizPageOriginAllowed(pageUrl, plan)) {
      return {
        ok: true,
        status: 'open',
        openUrl: plan.openUrl,
        message: 'Open the provider console, sign in, navigate to the app credentials page, and reveal any masked secrets. Then return and use Grab values again.',
      };
    }

    await scanPostizCapturePage();
    return postizCaptureResponse(postizCaptureFlow);
  }

  async function captureWhopLicense(body) {
    const productId = String(body?.productId || '').trim().toLowerCase();
    const plan = whopLicenseCapturePlan(productId);
    if (!plan) throw statusError('Whop license capture supports only Cortex or W3I.', 400);

    const page = activePage();
    const pageUrl = page && !page.webContents.isDestroyed() ? page.webContents.getURL() : '';
    if (!page || !whopLicensePageOriginAllowed(pageUrl, plan)) {
      return { ok: true, status: 'open', openUrl: plan.openUrl, candidates: [] };
    }

    const pass = body?.pass === 'builder' || body?.pass === 'access' ? body.pass : undefined;
    const expression = whopLicenseCaptureExpression(productId, body?.rejectedCandidates, pass);
    // On whop.com's host page the license lives in Whop's own iframe; read that
    // frame (never another one) and shift its pointer target by the frame's offset.
    const mainFrame = page.webContents.mainFrame;
    let frame = mainFrame;
    let offset = { x: 0, y: 0 };
    if (plan.hostUrl && whopLicensePageOriginAllowed(pageUrl, { captureUrl: plan.hostUrl })) {
      frame = mainFrame.framesInSubtree.find((candidate) => candidate !== mainFrame
        && whopLicenseCaptureFrameAllowed(candidate.url, plan));
      if (!frame) return { ok: true, status: 'waiting-for-license', candidates: [] };
      // The app's iframe starts at whop.com's launcher (which then redirects into
      // software.apps.whop.com), so match either source and take the largest one.
      const rect = await mainFrame.executeJavaScript(`(() => {
        const sources = [${JSON.stringify(new URL(plan.captureUrl).origin)}, 'https://whop.com/core/app/launch/'];
        const boxes = Array.from(document.querySelectorAll('iframe'))
          .filter((item) => sources.some((source) => item.src.startsWith(source)))
          .map((item) => item.getBoundingClientRect())
          .filter((box) => box.width > 0 && box.height > 0)
          .sort((a, b) => (b.width * b.height) - (a.width * a.height));
        return boxes[0] ? { x: boxes[0].left, y: boxes[0].top } : null;
      })()`, true);
      if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) {
        return { ok: true, status: 'waiting-for-license', candidates: [] };
      }
      offset = { x: rect.x, y: rect.y };
    }
    const result = await frame.executeJavaScript(expression, true);
    if (!result || typeof result !== 'object') {
      return { ok: true, status: 'waiting-for-license', candidates: [] };
    }

    if (result.pointerClick && typeof result.pointerClick === 'object') {
      const x = Number(result.pointerClick.x) + offset.x;
      const y = Number(result.pointerClick.y) + offset.y;
      const viewport = currentViewport(page);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > viewport.width || y > viewport.height) {
        throw statusError('Whop license capture returned an invalid pointer target.', 502);
      }
      page.webContents.focus();
      const inputPoint = nativePagePoint(page, { x, y }, await pageVisualViewport(page));
      page.webContents.sendInputEvent({ type: 'mouseDown', ...inputPoint, button: 'left', clickCount: 1 });
      page.webContents.sendInputEvent({ type: 'mouseUp', ...inputPoint, button: 'left', clickCount: 1 });
    }

    // A pass restore found no row of its pass yet: bring more of the list into view for the next look.
    if (pass && !(Array.isArray(result.candidates) && result.candidates.length)) {
      await frame.executeJavaScript(whopLicenseRevealExpression, true).catch(() => undefined);
    }
    const candidates = normalizeWhopLicenseCandidates(result.candidates);
    if (result.copyClicked === true) {
      await delay(120);
      candidates.push(...normalizeWhopLicenseCandidates(await clipboard.readText()));
    }
    return {
      ok: true,
      status: typeof result.status === 'string' ? result.status : 'waiting-for-license',
      actionAttempted: typeof result.actionAttempted === 'string' ? result.actionAttempted : '',
      candidates: [...new Set(candidates)].slice(0, 16),
    };
  }

  // The Skool product MCP is a narrow, fixed authenticated transport rather
  // than a browser-eval capability. Paths, methods, bodies, query keys, and
  // origins are fixed here; neither the model nor the MCP child can turn it
  // into a general Skool client. This function never reads a cookie value.
  const SKOOL_REQUEST_RULES = [
    { origin: 'api', methods: new Set(['GET']), path: /^\/self$/, query: new Set() },
    { origin: 'api', methods: new Set(['GET']), path: /^\/self\/groups$/, query: new Set(['offset', 'limit', 'prefs', 'members']) },
    { origin: 'api', methods: new Set(['GET']), path: /^\/self\/notifications$/, query: new Set(['limit', 'cursor', 'group', 'type', 'category']) },
    { origin: 'api', methods: new Set(['GET']), path: /^\/self\/chat-channels$/, query: new Set(['offset', 'limit', 'last', 'unread-only']) },
    { origin: 'api', methods: new Set(['POST']), path: /^\/self\/chat-channels\/read$/, query: new Set(), body: validateSkoolReadChannelBody },
    { origin: 'api', methods: new Set(['GET']), path: /^\/self\/chat-blocked-users$/, query: new Set() },
    { origin: 'api', methods: new Set(['GET']), path: /^\/posts\/[A-Za-z0-9_-]{1,160}$/, query: new Set() },
    { origin: 'api', methods: new Set(['GET']), path: /^\/users\/[A-Za-z0-9_-]{1,160}$/, query: new Set() },
    { origin: 'api', methods: new Set(['GET']), path: /^\/posts\/[A-Za-z0-9_-]{1,160}\/upvote-users$/, query: new Set(['limit']) },
    { origin: 'api', methods: new Set(['GET']), path: /^\/posts\/[A-Za-z0-9_-]{1,160}\/vote-users$/, query: new Set(['limit', 'tab', 'cursor']) },
    { origin: 'api', methods: new Set(['GET']), path: /^\/posts\/[A-Za-z0-9_-]{1,160}\/comments$/, query: new Set(['groupID', 'postID', 'createdAfter', 'createdBefore', 'tail', 'limit', 'pinned', 'group-id', 'created-lt']) },
    { origin: 'api', methods: new Set(['GET']), path: /^\/polls\/[A-Za-z0-9_-]{1,160}\/option-users$/, query: new Set(['idx', 'offset', 'limit']) },
    { origin: 'api', methods: new Set(['POST']), path: /^\/posts$/, query: new Set(['notify', 'follow']), body: validateSkoolPostBody },
    { origin: 'api', methods: new Set(['POST']), path: /^\/users\/[A-Za-z0-9_-]{1,160}\/chat-request$/, query: new Set(['g']), body: validateEmptySkoolBody },
    { origin: 'api', methods: new Set(['GET', 'POST']), path: /^\/channels\/[A-Za-z0-9_-]{1,160}\/messages$/, query: new Set(['ct', 'before', 'after', 'msg', 'no-msg']), body: validateSkoolChannelMessageBody },
    { origin: 'api', methods: new Set(['POST']), path: /^\/groups\/[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?\/join-group$/, query: new Set(), body: validateSkoolJoinBody },
    { origin: 'www', methods: new Set(['GET']), path: /^\/[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?\/about$/, query: new Set() },
    { origin: 'www', methods: new Set(['GET']), path: /^\/_next\/data\/[A-Za-z0-9_-]{4,128}\/[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?\/-\/members\.json$/, query: new Set(['group', 'p', 't']) },
    { origin: 'www', methods: new Set(['GET']), path: /^\/_next\/data\/[A-Za-z0-9_-]{4,128}\/[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?\.json$/, query: new Set(['group', 'p', 'sort']) },
    { origin: 'www', methods: new Set(['GET']), path: /^\/_next\/data\/[A-Za-z0-9_-]{4,128}\/%40[A-Za-z0-9][A-Za-z0-9_-]{0,159}\.json$/, query: new Set() },
    { origin: 'www', methods: new Set(['GET']), path: /^\/_next\/data\/[A-Za-z0-9_-]{4,128}\/[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?\/-\/map\.json$/, query: new Set(['group']) },
    { origin: 'www', methods: new Set(['GET']), path: /^\/_next\/data\/[A-Za-z0-9_-]{4,128}\/[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?\/-\/leaderboards\.json$/, query: new Set(['group']) },
    { origin: 'www', methods: new Set(['GET']), path: /^\/_next\/data\/[A-Za-z0-9_-]{4,128}\/discovery\.json$/, query: new Set(['q', 'pr', 'srt']) },
  ];
  // Read pacing for bulk harvesting, measured against live Skool on 2026-08-22:
  // 30 unpaced requests (~3.7/s) tripped a connection-level block that took
  // ~2 minutes to clear, while 16 requests paced at 1.3s (~46/min) all
  // succeeded. Skool sits behind AWS WAF, so the trigger is rate, not volume.
  // Sustained rate sits just under the measured-safe pace; the MCP paces itself
  // as well (SKOOL_MIN_REQUEST_GAP_MS) and this bucket is the backstop for any
  // caller that does not.
  // Rate limits are per-endpoint, not global. Measured 2026-08-22: the engagement
  // endpoints block at ~3.7 req/s unpaced and sustain ~46/min, while
  // /users/{id} sustained 120/min sequentially and ~494/min at concurrency 5
  // across a 30-request sample. One shared bucket forced profile hydration down
  // to the strictest endpoint's ceiling for no reason. Profile reads are set
  // well under their observed-safe rate; the exact break point was deliberately
  // not probed, so treat these as conservative floors rather than the maximum.
  const SKOOL_BUCKETS = {
    profile: { tokens: 60, burst: 60, perMin: 240, updatedAt: Date.now() },
    default: { tokens: 12, burst: 12, perMin: 40, updatedAt: Date.now() },
  };
  const skoolBucketFor = (requestPath) => (/^\/users\/[A-Za-z0-9_-]{1,160}$/.test(requestPath)
    ? SKOOL_BUCKETS.profile
    : SKOOL_BUCKETS.default);
  const SKOOL_WRITE_LIMITS = Object.freeze({ post: 3, comment: 10, reply: 20, send: 20 });

  function consumeSkoolReadToken(requestPath = '') {
    const bucket = skoolBucketFor(requestPath);
    const now = Date.now();
    const elapsedMs = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(bucket.burst, bucket.tokens + (elapsedMs * bucket.perMin / 60_000));
    bucket.updatedAt = now;
    if (bucket.tokens < 1) {
      throw statusError('Skool Social reads are rate-limited; wait a moment and try again.', 429);
    }
    bucket.tokens -= 1;
  }

  // MCP children are short lived, so daily write totals live with the native
  // browser process. This is deliberately a second check beside the more
  // detailed per-group ledger in the MCP: restarting a conversation cannot
  // reset the account-wide cap.
  function consumeSkoolWriteCounter(method, requestPath, body) {
    if (method !== 'POST') return;
    const kind = requestPath === '/posts'
      ? body?.parent_id ? 'reply' : body?.root_id ? 'comment' : 'post'
      : /^\/users\/[A-Za-z0-9_-]{1,160}\/chat-request$/.test(requestPath) ? 'send' : null;
    if (!kind) return;
    const file = path.join(app.getPath('userData'), 'skool-social-write-caps.json');
    const today = new Date().toISOString().slice(0, 10);
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first request or recoverable stale file */ }
    const current = all[today] && typeof all[today] === 'object' ? all[today] : {};
    const used = Number(current[kind] || 0);
    if (used >= SKOOL_WRITE_LIMITS[kind]) {
      throw statusError(`Skool daily ${kind} cap is exhausted.`, 429);
    }
    current[kind] = used + 1;
    current.updatedAt = new Date().toISOString();
    all = { [today]: current };
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(all), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  }

  async function skoolRequest(payload) {
    const request = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
    const method = String(request?.method || '').toUpperCase();
    const requestPath = String(request?.path || '');
    if (method === 'OPEN_SIGN_IN') {
      if (requestPath !== '/login' || request?.query !== undefined || request?.body !== undefined) {
        throw statusError('Invalid Skool sign-in request.', 400);
      }
      await navigate('https://www.skool.com/login');
      return { status: 200, signInOpened: true, signInUrl: 'https://www.skool.com/login' };
    }
    if (!requestPath.startsWith('/') || requestPath.includes('?') || requestPath.includes('#')) {
      throw statusError('Invalid Skool request.', 400);
    }
    // The member map is a signed CloudFront file whose URL Skool mints per
    // request, so it cannot go through the path whitelist. The caller supplies
    // only a group slug and build id; this resolves the signed URL itself and
    // refuses any host but the expected asset host, so no caller can turn the
    // credentialed bridge into a general fetcher.
    if (method === 'MAP_DATA') {
      const mapSession = getBrowserSession();
      if (!mapSession?.fetch) throw statusError('Cortex browser session is unavailable.', 503);
      const skoolFetch = (target) => mapSession.fetch(target, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      const mapMatch = /^\/([a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?)\/-\/map$/.exec(requestPath);
      const buildId = String(request?.query?.buildId || '');
      if (!mapMatch || !/^[A-Za-z0-9_-]{4,128}$/.test(buildId)) {
        throw statusError('Invalid Skool map request.', 400);
      }
      const group = mapMatch[1];
      consumeSkoolReadToken(requestPath);
      const pageUrl = `https://www.skool.com/_next/data/${buildId}/${group}/-/map.json?group=${encodeURIComponent(group)}`;
      let pageResponse;
      try { pageResponse = await skoolFetch(pageUrl); } catch {
        return { status: 429, code: 'skool_rate_limited', error: 'Skool dropped the connection while reading the member map.' };
      }
      if (pageResponse.status === 401) return { status: 401, code: 'skool_signed_out', error: 'Skool is signed out in Cortex Internal Browser.' };
      if (!pageResponse.ok) return { status: pageResponse.status, code: 'skool_http_error', error: `Skool returned HTTP ${pageResponse.status} for the member map.` };
      let dataUrl = '';
      try { dataUrl = String((await pageResponse.json())?.pageProps?.dataUrl || ''); } catch { dataUrl = ''; }
      if (!dataUrl) return { status: 200, json: { supported: false, users: [], count: 0 } };
      let parsedUrl;
      try { parsedUrl = new URL(dataUrl); } catch { parsedUrl = null; }
      if (!parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'files.skool.com') {
        throw statusError('Skool member map returned an unexpected asset host.', 403);
      }
      let fileResponse;
      try { fileResponse = await skoolFetch(parsedUrl.toString()); } catch {
        return { status: 429, code: 'skool_rate_limited', error: 'Skool dropped the connection while downloading the member map.' };
      }
      if (!fileResponse.ok) return { status: fileResponse.status, code: 'skool_http_error', error: `Skool member map returned HTTP ${fileResponse.status}.` };
      const mapLength = Number(fileResponse.headers.get('content-length') || 0);
      if (Number.isFinite(mapLength) && mapLength > 64_000_000) {
        throw statusError('Skool member map exceeds the research bridge size limit.', 413);
      }
      let entries;
      try { entries = await fileResponse.json(); } catch { entries = null; }
      if (!Array.isArray(entries)) throw statusError('Skool member map returned an unexpected shape.', 502);
      // Return ids only. Coordinates are precise home-ish locations for hundreds
      // of thousands of people and nothing downstream needs them.
      const users = [];
      for (const entry of entries) {
        const id = entry && typeof entry === 'object' ? entry.u : null;
        if (typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id)) users.push(id);
      }
      return { status: 200, json: { supported: true, users, count: users.length } };
    }
    const rule = SKOOL_REQUEST_RULES.find((entry) => entry.path.test(requestPath) && entry.methods.has(method));
    if (!rule) throw statusError('Skool request path is not allowed.', 403);

    const query = request?.query && typeof request.query === 'object' && !Array.isArray(request.query)
      ? request.query
      : {};
    const url = new URL(requestPath, rule.origin === 'api' ? 'https://api2.skool.com' : 'https://www.skool.com');
    for (const [key, value] of Object.entries(query)) {
      if (!rule.query.has(key) || typeof value !== 'string' || value.length > 256) {
        throw statusError('Skool request query is not allowed.', 403);
      }
      url.searchParams.set(key, value);
    }

    const normalizedBody = method === 'GET'
      ? validateEmptySkoolBody(request?.body)
      : rule.body
        ? rule.body(request?.body)
        : validateEmptySkoolBody(request?.body);

    const browserSession = getBrowserSession();
    if (!browserSession?.fetch) throw statusError('Cortex browser session is unavailable.', 503);
    if (method === 'GET') consumeSkoolReadToken(requestPath);
    else consumeSkoolWriteCounter(method, requestPath, normalizedBody);
    let response;
    try {
      response = await browserSession.fetch(url.toString(), {
        method,
        credentials: 'include',
        headers: {
          Accept: 'application/json, text/html;q=0.9',
          ...(normalizedBody === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(normalizedBody === undefined ? {} : { body: JSON.stringify(normalizedBody) }),
      });
    } catch {
      // A dropped connection mid-harvest is the WAF block signature, not an
      // offline host. Surfacing it as retryable keeps the checkpoint usable.
      return { status: 429, code: 'skool_rate_limited', error: 'Skool dropped the connection (rate limit or bot challenge). Wait about two minutes and resume.' };
    }
    if (response.status === 401) {
      return { status: response.status, code: 'skool_signed_out', error: 'Skool is signed out in Cortex Internal Browser.' };
    }
    // A 403 is NOT a sign-out. Skool sits behind AWS WAF, and a rate-limit or
    // bot challenge answers 403 while the session stays perfectly valid —
    // reporting that as "signed out" sent users to re-login for no reason and
    // threw away a resumable harvest.
    if (response.status === 403 || response.status === 429) {
      return { status: response.status, code: 'skool_rate_limited', error: 'Skool is rate-limiting or challenging this session. Wait about two minutes and resume.' };
    }
    if (!response.ok) {
      return { status: response.status, code: 'skool_http_error', error: `Skool returned HTTP ${response.status}.` };
    }

    const contentLength = Number(response.headers.get('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > 1_500_000) {
      throw statusError('Skool response exceeds the research bridge size limit.', 413);
    }
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      return { status: response.status, json: await response.json() };
    }
    const text = await response.text();
    if (text.length > 1_500_000) throw statusError('Skool response exceeds the research bridge size limit.', 413);
    return { status: response.status, text };
  }

  function validateEmptySkoolBody(body) {
    if (body === undefined || body === null) return undefined;
    if (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0) return undefined;
    throw statusError('Skool request body is not allowed.', 403);
  }

  function validateSkoolReadChannelBody(body) {
    const value = strictSkoolObject(body, ['channelId', 'last']);
    const channelId = boundedSkoolText(value.channelId, 160, 'channelId');
    const last = boundedSkoolText(value.last, 160, 'last');
    return { channelId, last };
  }

  function validateSkoolChannelMessageBody(body) {
    const value = strictSkoolObject(body, ['content', 'attachments', 'video_ids']);
    const content = boundedSkoolText(value.content, 500, 'content');
    if (!Array.isArray(value.attachments) || value.attachments.length || !Array.isArray(value.video_ids) || value.video_ids.length) {
      throw statusError('Skool messages may not include attachments or videos.', 403);
    }
    return { content, attachments: [], video_ids: [] };
  }

  function validateSkoolPostBody(body) {
    const value = strictSkoolObject(body, ['post_type', 'group_id', 'root_id', 'parent_id', 'metadata']);
    const metadata = strictSkoolObject(value.metadata, ['title', 'content', 'attachments', 'labels', 'video_links', 'poll', 'action', 'video_ids']);
    const title = boundedOptionalSkoolText(metadata.title, 240, 'metadata.title');
    const content = boundedSkoolText(metadata.content, 12_000, 'metadata.content');
    if (!Array.isArray(metadata.attachments) || metadata.attachments.length || !Array.isArray(metadata.video_links) || metadata.video_links.length || !Array.isArray(metadata.video_ids) || metadata.video_ids.length || metadata.poll !== null || metadata.action !== null) {
      throw statusError('Skool posts may not include attachments, videos, polls, or actions.', 403);
    }
    if (!Array.isArray(metadata.labels) || metadata.labels.length > 3 || metadata.labels.some((label) => typeof label !== 'string' || !label.trim() || label.length > 80)) {
      throw statusError('Invalid Skool post labels.', 400);
    }
    return {
      post_type: boundedSkoolText(value.post_type, 64, 'post_type'),
      group_id: boundedSkoolText(value.group_id, 160, 'group_id'),
      root_id: value.root_id === null ? null : boundedOptionalSkoolText(value.root_id, 160, 'root_id'),
      parent_id: value.parent_id === null ? null : boundedOptionalSkoolText(value.parent_id, 160, 'parent_id'),
      metadata: { title, content, attachments: [], labels: metadata.labels.map((label) => label.trim()), video_links: [], poll: null, action: null, video_ids: [] },
    };
  }

  function validateSkoolJoinBody(body) {
    const value = strictSkoolObject(body, ['answers']);
    if (!Array.isArray(value.answers) || value.answers.length > 12 || value.answers.some((answer) => typeof answer !== 'string' || answer.length > 500)) {
      throw statusError('Invalid Skool join answers.', 400);
    }
    return { answers: value.answers };
  }

  function strictSkoolObject(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
      throw statusError('Invalid Skool request body.', 400);
    }
    return value;
  }

  function boundedSkoolText(value, max, name) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw statusError(`Invalid ${name}.`, 400);
    return value.trim();
  }

  function boundedOptionalSkoolText(value, max, name) {
    if (value === undefined || value === null || value === '') return null;
    return boundedSkoolText(value, max, name);
  }

  function startPostizCaptureWatcher({ provider, plan, preferredAppId, youtubeRedirectUrl, whopRedirectUrl }) {
    clearPostizCaptureWatcher();
    postizCaptureFlow = {
      provider,
      plan,
      preferredAppId: String(preferredAppId || ''),
      youtubeRedirectUrl: String(youtubeRedirectUrl || ''),
      whopRedirectUrl: String(whopRedirectUrl || ''),
      values: {},
      status: 'starting',
      message: '',
      metaShowAttempted: false,
      metaPermissionsReady: false,
      metaPermissionAttempts: [],
      xActionAttempts: [],
      linkedinActionAttempts: [],
      youtubeActionAttempts: [],
      tiktokRevealAttempts: [],
      tiktokNavigationStarted: false,
      whopActionAttempts: [],
      completionSent: false,
      expiresAt: Date.now() + 30 * 60 * 1000,
      scanning: false,
    };
    postizCaptureTimer = setInterval(() => {
      void scanPostizCapturePage();
    }, 1200);
  }

  function clearPostizCaptureWatcher() {
    if (postizCaptureTimer) clearInterval(postizCaptureTimer);
    postizCaptureTimer = null;
    postizCaptureFlow = null;
  }

  async function scanPostizCapturePage() {
    const flow = postizCaptureFlow;
    if (!flow || flow.scanning) return;
    if (Date.now() > flow.expiresAt) {
      clearPostizCaptureWatcher();
      return;
    }
    const page = activePage();
    if (!page || page.webContents.isDestroyed() || !postizPageOriginAllowed(page.webContents.getURL(), flow.plan)) return;

    flow.scanning = true;
    try {
      const metaCaptureExpression = flow.provider === 'facebook'
        ? postizFacebookCaptureExpression
        : flow.provider === 'instagram'
          ? postizInstagramCaptureExpression
          : null;
      const tiktokCaptureExpression = flow.provider === 'tiktok'
        ? postizTikTokCaptureExpression
        : null;
      const xCaptureExpression = flow.provider === 'x'
        ? postizXCaptureExpression
        : null;
      const linkedinCaptureExpression = flow.provider === 'linkedin'
        ? postizLinkedInCaptureExpression
        : null;
      const youtubeCaptureExpression = flow.provider === 'youtube'
        ? postizYouTubeCaptureExpression
        : null;
      const whopCaptureExpression = flow.provider === 'whop'
        ? postizWhopCaptureExpression
        : null;
      const expression = metaCaptureExpression
        ? metaCaptureExpression(
          flow.preferredAppId,
          flow.metaShowAttempted !== true,
          flow.metaPermissionsReady === true,
          flow.metaPermissionAttempts,
        )
        : xCaptureExpression
          ? xCaptureExpression(flow.xActionAttempts)
          : linkedinCaptureExpression
            ? linkedinCaptureExpression(flow.linkedinActionAttempts)
            : youtubeCaptureExpression
              ? youtubeCaptureExpression(flow.youtubeActionAttempts, {
                redirectUrl: flow.youtubeRedirectUrl,
                appName: 'Cortex Postiz YouTube',
              })
              : tiktokCaptureExpression
                ? tiktokCaptureExpression(
                  flow.tiktokRevealAttempts,
                  flow.tiktokNavigationStarted !== true,
                )
                : whopCaptureExpression
                  ? whopCaptureExpression(flow.whopActionAttempts, {
                    redirectUrl: flow.whopRedirectUrl,
                    appName: 'Cortex Social Scheduler',
                  })
                : postizCaptureExpression(flow.plan);
      const raw = await page.webContents.executeJavaScript(expression, true);
      const result = (metaCaptureExpression || xCaptureExpression || linkedinCaptureExpression || youtubeCaptureExpression || tiktokCaptureExpression || whopCaptureExpression) && raw && typeof raw === 'object'
        ? raw
        : { status: 'scanned', values: raw };
      if (metaCaptureExpression && result.showClicked === true) {
        // Process-owned one-shot latch. The page can rerender between our click
        // and the password field appearing; subsequent polls must remain
        // read-only so they cannot clear what the user is typing.
        flow.metaShowAttempted = true;
      }
      if (metaCaptureExpression && typeof result.permissionClicked === 'string') {
        // Like the App Secret reveal, each fixed Postiz permission gets one
        // automatic click. Meta SPA rerenders must never toggle it repeatedly.
        flow.metaPermissionAttempts = [...new Set([
          ...flow.metaPermissionAttempts,
          result.permissionClicked,
        ])];
      }
      if (metaCaptureExpression && result.permissionsReady === true) {
        flow.metaPermissionsReady = true;
      }
      if (xCaptureExpression && typeof result.actionAttempted === 'string') {
        flow.xActionAttempts = [...new Set([
          ...flow.xActionAttempts,
          result.actionAttempted,
        ])];
      }
      if (linkedinCaptureExpression && typeof result.actionAttempted === 'string') {
        flow.linkedinActionAttempts = [...new Set([
          ...flow.linkedinActionAttempts,
          result.actionAttempted,
        ])];
      }
      if (youtubeCaptureExpression && typeof result.actionAttempted === 'string') {
        flow.youtubeActionAttempts = [...new Set([
          ...flow.youtubeActionAttempts,
          result.actionAttempted,
        ])];
      }
      if (tiktokCaptureExpression && typeof result.revealClicked === 'string') {
        // TikTok's eye controls toggle the credential visibility. Never click
        // them again from the watcher after the first attempt, even if its SPA
        // rerenders while the values are being read.
        flow.tiktokRevealAttempts = [...new Set([
          ...flow.tiktokRevealAttempts,
          result.revealClicked,
        ])];
      }
      if (tiktokCaptureExpression && result.navigationStarted === true) {
        flow.tiktokNavigationStarted = true;
      }
      if (whopCaptureExpression && typeof result.actionAttempted === 'string') {
        flow.whopActionAttempts = [...new Set([
          ...flow.whopActionAttempts,
          result.actionAttempted,
        ])];
      }
      const values = sanitizePostizCapturedValues(result.values, flow.plan);
      flow.values = { ...flow.values, ...values };
      flow.status = typeof result.status === 'string' ? result.status : 'scanned';
      const expected = Object.keys(flow.plan.fields).length;
      if (Object.keys(flow.values).length >= expected) {
        flow.status = 'completed';
        if (postizCaptureTimer) clearInterval(postizCaptureTimer);
        postizCaptureTimer = null;
        if (!flow.completionSent) {
          flow.completionSent = true;
          const mainWindow = getMainWindow();
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
            mainWindow.webContents.send('internal-browser:postiz-capture-completed', {
              provider: flow.provider,
              values: { ...flow.values },
            });
          }
        }
      }
    } catch (error) {
      flow.status = 'waiting';
      flow.message = error?.message || String(error);
    } finally {
      flow.scanning = false;
    }
  }

  function postizCaptureResponse(flow) {
    const values = flow?.values || {};
    const count = Object.keys(values).length;
    const expected = Object.keys(flow?.plan?.fields || {}).length;
    return {
      ok: true,
      status: count >= expected && expected > 0 ? 'captured' : 'waiting',
      values,
      message: count > 0
        ? `Captured ${count} of ${expected} expected value${expected === 1 ? '' : 's'}. ${count < expected ? 'The browser helper is still waiting for the missing value. ' : ''}Review the values before saving.`
        : flow?.provider === 'facebook' || flow?.provider === 'instagram'
          ? 'Meta app helper is active in the browser. Choose an app, complete the permission check and App Secret prompt, then wait for Cortex to return the captured values.'
          : flow?.provider === 'x'
            ? 'X app helper is active in the browser. Choose an app if needed, then open Keys and Tokens. Cortex will capture visible OAuth 1.0 credentials without regenerating them automatically.'
          : flow?.provider === 'linkedin'
            ? 'LinkedIn app helper is active in the browser. Choose an app if needed; Cortex will open Auth and capture its Client ID and Primary Client Secret without changing the app.'
          : flow?.provider === 'youtube'
            ? 'YouTube helper is active in the Google Cloud Console. Choose a project and OAuth Web client if needed; Cortex can create the configured Web client and initial secret, then return its Client ID and Client Secret.'
          : flow?.provider === 'tiktok'
            ? 'TikTok app helper is active in the browser. Choose an app if needed; Cortex will reveal its Client Key and Client Secret once, then return the captured values.'
            : flow?.provider === 'whop'
              ? flow?.status === 'waiting-for-identity-verification'
                ? 'Whop is asking you to verify your identity. Enter the 6-digit email code; Cortex is paused and will continue automatically once that dialog closes.'
                : 'Whop helper is active in the browser. It will create or open the Cortex Social Scheduler app, configure the redirect URL and required forum/company scopes, then return its Client ID.'
            : 'No visible credential values were found. Open the app credentials page, reveal any masked secret, then try again.',
    };
  }

  // Cortex Builder's GitHub token setup. The flow itself lives in
  // github-pat-capture.js; this only supplies Electron's page, clipboard and the
  // renderer hand-off. The token goes to Builder's main window once, never to a log.
  function githubPatWatcherInstance() {
    githubPatWatcher ||= createGithubPatWatcher({
      createPage: (url) => createPage(url),
      pageById: (id) => pageByWebContentsId(Number(id)),
      closePage: (id) => closePage(id),
      writeClipboard: (text) => clipboard.writeText(text),
      onCaptured: (token) => {
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send('internal-browser:github-pat-created', { token });
        }
      },
    });
    return githubPatWatcher;
  }

  async function setupGithubPat() {
    const watcher = githubPatWatcherInstance();
    if (!watcher.running()) watcher.start();
    await watcher.scan();
    return {
      ...(await snapshot({ includeScreenshot: false })),
      githubPatSetup: watcher.response(),
    };
  }

  async function setupVoiceApiKey(body) {
    const provider = String(body?.provider || '').trim().toLowerCase();
    const plan = voiceApiKeyProviderPlan(provider);
    if (!plan) throw statusError('Voice API-key setup supports only OpenAI or ElevenLabs.', 400);

    const existingPage = voiceApiKeyFlow ? pageByWebContentsId(Number(voiceApiKeyFlow.pageId)) : null;
    if (!voiceApiKeyFlow
      || voiceApiKeyFlow.provider !== provider
      || voiceApiKeyFlow.status === 'timed-out'
      || !existingPage
      || existingPage.webContents.isDestroyed()) {
      startVoiceApiKeyWatcher(provider, plan);
    }

    await scanVoiceApiKeyPage();
    return {
      ...(await snapshot({ includeScreenshot: false })),
      voiceApiKeySetup: voiceApiKeySetupResponse(voiceApiKeyFlow),
    };
  }

  function startVoiceApiKeyWatcher(provider, plan) {
    clearVoiceApiKeyWatcher();
    const page = createPage(plan.openUrl);
    voiceApiKeyFlow = {
      provider,
      plan,
      pageId: page.id,
      attempts: [],
      status: 'waiting-for-login',
      expiresAt: Date.now() + 15 * 60 * 1000,
      scanning: false,
    };
    voiceApiKeyTimer = setInterval(() => {
      void scanVoiceApiKeyPage();
    }, 1200);
  }

  function clearVoiceApiKeyWatcher() {
    if (voiceApiKeyTimer) clearInterval(voiceApiKeyTimer);
    voiceApiKeyTimer = null;
    voiceApiKeyFlow = null;
  }

  function voiceApiKeySetupResponse(flow) {
    const label = flow?.plan?.label || 'provider';
    return {
      ok: true,
      status: flow?.status || 'idle',
      lastAction: flow?.lastAction || '',
      message: flow?.status === 'timed-out'
        ? `${label} login or key creation took too long. Start the setup again to retry.`
        : `Open ${label} in Cortex Browser and sign in. Cortex will create the Voice TTS key, capture it once, and save it locally.`,
    };
  }

  async function scanVoiceApiKeyPage() {
    const flow = voiceApiKeyFlow;
    if (!flow || flow.scanning) return;
    if (Date.now() > flow.expiresAt) {
      flow.status = 'timed-out';
      if (voiceApiKeyTimer) clearInterval(voiceApiKeyTimer);
      voiceApiKeyTimer = null;
      return;
    }

    const page = pageByWebContentsId(Number(flow.pageId));
    if (!page || page.webContents.isDestroyed()) {
      flow.status = 'waiting-for-login';
      return;
    }
    if (!voiceApiKeyPageOriginAllowed(page.webContents.getURL(), flow.plan)) {
      flow.status = 'waiting-for-login';
      return;
    }

    flow.scanning = true;
    try {
      const result = await page.webContents.executeJavaScript(
        voiceApiKeySetupExpression(flow.provider, flow.attempts),
        true,
      );
      if (!result || typeof result !== 'object') {
        flow.status = 'waiting-for-provider-page';
        return;
      }
      if (result.pointerClick && typeof result.pointerClick === 'object') {
        const x = Number(result.pointerClick.x);
        const y = Number(result.pointerClick.y);
        const viewport = currentViewport(page);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > viewport.width || y > viewport.height) {
          throw new Error('Voice API-key automation returned an invalid pointer target');
        }
        page.webContents.focus();
        const inputPoint = nativePagePoint(page, { x, y }, await pageVisualViewport(page));
        page.webContents.sendInputEvent({ type: 'mouseDown', ...inputPoint, button: 'left', clickCount: 1 });
        page.webContents.sendInputEvent({ type: 'mouseUp', ...inputPoint, button: 'left', clickCount: 1 });
        if (result.selectFirstNativeProject === true) {
          // OpenAI currently renders Project as a native select. Its options
          // are OS-rendered rather than DOM nodes, so after opening the fixed
          // control choose its first available project with normal keyboard
          // input instead of scraping an invisible options list.
          await delay(220);
          for (const event of keyEventsFor('ArrowDown')) page.webContents.sendInputEvent(event);
          for (const event of keyEventsFor('Enter')) page.webContents.sendInputEvent(event);
          await delay(180);
          const confirmPoint = await page.webContents.executeJavaScript(voiceApiKeyOpenAiConfirmExpression(), true);
          const confirmX = Number(confirmPoint?.x);
          const confirmY = Number(confirmPoint?.y);
          if (Number.isFinite(confirmX) && Number.isFinite(confirmY)
            && confirmX >= 0 && confirmY >= 0 && confirmX <= viewport.width && confirmY <= viewport.height) {
            const confirmInputPoint = nativePagePoint(page, { x: confirmX, y: confirmY }, await pageVisualViewport(page));
            page.webContents.sendInputEvent({ type: 'mouseDown', ...confirmInputPoint, button: 'left', clickCount: 1 });
            page.webContents.sendInputEvent({ type: 'mouseUp', ...confirmInputPoint, button: 'left', clickCount: 1 });
            flow.attempts = [...new Set([...flow.attempts, 'confirm-create-key'])];
            flow.lastAction = 'confirm-create-key';
            flow.status = 'creating-key';
            return;
          }
        }
      }
      if (typeof result.actionAttempted === 'string' && result.actionAttempted) {
        flow.attempts = [...new Set([...flow.attempts, result.actionAttempted])];
        flow.lastAction = result.actionAttempted;
      }
      flow.status = typeof result.status === 'string' ? result.status : 'waiting-for-provider-page';

      let key = normalizeVoiceApiKey(flow.provider, result.key);
      if (!key && result.copyClicked === true) {
        // Provider pages may expose a one-time secret only through their own
        // Copy control. Read it in Electron after that fixed action, never in
        // webpage JavaScript or via a renderer clipboard capability.
        await new Promise((resolve) => setTimeout(resolve, 120));
        key = normalizeVoiceApiKey(flow.provider, await clipboard.readText());
      }
      if (!key) return;

      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('internal-browser:voice-api-key-created', {
          provider: flow.provider,
          key,
        });
      }
      clearVoiceApiKeyWatcher();
    } catch {
      // Login redirects and provider SPA rerenders are expected while the
      // user signs in. Leave the fixed watcher running until it can continue.
      flow.status = 'waiting-for-provider-page';
    } finally {
      flow.scanning = false;
    }
  }

  function setMode(input) {
    const mode = input && typeof input === 'object' ? input : {};
    state.inspectMode = mode.mode === 'inspect';
    state.addToContext = mode.addToContext !== false;
    syncInspectMode();
  }

  function isGrokSessionCookie(cookie) {
    const name = String(cookie?.name || '');
    const domain = String(cookie?.domain || '');
    return GROK_SESSION_COOKIE_NAMES.has(name) && /(^|\.)grok\.com$/i.test(domain);
  }

  async function grokSessionPresent() {
    const ses = electronSession?.fromPartition ? electronSession.fromPartition(BROWSER_PARTITION) : null;
    if (!ses?.cookies?.get) return null;
    try {
      const cookies = await ses.cookies.get({ domain: '.grok.com' });
      return cookies.some((cookie) => GROK_SESSION_COOKIE_NAMES.has(String(cookie?.name || '')));
    } catch {
      return null;
    }
  }

  function findGrokTransportPage() {
    return state.pages.find((candidate) => {
      if (!candidate?.view || candidate.webContents.isDestroyed()) return false;
      if (candidate.background !== true || candidate.webConversationTransportSource !== 'grok-web') return false;
      try {
        return new URL(candidate.webContents.getURL()).origin === 'https://grok.com';
      } catch {
        return false;
      }
    }) || null;
  }

  async function loadGrokTransportPage(page, url = 'https://grok.com/') {
    await page.webContents.loadURL(url);
    await delay(250);
    page.grokTransportReadyAt = Date.now();
    return page;
  }

  async function ensureGrokTransportPage({ reload = false } = {}) {
    let page = findGrokTransportPage();
    if (!page) {
      page = createPage(undefined, { active: false, background: true });
      page.webConversationTransportSource = 'grok-web';
      await loadGrokTransportPage(page);
      return { page, created: true };
    }
    if (reload) await loadGrokTransportPage(page);
    return { page, created: false };
  }

  async function warmGrokTransport() {
    try {
      await ensureGrokTransportPage();
    } catch {
      // Warm-up is best effort. The next real request owns the failure surface.
    }
  }

  async function reconnectGrokTransport() {
    const page = findGrokTransportPage();
    if (page) {
      try {
        closePageObject(page);
      } catch {}
      try {
        removePage(page);
      } catch {}
    }
    await warmGrokTransport();
  }

  function grokTransportIsStale(page) {
    const lastReadyAt = Number(page?.grokTransportReadyAt || 0);
    const lastSuccessAt = Math.max(Number(page?.grokLastSuccessAt || 0), grokLastSuccessAt);
    const age = Math.max(lastReadyAt, lastSuccessAt, Number(page?.createdAt || 0));
    return age > 0 && (Date.now() - age) >= GROK_TRANSPORT_STALE_MS;
  }

  async function grokSignedOutFromResult(result) {
    if (/\/sign-in|\/login/i.test(String(result?.finalUrl || ''))) return true;
    if (/\/sign-in|\/login/i.test(String(result?.headers?.location || ''))) return true;
    return (await grokSessionPresent()) === false;
  }

  function rememberGrokTransportSuccess(page) {
    grokLastSuccessAt = Date.now();
    if (page) page.grokLastSuccessAt = grokLastSuccessAt;
  }

  function scheduleWebSessionRestored(source) {
    if (source !== 'grok-web') return;
    if (grokSessionRestoredTimer) clearTimeout(grokSessionRestoredTimer);
    grokSessionRestoredTimer = setTimeout(() => {
      grokSessionRestoredTimer = null;
      const mainWindow = getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
      mainWindow.webContents.send('internal-browser:web-session-restored', { source });
    }, GROK_SESSION_RESTORED_DEBOUNCE_MS);
  }

  async function fetchGrokConversationInBrowser(url, init = {}) {
    const target = allowedGrokConversationTarget(url, init.method);
    const targetPath = new URL(target.url).pathname;
    const isResponseSend = /\/rest\/app-chat\/conversations\/[^/]+\/responses$/.test(targetPath);
    const body = init.body == null ? '' : String(init.body);
    if (Buffer.byteLength(body, 'utf8') > MAX_WEB_HISTORY_REQUEST_BODY_BYTES) {
      throw webHistoryError(
        'Web conversation request is too large.',
        413,
        'WEB_HISTORY_RESPONSE_TOO_LARGE',
      );
    }

    let transientSendPage = null;
    try {
      let page = null;
      // Grok's write policy binds the request to the conversation page's
      // authenticated navigation context. Keep the user's current browser tab
      // untouched and use a background-only partition-sharing page for /responses.
      if (isResponseSend) {
        const conversationMatch = targetPath.match(/^\/rest\/app-chat\/conversations\/([^/]+)\/responses$/);
        if (conversationMatch) {
          page = createPage(undefined, { active: false, background: true });
          transientSendPage = page;
          transientSendPage.webConversationTransportSource = 'grok-web-send';
          await page.webContents.loadURL(`https://grok.com/c/${conversationMatch[1]}`);
          await delay(250);
        }
      } else {
        const transport = await ensureGrokTransportPage();
        page = transport.page;
      }

      const statsigId = isResponseSend
        ? await generateGrokStatsigId(page, targetPath, target.method)
        : '';
      const payload = {
        url: target.url,
        method: target.method,
        headers: {
          Accept: '*/*',
          // Keep the diagnostic marker on history reads only. Grok's write
          // endpoint applies a stricter browser-request policy and rejects
          // custom read markers on /responses even when the session is valid.
          ...(!isResponseSend ? { 'X-Cortex-History-Read': '1' } : {}),
          ...(isResponseSend ? {
            'X-Xai-Request-Id': randomUUID(),
            'X-Statsig-Id': statsigId,
          } : {}),
          ...(target.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: target.method === 'POST' ? body : undefined,
        maxResponseBytes: MAX_WEB_HISTORY_RESPONSE_BYTES,
        timeoutMs: Number.isFinite(init.timeoutMs)
          ? Math.max(1_000, Math.min(120_000, Math.round(init.timeoutMs)))
          : WEB_HISTORY_REQUEST_TIMEOUT_MS,
      };
      const code = `(async () => {
        const request = ${JSON.stringify(payload)};
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), request.timeoutMs);
        try {
          const response = await fetch(request.url, {
            method: request.method,
            headers: request.headers,
            body: request.body,
            credentials: 'include',
            redirect: 'manual',
            cache: 'no-store',
            signal: controller.signal,
          });
          const declared = Number(response.headers.get('content-length') || 0);
          if (Number.isFinite(declared) && declared > request.maxResponseBytes) {
            return { errorCode: 'WEB_HISTORY_RESPONSE_TOO_LARGE' };
          }
          const reader = response.body && response.body.getReader ? response.body.getReader() : null;
          const decoder = new TextDecoder();
          let body = '';
          let total = 0;
          if (reader) {
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              total += chunk.value.byteLength;
              if (total > request.maxResponseBytes) {
                try { await reader.cancel(); } catch {}
                return { errorCode: 'WEB_HISTORY_RESPONSE_TOO_LARGE' };
              }
              body += decoder.decode(chunk.value, { stream: true });
            }
            body += decoder.decode();
          }
          return {
            ok: response.ok,
            status: response.status,
            finalUrl: response.url || request.url,
            headers: {
              'content-type': response.headers.get('content-type') || '',
              'content-length': response.headers.get('content-length') || '',
              'retry-after': response.headers.get('retry-after') || '',
              location: response.headers.get('location') || '',
            },
            body,
          };
        } catch (error) {
          return {
            errorCode: error && error.name === 'AbortError'
              ? (request.timeoutMs > ${WEB_HISTORY_REQUEST_TIMEOUT_MS}
                ? 'WEB_CONVERSATION_SEND_TIMEOUT'
                : 'WEB_HISTORY_TIMEOUT')
              : 'WEB_HISTORY_NETWORK_ERROR',
          };
        } finally {
          clearTimeout(timer);
        }
      })()`;

      const executeRequest = async () => {
        let timeout;
        try {
          return await Promise.race([
            page.webContents.executeJavaScriptInIsolatedWorld(
              WEB_HISTORY_ISOLATED_WORLD_ID,
              [{ code }],
            ),
            new Promise((_, reject) => {
              timeout = setTimeout(() => reject(webHistoryError(
                'Web conversation request timed out.',
                504,
                'WEB_HISTORY_TIMEOUT',
              )), payload.timeoutMs + 2_000);
            }),
          ]);
        } finally {
          if (timeout) clearTimeout(timeout);
        }
      };

      let result = await executeRequest();
      // A newly loaded Grok app can finish navigation just before its session
      // context is initialized. Retry only idempotent history reads (including
      // load-responses, which is a POST-shaped read); never replay /responses.
      const retryableHistoryRead = target.method === 'GET'
        || targetPath.endsWith('/load-responses');
      let reloadedStaleTransport = false;
      if (retryableHistoryRead) {
        for (const wait of GROK_READ_BACKOFF_MS) {
          if (result?.status !== 401 && result?.status !== 403) break;
          if (await grokSignedOutFromResult(result)) break;
          if (!isResponseSend && !reloadedStaleTransport && grokTransportIsStale(page)) {
            reloadedStaleTransport = true;
            const refreshed = await ensureGrokTransportPage({ reload: true });
            page = refreshed.page;
            result = await executeRequest();
            continue;
          }
          await delay(wait);
          result = await executeRequest();
        }
      }

      if (result?.errorCode === 'WEB_HISTORY_RESPONSE_TOO_LARGE') {
        throw webHistoryError(
          'Web conversation history response is too large.',
          413,
          'WEB_HISTORY_RESPONSE_TOO_LARGE',
        );
      }
      if (result?.errorCode === 'WEB_HISTORY_TIMEOUT' || result?.errorCode === 'WEB_CONVERSATION_SEND_TIMEOUT') {
        const sendTimedOut = result.errorCode === 'WEB_CONVERSATION_SEND_TIMEOUT';
        throw webHistoryError(
          sendTimedOut
            ? 'Web conversation send timed out. Refresh before retrying; Grok may still have accepted it.'
            : 'Web conversation history request timed out.',
          504,
          result.errorCode,
        );
      }
      if (result?.errorCode || !result || typeof result.body !== 'string') {
        throw webHistoryError(
          'Could not reach the web conversation service.',
          502,
          'WEB_HISTORY_NETWORK_ERROR',
        );
      }
      if (!isResponseSend && result.ok) rememberGrokTransportSuccess(page);
      return result;
    } finally {
      if (transientSendPage) {
        try {
          closePageObject(transientSendPage);
        } catch {}
        try {
          removePage(transientSendPage);
        } catch {}
      }
    }
  }

  async function generateGrokStatsigId(page, targetPath, method) {
    const source = await loadPinnedGrokStatsigSource();
    const code = `(async () => {
      const previousTurbopack = globalThis.TURBOPACK;
      const registrations = [];
      const moduleScript = document.createElement('script');
      const nonce = document.querySelector('script[nonce]')?.nonce || '';
      if (!nonce) throw new Error('missing page nonce');
      moduleScript.nonce = nonce;
      moduleScript.textContent = ${JSON.stringify(source)};
      let exportedDefault = null;
      let result;
      try {
        globalThis.TURBOPACK = registrations;
        (document.head || document.documentElement).appendChild(moduleScript);
        const registration = registrations.find((entry) => Array.isArray(entry));
        if (!registration) throw new Error('missing registration');
        let factory = null;
        for (let index = 0; index < registration.length - 1; index += 1) {
          if (typeof registration[index] === 'number' && typeof registration[index + 1] === 'function') {
            factory = registration[index + 1];
            break;
          }
        }
        if (!factory) throw new Error('missing module factory');
        factory({
          s(spec) {
            if (!Array.isArray(spec)) return;
            for (let index = 0; index < spec.length - 2; index += 1) {
              if (spec[index] === 'default' && typeof spec[index + 2] === 'function') {
                exportedDefault = spec[index + 2];
                break;
              }
            }
          },
        });
        if (typeof exportedDefault !== 'function') throw new Error('missing default export');
        // The exported verifier closes over the dynamically injected module's
        // registration/document state. Keep both the script and TURBOPACK
        // registration alive until the returned function has generated the
        // request id; removing the script immediately after factory setup
        // makes the verifier dereference missing module state (currently
        // reported as an opaque childNodes TypeError).
        const createStatsig = exportedDefault();
        if (typeof createStatsig !== 'function') throw new Error('invalid default export');
        result = await createStatsig(${JSON.stringify(targetPath)}, ${JSON.stringify(method)});
      } finally {
        if (previousTurbopack === undefined) delete globalThis.TURBOPACK;
        else globalThis.TURBOPACK = previousTurbopack;
        moduleScript.remove();
      }
      return result;
    })()`;

    let timeout;
    let value;
    try {
      value = await Promise.race([
        page.webContents.executeJavaScript(code, true),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('statsig timeout')), 15_000);
        }),
      ]);
    } catch (error) {
      // Grok's own request wrapper keeps writes usable when this optional
      // verifier cannot inspect the current page. It sends a base64-encoded
      // `x0:<error>` marker instead of aborting the request. This is common
      // on refreshed/variant layouts where the verifier's DOM marker is not
      // present, and the server accepts the marker as a non-verifying ID.
      const message = error?.message || String(error || 'unknown error');
      console.warn('[web-conversations] Grok verifier execution failed; using fallback id:', message);
      value = Buffer.from(`x0:${message}`, 'utf8').toString('base64');
    } finally {
      if (timeout) clearTimeout(timeout);
    }
    if (
      typeof value !== 'string'
      || !value
      || value.length > 16_384
      || /[\r\n]/.test(value)
    ) {
      throw webHistoryError(
        'Grok write verification returned an invalid value.',
        502,
        'WEB_HISTORY_PROTOCOL_CHANGED',
      );
    }
    return value;
  }

  async function loadPinnedGrokStatsigSource() {
    if (!grokStatsigSourcePromise) {
      grokStatsigSourcePromise = (async () => {
        const response = await electronSession.fromPartition(BROWSER_PARTITION).fetch(
          GROK_STATSIG_MODULE_URL,
          { method: 'GET', credentials: 'omit', redirect: 'manual' },
        );
        const declared = Number(response.headers.get('content-length') || 0);
        if (
          !response.ok
          || (!!response.url && response.url !== GROK_STATSIG_MODULE_URL)
          || (Number.isFinite(declared) && declared > MAX_GROK_STATSIG_MODULE_BYTES)
          || !response.body
        ) {
          throw new Error('invalid statsig module response');
        }
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            total += chunk.value.byteLength;
            if (total > MAX_GROK_STATSIG_MODULE_BYTES) {
              await reader.cancel().catch(() => {});
              throw new Error('statsig module too large');
            }
            chunks.push(Buffer.from(chunk.value));
          }
        } finally {
          reader.releaseLock();
        }
        const bytes = Buffer.concat(chunks, total);
        const digest = createHash('sha256').update(bytes).digest('hex');
        if (digest !== GROK_STATSIG_MODULE_SHA256) {
          throw new Error('statsig module digest changed');
        }
        const source = bytes.toString('utf8');
        if (!source.includes('TURBOPACK')) throw new Error('invalid statsig module');
        return source;
      })().catch((error) => {
        grokStatsigSourcePromise = null;
        throw error;
      });
    }
    try {
      return await grokStatsigSourcePromise;
    } catch (error) {
      console.warn('[web-conversations] Grok verifier module unavailable:', error?.message || 'unknown error');
      throw webHistoryError(
        'Grok write verification is temporarily unavailable.',
        502,
        'WEB_HISTORY_PROTOCOL_CHANGED',
      );
    }
  }

  function allowedGrokConversationTarget(value, methodValue) {
    let url;
    try {
      url = new URL(String(value || ''));
    } catch {
      throw webHistoryError('Invalid Grok conversation request.', 400, 'WEB_HISTORY_INVALID_REQUEST');
    }
    const method = String(methodValue || 'GET').toUpperCase();
    const list = url.pathname === '/rest/app-chat/conversations'
      && method === 'GET'
      && [...url.searchParams.keys()].every((key) => key === 'limit');
    const nodes = /^\/rest\/app-chat\/conversations\/[^/]+\/response-node$/.test(url.pathname)
      && method === 'GET'
      && [...url.searchParams.keys()].every((key) => key === 'includeThreads');
    const responses = /^\/rest\/app-chat\/conversations\/[^/]+\/load-responses$/.test(url.pathname)
      && method === 'POST'
      && !url.search;
    const send = /^\/rest\/app-chat\/conversations\/[^/]+\/responses$/.test(url.pathname)
      && method === 'POST'
      && !url.search;
    if (url.origin !== 'https://grok.com' || url.hash || (!list && !nodes && !responses && !send)) {
      throw webHistoryError('Invalid Grok conversation request.', 400, 'WEB_HISTORY_INVALID_REQUEST');
    }
    return { url: url.toString(), method };
  }

  function webHistoryError(message, status, code, actionUrl) {
    return Object.assign(new Error(message), {
      status,
      code,
      ...(typeof actionUrl === 'string' ? { actionUrl } : {}),
    });
  }

  async function ensurePage(url) {
    let page = activePage();
    if (page && !page.webContents.isDestroyed()) return page;
    page = createPage(undefined, { workspaceOwner: currentWorkspaceOwner() });
    if (url) await page.webContents.loadURL(normalizeUrl(url));
    return page;
  }

  function browserWebPreferences(overrides = {}) {
    // Retain Electron's native identity for the partition and child windows.
    // Removing its product tokens can make Google reject the identifier step;
    // request headers drop the Electron token for other sites only.
    configureRequestHeaderCompatibility(getBrowserSession());
    configureFederatedAuthResponseCompatibility(getBrowserSession());
    const { cortexMinimalWebview, ...webPreferenceOverrides } = overrides || {};
    return {
      ...webPreferenceOverrides,
      partition: BROWSER_PARTITION,
      // Discord's login WASM/Cloudflare bootstrap is unstable in the
      // instrumented BrowserView. Provider capture itself is injected only
      // after login by the main process, so the login page does not need this
      // renderer preload.
      ...(cortexMinimalWebview === true ? { preload: undefined } : { preload: path.join(__dirname, 'browser-preload.js') }),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: webPreferenceOverrides.sandbox === true,
      javascript: true,
      webSecurity: true,
    };
  }

  function createPage(url, options = {}) {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) throw statusError('Main window is not ready', 503);

    const discordPage = /^https:\/\/discord\.com(?:\/|$)/i.test(String(url || ''));
    const view = new WebContentsView({
      webPreferences: browserWebPreferences({
        ...(options.webPreferences || {}),
        ...(discordPage ? { cortexMinimalWebview: true } : {}),
      }),
    });
    const webContents = view.webContents;
    void webContents.setVisualZoomLevelLimits(1, 3).catch(() => {});
    const pageIndex = state.pages.filter((item) => item.view && !item.popup).length;
    const shouldActivate = options.popup === true ? false : options.active !== false;
    const page = {
      id: String(webContents.id),
      view,
      webContents,
      requests: new Map(),
      elementRefs: { epoch: 1, nextIndex: 0, byRef: new Map() },
      title: '',
      url: '',
      pendingUrl: String(url || ''),
      index: pageIndex,
      active: shouldActivate,
      muted: false,
      favicon: '',
      nativeTabId: undefined,
      openerTabId: options.openerTabId || null,
      createdAt: Date.now(),
      lastActiveAt: shouldActivate ? Date.now() : undefined,
      attached: false,
      rendererGone: false,
      debuggerAttached: false,
      popup: options.popup === true,
      // Provider transport pages must never become the visible fallback tab
      // when the user has no ordinary browser page open.
      background: options.background === true,
      extensionApiNavigationAt: Number.isFinite(options.extensionApiNavigationAt) ? options.extensionApiNavigationAt : 0,
      // An extension opens its own pages outside any session request. Without the session the
      // user is looking at, the tab would exist but never show (MetaMask onboarding).
      workspaceOwner: normalizeWorkspaceOwner(options.workspaceOwner) || currentWorkspaceOwner()
        || (isExtensionProtocolUrl(url) ? normalizeWorkspaceOwner(state.uiWorkspaceOwner) : null),
    };

    state.pages.push(page);
    if (shouldActivate && !page.popup) {
      state.activePageId = page.id;
    }
    wirePage(page);
    applyActiveViewBounds();
    markChanged();

    if (url) {
      webContents.loadURL(normalizePageUrl(url)).catch((err) => {
        recordConsole(page, 'error', `Navigation failed: ${err.message || String(err)}`);
      });
    }
    return page;
  }

  function appBackgroundIdentity(body, { requireSession = true } = {}) {
    const appId = String(body?.appId || '');
    const sessionKey = String(body?.sessionKey || '');
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(appId)) throw statusError('Invalid app id', 400);
    if (requireSession && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(sessionKey)) {
      throw statusError('Invalid background browser session key', 400);
    }
    return { appId, sessionKey };
  }

  function findAppBackgroundPage(appId, sessionKey) {
    return state.pages.find((page) => (
      page?.background === true
      && page.appBackgroundOwner === appId
      && page.appBackgroundSessionKey === sessionKey
      && page.webContents
      && !page.webContents.isDestroyed()
    )) || null;
  }

  function ensureAppBackgroundPage(appId, sessionKey) {
    const existing = findAppBackgroundPage(appId, sessionKey);
    if (existing) return existing;
    const page = createPage(undefined, { active: false, background: true });
    page.appBackgroundOwner = appId;
    page.appBackgroundSessionKey = sessionKey;
    return page;
  }

  function closeAppBackgroundPage(page) {
    if (!page) return;
    detachPage(page);
    closePageObject(page);
    removePage(page);
  }

  function normalizeAppBackgroundUrl(value) {
    let url;
    try { url = new URL(String(value || '')); }
    catch { throw statusError('A valid HTTPS URL is required', 400); }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw statusError('Only credential-free HTTPS URLs are allowed', 400);
    }
    return url.toString();
  }

  async function appBackgroundDocument(page, body) {
    const maxChars = Math.max(1_000, Math.min(100_000, Math.round(Number(body?.maxChars) || 60_000)));
    const linkLimit = Math.max(0, Math.min(100, Math.round(Number(body?.linkLimit) || 100)));
    const linkHrefContains = String(body?.linkHrefContains || '').slice(0, 256);
    const data = await page.webContents.executeJavaScript(`(() => {
      const clean = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
      const text = clean(document.body?.innerText || document.documentElement?.innerText || '');
      const hrefFilter = ${JSON.stringify(linkHrefContains)};
      const links = Array.from(document.querySelectorAll('a[href]'))
        .filter((link) => !hrefFilter || link.href.includes(hrefFilter))
        .slice(0, ${linkLimit}).map((link) => ({
        href: link.href,
        text: clean(link.innerText || link.textContent || ''),
        ariaLabel: clean(link.getAttribute('aria-label') || ''),
      }));
      return {
        title: document.title || '',
        heading: clean(document.querySelector('h1')?.innerText || ''),
        text: text.slice(0, ${maxChars}),
        textTruncated: text.length > ${maxChars},
        links,
      };
    })()`, true);
    return {
      pageId: page.id,
      url: page.webContents.getURL(),
      title: page.webContents.getTitle() || page.title || '',
      ...data,
    };
  }

  async function handleAppBackgroundPage(body) {
    const operation = String(body?.operation || '');
    const { appId, sessionKey } = appBackgroundIdentity(body, { requireSession: operation !== 'release-all' });
    if (operation === 'release-all') {
      const pages = state.pages.filter((page) => page?.appBackgroundOwner === appId);
      pages.forEach(closeAppBackgroundPage);
      return { released: pages.length };
    }
    if (operation === 'release') {
      const page = findAppBackgroundPage(appId, sessionKey);
      if (page) closeAppBackgroundPage(page);
      return { released: page ? 1 : 0 };
    }
    if (operation === 'click-button') {
      const page = findAppBackgroundPage(appId, sessionKey);
      if (!page) throw statusError('The app background page is no longer available', 409);
      normalizeAppBackgroundUrl(body?.expectedUrl);
      await clickBackgroundButton(page, body);
      return appBackgroundDocument(page, body);
    }
    if (!['navigate', 'read'].includes(operation)) throw statusError('Unsupported background browser operation', 400);
    const page = ensureAppBackgroundPage(appId, sessionKey);
    if (operation === 'navigate') {
      let timeout;
      try {
        await Promise.race([
          page.webContents.loadURL(normalizeAppBackgroundUrl(body?.url)),
          new Promise((_, reject) => {
            timeout = setTimeout(() => {
              try { page.webContents.stop(); } catch {}
              reject(statusError('The background page navigation timed out', 504));
            }, 30_000);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      const finalUrl = new URL(page.webContents.getURL());
      if (finalUrl.protocol !== 'https:') {
        closeAppBackgroundPage(page);
        throw statusError('The page redirected outside HTTPS', 403);
      }
    }
    return appBackgroundDocument(page, body);
  }

  function wirePage(page) {
    const wc = page.webContents;
    const syncPostizAgentNavigationVisibility = async () => {
      if (wc.isDestroyed()) return;
      let isLocalPostiz = false;
      let expectedOrigin = '';
      try {
        const url = new URL(wc.getURL());
        const loopback = url.protocol === 'http:'
          && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
        if (loopback) {
          expectedOrigin = url.origin;
          isLocalPostiz = await wc.executeJavaScript(`Boolean(
            document.querySelector('a[href^="/agents/"]')
            && document.querySelector('a[href^="/integrations"]')
          )`, true);
        }
      } catch {}
      if (!isLocalPostiz) {
        if (page.postizAgentNavCssKey) {
          try { await wc.removeInsertedCSS(page.postizAgentNavCssKey); } catch {}
          delete page.postizAgentNavCssKey;
        }
        return;
      }
      if (page.postizAgentNavCssKey) return;
      try {
        const key = await wc.insertCSS(POSTIZ_AGENT_NAV_CSS);
        if (!wc.isDestroyed() && new URL(wc.getURL()).origin === expectedOrigin) {
          page.postizAgentNavCssKey = key;
        } else {
          await wc.removeInsertedCSS(key).catch(() => {});
        }
      } catch {}
    };
    const discordUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
    const disableDiagnosticsForDiscord = (target) => {
      let hostname = '';
      try { hostname = new URL(String(target || '')).hostname; } catch {}
      if (hostname !== 'discord.com') return;
      page.diagnosticsDisabled = true;
      // Discord's Electron-specific bundle crashes in the embedded Chromium
      // renderer during its WASM/Cloudflare bootstrap. Use the normal Chrome
      // web bundle for this provider-login surface instead.
      wc.setUserAgent(discordUserAgent);
      if (page.debuggerAttached && wc.debugger.isAttached()) {
        try { wc.debugger.detach(); } catch {}
      }
    };
    wc.setWindowOpenHandler((details) => {
      const targetUrl = String(details?.url || '').trim();
      if (shouldKeepElevenLabsLoginHandlerInTab(voiceApiKeyFlow, page, targetUrl)) {
        queueMicrotask(() => {
          if (wc.isDestroyed()) return;
          wc.loadURL(targetUrl).catch((err) => {
            recordConsole(page, 'error', `ElevenLabs login navigation failed: ${err.message || String(err)}`);
          });
        });
        return { action: 'deny' };
      }
      // ElevenLabs opens its same-origin Firebase handler before it reaches
      // Google. The fixed Voice setup retains its dedicated popup contract;
      // ordinary browser login keeps the handler in-tab above instead.
      if (shouldOpenElevenLabsVoiceKeyLoginInPopup(voiceApiKeyFlow, page, targetUrl)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: popupWindowOptions({ title: 'ElevenLabs Login', webPreferences: { cortexMinimalWebview: true } }),
        };
      }
      // Federated sign-in popups ("Continue with Google" etc.) must be real popup windows
      // with window.opener intact so they can postMessage the auth result back to the
      // opener. Allow a genuine popup for those; did-create-window registers it.
      // Keep the docked opener's sandbox state: since Electron 45 a mismatch severs
      // the opener and window.open() returns null, so Google's result never arrives.
      if (isFederatedSignInPopupUrl(targetUrl)) {
        if (DEBUG_EXTENSION) console.debug('[oauth] allowing federated sign-in popup:', redactUrl(targetUrl));
        writeClaudeLoginLog('federated_popup_allowed', {
          openerPageId: page.id,
          location: oauthLogLocation(targetUrl),
        });
        return {
          action: 'allow',
          overrideBrowserWindowOptions: popupWindowOptions({ webPreferences: { cortexMinimalWebview: true } }),
        };
      }
      const opener = page.id;
      try {
        const next = createPage(targetUrl || 'about:blank', {
          openerTabId: opener,
          active: true,
          workspaceOwner: page.workspaceOwner,
        });
        next.pendingUrl = targetUrl || '';
        markChanged();
        return { action: 'deny' };
      } catch {
        return { action: 'deny' };
      }
    });

    wc.on('did-create-window', (popupWindow, details) => {
      if (!popupWindow.getParentWindow() && isFullscreenMacWorkspace()) floatOverFullscreenWorkspace(popupWindow);
      registerPopupWindow(page, popupWindow, details);
    });
    wc.on('context-menu', (event, params) => {
      event.preventDefault();
      void showBrowserContextMenu(page, params);
    });

    wc.on('will-navigate', (event, url) => {
      disableDiagnosticsForDiscord(url);
      promoteOAuthNavigationToPopup(page, event, url);
    });
    if (/^https:\/\/discord\.com(?:\/|$)/i.test(String(page.pendingUrl || page.url || ''))) {
      disableDiagnosticsForDiscord(page.pendingUrl || page.url);
    }
    wc.on('will-redirect', (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame !== false) disableDiagnosticsForDiscord(url);
      if (isMainFrame !== false) promoteOAuthNavigationToPopup(page, event, url);
    });

    wc.on('page-title-updated', (_event, title) => {
      page.title = title || '';
      // A page opened in its own window carries its title in the title bar,
      // where the dock's tab strip would otherwise have shown it.
      if (page.detachedWindow && page.window && !page.window.isDestroyed()) {
        page.window.setTitle(page.title || 'Cortex Browser');
      }
      markChanged();
    });
    wc.on('did-start-loading', markChanged);
    wc.on('did-start-loading', () => {
      page.loading = true;
      page.rendererGone = false;
    });
    wc.on('did-stop-loading', () => {
      page.loading = false;
    });
    wc.on('did-finish-load', () => {
      page.title = wc.getTitle() || page.title;
      syncInspectMode(page);
      syncRecordingMode(page);
      page.url = wc.getURL();
      page.loading = false;
      page.lastActiveAt = Date.now();
      dispatchNavigationToExtensions(page, page.url, 'completed');
      const failedLoad = Boolean(page.failedLoadUrl) && page.failedLoadUrl === page.url;
      page.failedLoadUrl = null;
      if (!failedLoad) recordHistoryVisit(page);
      void syncPostizAgentNavigationVisibility();
      if (page.federatedSignIn) {
        writeClaudeLoginLog('federated_popup_load_finished', {
          popupPageId: page.id,
          location: oauthLogLocation(page.url),
        });
      }
      markChanged();
    });
    wc.on('page-favicon-updated', (_event, favicons) => {
      const candidate = Array.isArray(favicons) && favicons.length ? favicons[0] : '';
      page.favicon = typeof candidate === 'string' ? candidate : '';
    });
    wc.on('dom-ready', () => {
      syncInspectMode(page);
      syncRecordingMode(page);
      markChanged();
    });
    wc.on('did-navigate', (_event, url) => {
      page.url = url;
      bumpElementReferenceEpoch(page);
      handleOAuthPopupNavigation(page, url);
      dispatchNavigationToExtensions(page, url, 'committed');
      recordNavigationAction(page, url, 'navigation');
      markChanged();
    });
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      page.url = url;
      if (isMainFrame !== false) bumpElementReferenceEpoch(page);
      handleOAuthPopupNavigation(page, url);
      if (isMainFrame !== false) dispatchNavigationToExtensions(page, url, 'history');
      recordNavigationAction(page, url, 'in-page-navigation');
      markChanged();
    });
    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (errorCode === -3) return;
      // Chromium still fires did-finish-load for the error page it shows next;
      // remember the failed URL so that load is not recorded as a visit.
      if (isMainFrame !== false) page.failedLoadUrl = validatedURL || wc.getURL();
      recordConsole(page, 'error', `Load failed ${errorCode}: ${errorDescription} (${validatedURL || wc.getURL()})`);
      if (page.federatedSignIn) {
        writeClaudeLoginLog('federated_popup_load_failed', {
          popupPageId: page.id,
          errorCode,
          errorDescription: sanitizeDiagnosticText(errorDescription, 240),
          location: oauthLogLocation(validatedURL || wc.getURL()),
        });
      }
      markChanged();
    });
    wc.on('console-message', (details) => {
      recordConsole(page, consoleLevel(details?.level), details?.message || '', {
        url: details?.sourceId,
        lineNumber: numberOrUndefined(details?.lineNumber),
      });
    });
    wc.on('render-process-gone', (_event, details) => {
      // Electron retains this WebContents object after a renderer crash. Mark
      // it unusable so layout/inspect polling does not keep sending IPC to its
      // disposed main frame.
      page.rendererGone = true;
      recordConsole(page, 'error', `Renderer process gone: ${details?.reason || 'unknown'}`);
      if (page.federatedSignIn) {
        state.federatedPopupLifecycle.lastFailureAt = Date.now();
        state.federatedPopupLifecycle.lastFailureReason = 'renderer_gone';
        writeClaudeLoginLog('federated_popup_renderer_gone', {
          popupPageId: page.id,
          reason: details?.reason || 'unknown',
          exitCode: details?.exitCode,
          location: oauthLogLocation(page.webContents.getURL() || page.pendingUrl),
        });
        page.allowClose = true;
        setTimeout(() => {
          closePageObject(page);
          removePage(page);
          markChanged();
        }, 100);
      }
      markChanged();
    });
    wc.on('destroyed', () => {
      removePage(page);
    });
    // Account providers own the authentication UI. Routine page scripts and
    // diagnostic CDP sessions must not be injected into federated login windows.
    if (!page.federatedSignIn) browserInjection.wirePage(page);

    if (!/^https:\/\/discord\.com(?:\/|$)/i.test(String(page.pendingUrl || page.url || ''))) attachDebugger(page);
  }

  function registerPopupWindow(openerPage, popupWindow, details) {
    if (!popupWindow || popupWindow.isDestroyed()) return null;
    const webContents = popupWindow.webContents;
    const existing = pageByWebContentsId(webContents.id);
    if (existing) return existing;

    const page = {
      id: String(webContents.id),
      window: popupWindow,
      view: null,
      webContents,
      requests: new Map(),
      elementRefs: { epoch: 1, nextIndex: 0, byRef: new Map() },
      title: '',
      attached: false,
      debuggerAttached: false,
      popup: true,
      createdAt: Date.now(),
      extensionWindow: details?.extensionWindow === true,
      extensionId: typeof details?.extensionId === 'string' ? details.extensionId : '',
      windowType: typeof details?.windowType === 'string' ? details.windowType : undefined,
      openedByPageId: openerPage?.id || null,
      pendingUrl: details?.url || '',
      federatedSignIn: isFederatedSignInPopupUrl(details?.url || ''),
      oauthPopup: details?.oauthPopup === true,
      oauthReturnOrigin: oauthReturnOriginFor(openerPage, details),
      oauthComplete: false,
      allowClose: false,
      protectCloseUntil: details?.oauthPopup === true ? Date.now() + OAUTH_POPUP_CLOSE_GUARD_MS : 0,
      workspaceOwner: openerPage?.workspaceOwner || currentWorkspaceOwner(),
    };

    state.pages.push(page);
    if (page.federatedSignIn) {
      state.federatedPopupLifecycle.lastCreatedAt = Date.now();
      writeClaudeLoginLog('federated_popup_created', {
        popupPageId: page.id,
        openerPageId: page.openedByPageId,
        location: oauthLogLocation(page.pendingUrl),
      });
    }
    wirePage(page);
    installPopupCloseGuard(page);
    popupWindow.on('focus', markChanged);
    popupWindow.on('closed', () => {
      if (page.federatedSignIn) {
        state.federatedPopupLifecycle.lastClosedAt = Date.now();
        writeClaudeLoginLog('federated_popup_closed', {
          popupPageId: page.id,
          rendererGone: page.rendererGone === true,
          location: oauthLogLocation(page.webContents.isDestroyed() ? page.pendingUrl : page.webContents.getURL()),
        });
      }
      if (page.extensionWindow && page.extensionId && Number.isFinite(Number(popupWindow.id))) {
        dispatchExtensionWindowRemoved(page.extensionId, Number(popupWindow.id));
      }
      removePage(page);
    });
    markChanged();
    return page;
  }

  // The site that started a sign-in popup. When the popup lands back on this
  // origin, the provider round-trip is over and the docked tab should take over.
  function oauthReturnOriginFor(openerPage, details) {
    if (details?.oauthPopup !== true && !isFederatedSignInPopupUrl(details?.url || '')) return '';
    const raw = details?.returnUrl
      || (openerPage?.webContents && !openerPage.webContents.isDestroyed() ? openerPage.webContents.getURL() : '');
    const url = safeUrl(raw);
    if (!url || !/^https?:$/.test(url.protocol) || isProtectedOAuthPopupUrl(url.href)) return '';
    return url.origin;
  }

  // Electron can leave a macOS fullscreen parent's Space black after a child
  // popup closes. While the workspace is full screen, popups float over its
  // Space as independent windows instead of becoming its children.
  function isFullscreenMacWorkspace(mainWindow = getMainWindow()) {
    return process.platform === 'darwin' && !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen();
  }

  function floatOverFullscreenWorkspace(win) {
    if (!win || win.isDestroyed()) return;
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }

  function popupWindowOptions(overrides = {}) {
    const mainWindow = getMainWindow();
    const floatOverFullscreen = isFullscreenMacWorkspace(mainWindow);
    return {
      width: 560,
      height: 720,
      minWidth: 420,
      minHeight: 520,
      title: 'Cortex Login',
      parent: floatOverFullscreen ? undefined : mainWindow || undefined,
      // A fullscreenable popup opened from a full-screen workspace gets its own
      // Space; closing it returns to the workspace's Space black.
      fullscreenable: !floatOverFullscreen,
      modal: false,
      show: true,
      backgroundColor: '#111111',
      ...overrides,
      webPreferences: browserWebPreferences(overrides.webPreferences),
    };
  }

  async function showBrowserContextMenu(page, params) {
    if (DEBUG_EXTENSION) {
      const hasExtensionPayload = !!(params && typeof params === 'object');
      console.debug('[internal-browser] context-menu event', {
        x: hasExtensionPayload ? params.x : undefined,
        y: hasExtensionPayload ? params.y : undefined,
        linkURL: hasExtensionPayload ? params.linkURL : undefined,
        selectionText: hasExtensionPayload ? !!params.selectionText : false,
      });
    }
    const template = [];

    if (params?.linkURL) {
      template.push({
        label: appLocale.t('ctxOpenLinkNewTab'),
        click: () => {
          openUrlInNewPage(params.linkURL);
        },
      });
      template.push({
        label: appLocale.t('ctxCopyLink'),
        click: () => {
          try {
            clipboard.writeText(params.linkURL || '');
          } catch {}
        },
      });
      template.push({ type: 'separator' });
    }
    if (params?.selectionText) {
      template.push({ label: appLocale.t('ctxCopy'), role: 'copy' });
      template.push({ type: 'separator' });
    }

    template.push({
      label: appLocale.t('ctxReload'),
      click: () => {
        if (!page.webContents.isDestroyed()) page.webContents.reload();
      },
    });
    template.push({
      label: appLocale.t('ctxInspect'),
      click: () => {
        if (!page.webContents.isDestroyed()) {
          page.webContents.inspectElement(Math.round(params?.x || 0), Math.round(params?.y || 0));
        }
      },
    });

    const browserSession = getBrowserSession();
    if (browserSession?.getExtensionContextMenuItems && params) {
      try {
        const extensionItems = browserSession.getExtensionContextMenuItems(page.webContents, params);
        if (Array.isArray(extensionItems) && extensionItems.length > 0) {
          if (DEBUG_EXTENSION) {
            console.debug('[internal-browser] extension context-menu items', extensionItems.length);
          }
          template.push({ type: 'separator' });
          for (const item of extensionItems) {
            if (item && typeof item === 'object') template.push(item);
          }
        }
      } catch (err) {
        if (DEBUG_EXTENSION) {
          console.warn(`[internal-browser] Failed to read extension context menu items: ${err.message || String(err)}`);
        }
      }
    } else if (DEBUG_EXTENSION) {
      console.warn('[internal-browser] getExtensionContextMenuItems unavailable in this Electron version');
    }

    const menu = Menu.buildFromTemplate(template);
    const mainWindow = getMainWindow();
    const menuX = Number.isFinite(params?.x) ? params.x : 0;
    const menuY = Number.isFinite(params?.y) ? params.y : 0;
    if (mainWindow) {
      menu.popup({ window: mainWindow, x: Math.round(menuX), y: Math.round(menuY) });
      return;
    }
    menu.popup();
  }

  function openUrlInNewPage(rawUrl) {
    const url = String(rawUrl || '').trim();
    try {
      const page = createPage(url, { workspaceOwner: currentWorkspaceOwner() });
      page.url = url;
      page.active = true;
      page.lastActiveAt = Date.now();
      state.activePageId = page.id;
    } catch {}
  }

  // NOTE: The extension action popup is a separate frameless BrowserWindow. Rendering it
  // as a child WebContentsView of the main window was tried (to fix the gaps below) and
  // made no difference, so the simpler BrowserWindow is kept. Two behaviours are Electron
  // platform limitations for chrome-extension:// popup pages, independent of how the popup
  // is hosted (see plans/extension-v2/KNOWN-LIMITATIONS.md):
  //   1. chrome.action.setBadgeText cannot be observed — preloads never initialise on
  //      chrome-extension:// pages ("preloadScripts of binding.startupData is null") and
  //      webContents.executeJavaScript hangs on them, so the toolbar badge is not updated.
  //   2. chrome.tabs.query({ currentWindow: true }) (run from the extension service worker)
  //      returns the popup's own tab, because the popup's webContents is the current
  //      window's active tab. parent: mainWindow does not change this.
  function attachPopupBadgeBridge(wc) {
    if (!wc) return;
    let bindingsReady = false;
    let dbg = null;
    const ensureDebugger = () => {
      if (dbg) return dbg;
      try {
        dbg = wc.debugger;
        if (!dbg.isAttached()) dbg.attach('1.3');
      } catch (err) {
        if (DEBUG_EXTENSION) console.debug('[popup-bridge] attach failed:', err?.message || String(err));
        dbg = null;
      }
      return dbg;
    };
    const handleMessage = (_e, method, params) => {
      if (method !== 'Runtime.bindingCalled') return;
      if (params?.name === 'cortexBadge') {
        try { handleBadgeUpdate(JSON.parse(params.payload)); } catch { /* ignore */ }
      } else if (params?.name === 'cortexOpenTab') {
        // The popup asked to open a tab (e.g. MetaMask onboarding). Open it as a real
        // Cortex browser tab and dismiss the popup.
        const url = String(params?.payload || '').trim();
        if (url) {
          try { openUrlInNewPage(url); } catch { /* ignore */ }
          try {
            const win = BrowserWindow.fromWebContents(wc);
            if (win && !win.isDestroyed()) {
              win.__cortexOpenedTab = true; // suppress the home.html self-close fallback
              win.close();
            }
          } catch { /* ignore */ }
        }
      }
    };
    const evaluatePatches = (d) => Promise.resolve()
      .then(() => d.sendCommand('Runtime.evaluate', { expression: POPUP_BADGE_PATCH }))
      .then(() => d.sendCommand('Runtime.evaluate', { expression: POPUP_OPEN_TAB_PATCH }))
      .catch(() => {});
    // Re-run on every navigation: MetaMask's default_popup (popup-init.html) redirects to
    // popup.html, and the tabs.create call that opens onboarding happens in popup.html.
    const setup = () => {
      if (wc.isDestroyed()) return;
      const d = ensureDebugger();
      if (!d) return;
      if (!bindingsReady) {
        bindingsReady = true;
        d.on('message', handleMessage);
        Promise.resolve()
          .then(() => d.sendCommand('Runtime.enable'))
          .then(() => d.sendCommand('Runtime.addBinding', { name: 'cortexBadge' }))
          .then(() => d.sendCommand('Runtime.addBinding', { name: 'cortexOpenTab' }))
          .then(() => evaluatePatches(d))
          .catch((err) => {
            if (DEBUG_EXTENSION) console.debug('[popup-bridge] setup failed:', err?.message || String(err));
          });
      } else {
        evaluatePatches(d);
      }
    };
    wc.on('did-finish-load', setup);
    wc.on('destroyed', () => {
      try { if (wc.debugger?.isAttached()) wc.debugger.detach(); } catch { /* ignore */ }
    });
  }

  function browserWindowIdForTabs() {
    const mainWindow = getMainWindow();
    return mainWindow && !mainWindow.isDestroyed() && Number.isFinite(mainWindow.id)
      ? mainWindow.id
      : 0;
  }

  function isExtensionProtocolUrl(rawUrl) {
    return String(rawUrl || '').startsWith('chrome-extension://');
  }

  function browserTabs({ extensionId = '' } = {}) {
    const ownExtensionPrefix = extensionId ? `chrome-extension://${extensionId}/` : '';
    return state.pages
      .filter((page) => page?.view && !page.popup && !page.webContents.isDestroyed())
      .filter((page) => !page.background)
      .filter((page) => {
        const url = page.webContents.getURL();
        if (!isExtensionProtocolUrl(url)) return true;
        return !!ownExtensionPrefix && url.startsWith(ownExtensionPrefix);
      });
  }

  function getActiveBrowserTab() {
    const tab = activePage();
    return tab && tab.view && !tab.popup ? tab : null;
  }

  function browserTabById(tabId, extensionId = '') {
    const targetId = String(Number(tabId));
    if (targetId === 'NaN' || !targetId) return null;
    return browserTabs({ extensionId }).find((tab) => tab.id === targetId || String(tab.nativeTabId || '') === targetId) || null;
  }

  function tabIdToChromeId(tab) {
    const candidate = Number.isFinite(Number(tab?.nativeTabId)) ? Number(tab.nativeTabId) : Number(tab?.id);
    return Number.isFinite(candidate) ? candidate : 0;
  }

  function canAccessHostPermissions(hostPermissions, rawUrl) {
    const url = safeUrl(rawUrl);
    if (!url) return false;
    const candidates = Array.isArray(hostPermissions) ? hostPermissions : [];
    return candidates.some((pattern) => {
      if (!pattern) return false;
      const normalized = String(pattern);
      if (normalized === '<all_urls>' || normalized === '*') return true;
      if (normalized === 'http://*/*' && url.protocol === 'http:') return true;
      if (normalized === 'https://*/*' && url.protocol === 'https:') return true;
      if (normalized === '*://*/*') return /^https?:$/.test(url.protocol);
      try {
        const escaped = normalized
          .replace(/[$^.+?()|[\]{}\\]/g, '\\$&')
          .replace(/\*/g, '.*');
        return new RegExp(`^${escaped}$`).test(url.toString());
      } catch {
        return normalized.includes(url.hostname) || normalized.includes(url.host);
      }
    });
  }

  function canReadSensitiveTabFields(extensionId, tab = null) {
    const extension = getLoadedExtensionById(extensionId);
    if (!extension) return false;
    const permissions = Array.isArray(extension?.manifest?.permissions) ? extension.manifest.permissions : [];
    const hostPermissions = Array.isArray(extension?.manifest?.host_permissions) ? extension?.manifest?.host_permissions : [];
    const tabUrl = String(tab?.webContents?.getURL ? tab.webContents.getURL() : '');
    if (permissions.includes('tabs')) return true;
    if (permissions.includes('activeTab')) return !!tab?.active;
    return canAccessHostPermissions(hostPermissions, tabUrl || '');
  }

  function toChromeTab(tab, extensionId) {
    const url = tab?.webContents?.getURL ? tab.webContents.getURL() : '';
    const title = tab?.webContents?.getTitle ? tab.webContents.getTitle() : '';
    const readable = canReadSensitiveTabFields(extensionId, tab);
    return {
      id: tabIdToChromeId(tab),
      index: Number.isFinite(Number(tab?.index)) ? Number(tab.index) : 0,
      windowId: browserWindowIdForTabs(),
      highlighted: !!tab?.active,
      active: !!tab?.active,
      pinned: !!tab?.pinned,
      selected: !!tab?.active,
      url: readable ? url : undefined,
      pendingUrl: readable ? tab?.pendingUrl : undefined,
      title: readable ? (title || tab?.title || '') : undefined,
      favIconUrl: readable ? (tab?.favicon || undefined) : undefined,
      status: tab?.loading ? 'loading' : 'complete',
      mutedInfo: { muted: !!tab?.muted },
    };
  }

  function focusBrowserTab(tab) {
    if (!tab || !tab.view || tab.popup) return null;
    state.activePageId = tab.id;
    tab.active = true;
    tab.lastActiveAt = Date.now();
    for (const item of browserTabs()) {
      if (item.id === tab.id) {
        item.active = true;
      } else {
        item.active = false;
      }
    }
    applyActiveViewBounds();
    focusPage(tab);
    markChanged();
    return tab;
  }

  function updateBrowserTab(tab, updates = {}) {
    if (!tab || !tab.view || tab.popup) throw statusError('Tab not found', 404);
    if (typeof updates.url === 'string') {
      const normalized = normalizeExtensionRequestedUrl(tab.extensionId || '', updates.url);
      tab.pendingUrl = normalized;
      tab.webContents.loadURL(normalizePageUrl(normalized)).catch((err) => {
        recordConsole(tab, 'error', `Navigation failed: ${err.message || String(err)}`);
      });
    }
    if (typeof updates.active === 'boolean') {
      tab.active = updates.active;
      if (updates.active) {
        focusBrowserTab(tab);
      }
    }
    if (typeof updates.muted === 'boolean') {
      try {
        tab.webContents.setAudioMuted(updates.muted);
      } catch {
        // ignore: setAudioMuted unavailable for some Chromium versions
      }
      tab.muted = updates.muted;
    }
    tab.lastActiveAt = Date.now();
    markChanged();
    return tab;
  }

  function normalizeExtensionRequestedUrl(extensionId, rawUrl) {
    const value = String(rawUrl || '').trim();
    if (!value) return 'about:blank';
    if (value.startsWith('//')) return `https:${value}`;
    if (/^https?:\/\//i.test(value) || value === 'about:blank') return value;
    if (value.startsWith(`chrome-extension://${extensionId}/`) || value.startsWith(`chrome-extension://${extensionId}`)) {
      return value;
    }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(value) && extensionId) {
      try {
        return new URL(value, `chrome-extension://${extensionId}/`).toString();
      } catch {
        return `chrome-extension://${extensionId}/${value.replace(/^\/+/, '')}`;
      }
    }
    return normalizeUrl(value);
  }

  function matchTextPattern(rawValue, pattern) {
    const value = String(rawValue || '');
    const matcher = String(pattern || '').trim();
    if (!matcher) return true;
    if (value === matcher) return true;
    if (matcher.includes('*')) {
      const regex = new RegExp(`^${matcher.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\*/g, '.*')}$`);
      return regex.test(value);
    }
    return value.toLowerCase().includes(matcher.toLowerCase());
  }

  function matchUrlPattern(rawUrl, pattern) {
    const value = String(rawUrl || '');
    const matcher = typeof pattern === 'string' ? pattern.trim() : '';
    if (!matcher) return true;
    if (matcher.includes('*')) {
      const safe = matcher.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\*/g, '.*');
      return new RegExp(`^${safe}$`).test(value);
    }
    return value === matcher;
  }

  function extensionBridgePrefs() {
    return {
      partition: BROWSER_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      javascript: true,
      webSecurity: true,
    };
  }

  function ensureExtensionBridgeHost() {
    if (state.extensionBridgeHost && !state.extensionBridgeHost.webContents.isDestroyed()) {
      if (!state.extensionBridgeHost.debuggerAttached) {
        return attachExtensionBridgeDebugger(state.extensionBridgeHost.webContents)
          .then(() => state.extensionBridgeHost);
      }
      return Promise.resolve(state.extensionBridgeHost);
    }

    const view = new WebContentsView({
      webPreferences: extensionBridgePrefs(),
    });
    const host = {
      view,
      webContents: view.webContents,
      debuggerAttached: false,
      autoAttachEnabled: false,
    };
    state.extensionBridgeHost = host;
    state.extensionBridgeTargetBySession = new Map();
    state.extensionWorkerByExtension = new Map();
    state.extensionWorkerByTarget = new Map();
    state.extensionWorkerAttachRequests = new Map();
    state.extensionWorkerEvaluations = new Map();
    host.webContents.loadURL('about:blank').catch(() => {});
    return attachExtensionBridgeDebugger(host.webContents).then(() => host);
  }

  function attachExtensionBridgeDebugger(wc) {
    if (!wc || wc.isDestroyed()) return;
    const dbg = wc.debugger;
    if (!dbg) return;
    if (!dbg.isAttached()) {
      try {
        dbg.attach('1.3');
      } catch (err) {
        if (DEBUG_EXTENSION) console.debug('[extension-bridge] debugger attach failed:', err?.message || String(err));
        return;
      }
      if (state.extensionBridgeHost?.webContents === wc) {
        state.extensionBridgeHost.debuggerAttached = true;
      }
    }

    if (!state.extensionBridgeMessageHandlersAttached) {
      dbg.on('message', handleExtensionBridgeDebuggerMessage);
      state.extensionBridgeMessageHandlersAttached = true;
    }

    return Promise.resolve()
      .then(() => dbg.sendCommand('Runtime.enable'))
      .then(() => dbg.sendCommand('Log.enable').catch(() => {}))
      .then(() => dbg.sendCommand('ServiceWorker.enable').catch(() => {}))
      .then(() => dbg.sendCommand('Runtime.addBinding', { name: 'cortexBadge' }))
      .then(() => dbg.sendCommand('Runtime.addBinding', { name: EXTENSION_BRIDGE_BINDING }))
      .then(async () => {
        try {
          await dbg.sendCommand('Target.setAutoAttach', {
            autoAttach: true,
            flatten: true,
            waitForDebuggerOnStart: true,
          });
          if (state.extensionBridgeHost?.webContents === wc) state.extensionBridgeHost.autoAttachEnabled = true;
        } catch {
          if (state.extensionBridgeHost?.webContents === wc) state.extensionBridgeHost.autoAttachEnabled = false;
          await dbg.sendCommand('Target.setDiscoverTargets', { discover: true });
        }
      })
      .then(() => dbg.sendCommand('Target.setDiscoverTargets', { discover: true }))
      .then(() => dbg.sendCommand('Target.getTargets'))
      .then((targetsResult) => {
        const targetInfos = Array.isArray(targetsResult?.targetInfos) ? targetsResult.targetInfos : [];
        targetInfos
          .filter((targetInfo) => targetInfo?.type === 'service_worker')
          .forEach((targetInfo) => {
            const extensionId = extensionIdFromServiceWorkerUrl(targetInfo.url);
            if (extensionId) updateExtensionWorkerStatus(extensionId, { status: 'discovered', source: targetInfo.url });
            // When auto-attach is available, Target.attachedToTarget is the only owner of
            // the child session. Manual attach is reserved for the discovery-only fallback.
            if (!state.extensionBridgeHost?.autoAttachEnabled) void registerExtensionServiceWorker(targetInfo);
          });
      })
      .then(() => {
        if (DEBUG_EXTENSION) console.debug('[extension-bridge] host ready');
      })
      .catch((err) => {
        if (DEBUG_EXTENSION) console.debug('[extension-bridge] host setup failed:', err?.message || String(err));
      });
  }

  function extensionIdFromServiceWorkerUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return '';
    const match = targetUrl.match(/^chrome-extension:\/\/([^/]+)\//);
    return match?.[1] || '';
  }

  function extensionIdFromServiceWorkerDetails(details) {
    if (!details || typeof details !== 'object') return '';
    const candidates = [
      details.url,
      details.scriptURL,
      details.sourceURL,
      details.sourceId,
      details.scope,
      details.scopeURL,
      details.registration?.scopeURL,
      details.version?.scriptURL,
      details.version?.scopeURL,
    ];
    for (const value of candidates) {
      const extensionId = extensionIdFromServiceWorkerUrl(String(value || ''));
      if (extensionId) return extensionId;
    }
    return '';
  }

  function recordWorkerConsoleFromCdp(extensionId, params) {
    const args = Array.isArray(params?.args) ? params.args : [];
    const text = args.map(cdpRemoteObjectText).filter(Boolean).join(' ') || String(params?.type || 'console');
    const location = cdpStackLocation(params?.stackTrace);
    recordExtensionLog(extensionId, consoleLevel(params?.type), text, {
      ...location,
      timestamp: cdpTimestamp(params?.timestamp),
      event: 'runtime-console',
    });
  }

  function recordWorkerExceptionFromCdp(extensionId, params) {
    const details = params?.exceptionDetails || {};
    const location = cdpStackLocation(details.stackTrace);
    recordExtensionLog(extensionId, 'error', details.exception?.description || details.text || 'Service worker exception', {
      source: details.url || location.source,
      lineNumber: numberOrUndefined(details.lineNumber) ?? location.lineNumber,
      columnNumber: numberOrUndefined(details.columnNumber) ?? location.columnNumber,
      timestamp: cdpTimestamp(params?.timestamp),
      event: 'runtime-exception',
    });
  }

  function recordWorkerLogEntryFromCdp(extensionId, params) {
    const entry = params?.entry || {};
    recordExtensionLog(extensionId, consoleLevel(entry.level || 'log'), entry.text || '', {
      source: entry.url,
      lineNumber: entry.lineNumber,
      timestamp: cdpTimestamp(entry.timestamp),
      event: 'log-entry',
    });
  }

  function recordServiceWorkerErrorFromCdp(params) {
    const extensionId = extensionIdFromServiceWorkerDetails(params);
    if (!extensionId) return;
    const message = params?.errorMessage || params?.message || 'Service worker error';
    updateExtensionWorkerStatus(extensionId, { status: 'error', lastError: message, versionId: params?.versionId });
    recordExtensionLog(extensionId, 'error', message, {
      source: params?.sourceURL || params?.scriptURL,
      lineNumber: params?.lineNumber,
      columnNumber: params?.columnNumber,
      event: 'service-worker-error',
    });
  }

  function updateServiceWorkerVersionsFromCdp(params) {
    const versions = Array.isArray(params?.versions) ? params.versions : [];
    for (const version of versions) {
      const extensionId = extensionIdFromServiceWorkerDetails({ version, scriptURL: version?.scriptURL, scopeURL: version?.scopeURL });
      if (!extensionId) continue;
      updateExtensionWorkerStatus(extensionId, {
        runningStatus: version?.runningStatus,
        status: version?.status,
        versionId: version?.versionId,
        source: version?.scriptURL || version?.scopeURL,
      });
      if (/redundant|stopped|stop/i.test(String(version?.status || '')) && version?.scriptLastModified) {
        recordExtensionLog(extensionId, 'warning', `Service worker status: ${version.status}`, {
          source: version.scriptURL || version.scopeURL,
          event: 'service-worker-status',
        });
      }
    }
  }

  function cdpRemoteObjectText(value) {
    if (!value || typeof value !== 'object') return '';
    if (value.value !== undefined) {
      if (typeof value.value === 'string') return value.value;
      try { return JSON.stringify(value.value); } catch { return String(value.value); }
    }
    if (value.unserializableValue !== undefined) return String(value.unserializableValue);
    if (typeof value.description === 'string') return value.description;
    const preview = value.preview;
    if (preview && Array.isArray(preview.properties)) {
      const properties = preview.properties.slice(0, 8).map((item) => `${item.name}: ${item.value || item.type || ''}`);
      return `${preview.description || preview.type || 'Object'} { ${properties.join(', ')} }`;
    }
    return String(value.type || '');
  }

  function cdpStackLocation(stackTrace) {
    const frame = Array.isArray(stackTrace?.callFrames) ? stackTrace.callFrames[0] : null;
    return {
      source: frame?.url,
      lineNumber: numberOrUndefined(frame?.lineNumber) === undefined ? undefined : Number(frame.lineNumber) + 1,
      columnNumber: numberOrUndefined(frame?.columnNumber) === undefined ? undefined : Number(frame.columnNumber) + 1,
    };
  }

  function cdpTimestamp(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return undefined;
    return new Date(number < 10_000_000_000 ? number * 1000 : number).toISOString();
  }

  function handleExtensionBridgeDebuggerMessage(_event, method, params, sessionId) {
    if (method === 'Runtime.bindingCalled' && params?.name === 'cortexBadge') {
      try { handleBadgeUpdate(JSON.parse(params.payload)); } catch { /* ignore */ }
      return;
    }
    if (method === 'Runtime.bindingCalled' && params?.name === EXTENSION_BRIDGE_BINDING) {
      if (DEBUG_EXTENSION) console.debug('[extension-bridge] request binding', sessionId, params.payload);
      void handleExtensionBridgeBindingCall(params.payload, sessionId);
      return;
    }
    if (method === 'Runtime.bindingCalled' && params?.name === EXTENSION_EVAL_RESULT_BINDING) {
      if (DEBUG_EXTENSION) console.debug('[extension-eval] result binding', sessionId, params.payload);
      handleExtensionWorkerEvaluationResult(params.payload, sessionId);
      return;
    }
    const extensionId = sessionId ? state.extensionBridgeTargetBySession.get(String(sessionId || '')) : '';
    if (extensionId && method === 'Runtime.consoleAPICalled') {
      recordWorkerConsoleFromCdp(extensionId, params);
      return;
    }
    if (extensionId && method === 'Runtime.exceptionThrown') {
      recordWorkerExceptionFromCdp(extensionId, params);
      return;
    }
    if (extensionId && method === 'Log.entryAdded') {
      recordWorkerLogEntryFromCdp(extensionId, params);
      return;
    }
    if (method === 'ServiceWorker.workerErrorReported') {
      recordServiceWorkerErrorFromCdp(params);
      return;
    }
    if (method === 'ServiceWorker.workerVersionUpdated') {
      updateServiceWorkerVersionsFromCdp(params);
      return;
    }
    if (method === 'Target.attachedToTarget' && params?.targetInfo?.type === 'service_worker') {
      // Target.setAutoAttach already created this flattened child session. Reuse it;
      // attaching a second time can leave the worker paused on the first session and
      // makes Runtime.evaluate hang indefinitely.
      void registerExtensionServiceWorker(params.targetInfo, params.sessionId);
      return;
    }
    if (method === 'Target.detachedFromTarget') {
      forgetExtensionWorkerSession({
        targetId: params?.targetId,
        sessionId: params?.sessionId,
        status: 'detached',
      });
      return;
    }
    if (method === 'Target.targetCreated' && params?.targetInfo?.type === 'service_worker') {
      const extensionId = extensionIdFromServiceWorkerUrl(params.targetInfo.url);
      if (extensionId) updateExtensionWorkerStatus(extensionId, { status: 'discovered', source: params.targetInfo.url });
      return;
    }
    if (method === 'Target.targetDestroyed' && params?.targetId) {
      forgetExtensionWorkerSession({ targetId: params.targetId, status: 'stopped' });
      return;
    }
  }

  function forgetExtensionWorkerSession({ targetId = '', sessionId = '', extensionId = '', status = 'stopped' } = {}) {
    const resolvedSession = String(sessionId || (targetId ? state.extensionWorkerByTarget.get(targetId) : '') || '');
    const resolvedExtension = String(
      extensionId
      || (resolvedSession ? state.extensionBridgeTargetBySession.get(resolvedSession) : '')
      || '',
    );
    if (targetId) state.extensionWorkerByTarget.delete(targetId);
    if (resolvedSession) {
      for (const [requestId, pending] of [...state.extensionWorkerEvaluations.entries()]) {
        if (pending.sessionId !== resolvedSession) continue;
        state.extensionWorkerEvaluations.delete(requestId);
        pending.reject(statusError('Extension service worker session ended', 503));
      }
      state.extensionBridgeTargetBySession.delete(resolvedSession);
      for (const [knownTargetId, knownSessionId] of [...state.extensionWorkerByTarget.entries()]) {
        if (knownSessionId === resolvedSession) state.extensionWorkerByTarget.delete(knownTargetId);
      }
    }
    if (resolvedExtension && state.extensionWorkerByExtension.get(resolvedExtension) === resolvedSession) {
      state.extensionWorkerByExtension.delete(resolvedExtension);
    }
    if (resolvedExtension) {
      state.extensionWorkerAttachRequests.delete(resolvedExtension);
      updateExtensionWorkerStatus(resolvedExtension, { runningStatus: 'stopped', status });
    }
    return { sessionId: resolvedSession, extensionId: resolvedExtension };
  }

  function registerExtensionServiceWorker(targetInfo, attachedSessionId = '') {
    if (!targetInfo?.targetId || !state.extensionBridgeHost?.webContents || state.extensionBridgeHost.webContents.isDestroyed()) return Promise.resolve();
    const extensionId = extensionIdFromServiceWorkerUrl(targetInfo.url);
    if (!extensionId) return Promise.resolve();
    if (state.extensionWorkerByTarget.has(targetInfo.targetId)) {
      return Promise.resolve(state.extensionWorkerByTarget.get(targetInfo.targetId));
    }
    const existing = state.extensionWorkerByExtension.get(extensionId);
    if (existing) {
      if (!attachedSessionId || existing === attachedSessionId) return Promise.resolve(existing);
      forgetExtensionWorkerSession({ sessionId: existing, extensionId, status: 'replaced' });
    }
    const attaching = state.extensionWorkerAttachRequests.get(extensionId);
    if (attaching) return attaching;

    const dbg = state.extensionBridgeHost.webContents.debugger;
    if (!dbg || !dbg.isAttached()) return Promise.resolve();

    let sessionId = String(attachedSessionId || '');
    const acquireSession = sessionId
      ? Promise.resolve({ sessionId })
      : dbg.sendCommand('Target.attachToTarget', { targetId: targetInfo.targetId, flatten: true });
    const patch = acquireSession
      .then((result) => {
        sessionId = String(result?.sessionId || sessionId || '');
        if (!sessionId) throw new Error('No service-worker session');
        state.extensionWorkerByTarget.set(targetInfo.targetId, sessionId);
        state.extensionWorkerByExtension.set(extensionId, sessionId);
        state.extensionBridgeTargetBySession.set(sessionId, extensionId);
        updateExtensionWorkerStatus(extensionId, {
          runningStatus: 'starting',
          status: attachedSessionId ? 'auto-attached' : 'attached',
          source: targetInfo.url,
        });
        return patchExtensionWorkerDebuggerSession(dbg, sessionId);
      })
      .then((r) => {
        if (DEBUG_EXTENSION) console.debug('[extension-bridge] patched worker', extensionId, JSON.stringify((r?.result?.value ?? r?.result) || true));
        updateExtensionWorkerStatus(extensionId, {
          runningStatus: 'running',
          status: 'ready',
          source: targetInfo.url,
          lastError: '',
        });
        return sessionId;
      })
      .catch((err) => {
        forgetExtensionWorkerSession({ targetId: targetInfo.targetId, sessionId, extensionId, status: 'patch-failed' });
        const message = err?.message || String(err);
        updateExtensionWorkerStatus(extensionId, { status: 'patch-failed', lastError: message });
        recordExtensionLog(extensionId, 'error', `Failed to patch service worker: ${message}`, {
          source: targetInfo.url,
          event: 'service-worker-patch-failed',
        });
        if (DEBUG_EXTENSION) console.debug('[extension-bridge] failed to patch worker', extensionId, err?.message || String(err));
        return undefined;
      });
    const request = patch.finally(() => {
      if (state.extensionWorkerAttachRequests.get(extensionId) === request) {
        state.extensionWorkerAttachRequests.delete(extensionId);
      }
    });
    state.extensionWorkerAttachRequests.set(extensionId, request);
    return request;
  }

  function handleExtensionBridgeBindingCall(payload, sessionId) {
    if (!payload) return;
    let request;
    try {
      request = JSON.parse(payload);
    } catch {
      return;
    }
    void handleExtensionBridgeRequest(request, sessionId);
  }

  function handleExtensionWorkerEvaluationResult(payload, sessionId) {
    let message;
    try {
      message = JSON.parse(String(payload || ''));
    } catch {
      return;
    }
    const requestId = String(message?.requestId || '');
    const pending = state.extensionWorkerEvaluations.get(requestId);
    if (!pending || pending.sessionId !== String(sessionId || '')) return;
    state.extensionWorkerEvaluations.delete(requestId);
    if (message.ok === true) pending.resolve(message.value);
    else pending.reject(new Error(String(message?.error || 'Worker evaluation failed')));
  }

  async function handleExtensionBridgeRequest(request, sessionId) {
    const requestId = String(request?.requestId || '');
    const extensionId = String(request?.extensionId || '');
    const args = Array.isArray(request?.args) ? request.args : [];
    const api = String(request?.api || '');
    try {
      if (!requestId) throw new Error('Missing request id');
      if (!extensionId) throw new Error('Missing extension id');
      if (!getLoadedExtensionById(extensionId)) throw new Error(`Unknown extension: ${extensionId}`);
      const expected = state.extensionBridgeTargetBySession.get(String(sessionId || ''));
      if (expected && expected !== extensionId) throw new Error('Extension mismatch for bridge request');
      let result;
      if (api === 'tabs.query') {
        result = await handleExtensionTabsQuery(extensionId, args[0] || {});
      } else if (api === 'tabs.get') {
        result = await handleExtensionTabsGet(extensionId, args[0]);
      } else if (api === 'tabs.create') {
        result = await handleExtensionTabsCreate(extensionId, args[0] || {});
      } else if (api === 'tabs.update') {
        result = await handleExtensionTabsUpdate(extensionId, args[0], args[1] || {});
      } else if (api === 'tabs.remove') {
        result = await handleExtensionTabsRemove(extensionId, args[0]);
      } else if (api === 'tabs.captureTab') {
        result = await handleExtensionTabsCapture(extensionId, args[0], args[1] || {});
      } else if (api === 'alarms.create') {
        result = handleExtensionAlarmCreate(extensionId, args[0], args[1] || {});
      } else if (api === 'alarms.clear') {
        result = handleExtensionAlarmClear(extensionId, args[0]);
      } else if (api === 'alarms.getAll') {
        result = handleExtensionAlarmsGetAll(extensionId);
      } else if (api === 'notifications.create') {
        result = handleExtensionNotificationCreate(extensionId, args[0], args[1] || {});
      } else if (api === 'notifications.clear') {
        result = handleExtensionNotificationClear(extensionId, args[0]);
      } else if (api === 'offscreen.hasDocument') {
        result = hasExtensionOffscreenDocument(extensionId);
      } else if (api === 'offscreen.createDocument') {
        result = await createExtensionOffscreenDocument(extensionId, args[0] || {});
      } else if (api === 'offscreen.closeDocument') {
        result = closeExtensionOffscreenDocument(extensionId);
      } else if (api === 'windows.create') {
        result = await handleExtensionWindowsCreate(extensionId, args[0] || {});
      } else if (api === 'windows.update') {
        result = await handleExtensionWindowsUpdate(extensionId, args[0], args[1] || {});
      } else if (api === 'windows.remove') {
        result = await handleExtensionWindowsRemove(extensionId, args[0]);
      } else if (api === 'windows.get') {
        result = await handleExtensionWindowsGet(extensionId, args[0], args[1] || {});
      } else if (api === 'windows.getCurrent') {
        result = await handleExtensionWindowsGetCurrent(extensionId, args[0] || {});
      } else if (api === 'windows.getLastFocused') {
        result = await handleExtensionWindowsGetLastFocused(extensionId, args[0] || {});
      } else if (api === 'windows.getAll') {
        result = await handleExtensionWindowsGetAll(extensionId, args[0] || {});
      } else if (api === 'action.setBadgeText' || api === 'setBadgeText') {
        result = handleExtensionActionBadge(extensionId, 'setBadgeText', args[0]);
      } else if (api === 'action.setBadgeBackgroundColor' || api === 'setBadgeBackgroundColor') {
        result = handleExtensionActionBadge(extensionId, 'setBadgeBackgroundColor', args[0]);
      } else if (api === 'action.setBadgeTextColor' || api === 'setBadgeTextColor') {
        result = handleExtensionActionBadge(extensionId, 'setBadgeTextColor', args[0]);
      } else if (api === 'action.setIcon' || api === 'setIcon') {
        result = handleExtensionActionBadge(extensionId, 'setIcon', args[0]);
      } else if (api === 'cookies.getAll') {
        result = await handleExtensionCookiesGetAll(args[0] || {});
      } else if (api === 'cookies.get') {
        const list = await handleExtensionCookiesGetAll(args[0] || {});
        result = Array.isArray(list) && list.length ? list[0] : null;
      } else if (api === 'cookies.set') {
        result = await handleExtensionCookiesSet(args[0] || {});
      } else if (api === 'cookies.remove') {
        result = await handleExtensionCookiesRemove(args[0] || {});
      } else {
        throw new Error(`Unsupported extension bridge api: ${api}`);
      }
      await resolveExtensionBridgeRequest(sessionId, requestId, result, null);
    } catch (err) {
      const message = err?.message || String(err);
      if (extensionId) {
        recordExtensionLog(extensionId, 'error', `Bridge API ${api || '<missing>'} failed: ${message}`, {
          event: 'extension-bridge-api-failed',
        });
      }
      await resolveExtensionBridgeRequest(sessionId, requestId, null, err?.message || String(err));
    }
  }

  function resolveExtensionBridgeRequest(sessionId, requestId, result, error) {
    if (!sessionId) return Promise.resolve();
    const dbg = state.extensionBridgeHost?.webContents?.debugger;
    if (!dbg || !state.extensionBridgeHost?.webContents || state.extensionBridgeHost.webContents.isDestroyed()) return Promise.resolve();
    if (!dbg.isAttached()) return Promise.resolve();
    const payload = error
      ? `${JSON.stringify(String(error))}`
      : `${safeForCdp(result)}`;
    return dbg.sendCommand('Runtime.evaluate', {
      expression: `try { if (typeof globalThis.__cortexResolve === 'function') { globalThis.__cortexResolve(${JSON.stringify(requestId)}, ${payload}, ${error ? `${safeForCdp(String(error))}` : 'undefined'}); } } catch { }`,
      awaitPromise: false,
    }, sessionId).catch((error) => {
      if (DEBUG_EXTENSION) console.debug('[extension-bridge] response failed', sessionId, requestId, error?.message || String(error));
    });
  }

  function findExtensionWorkerTarget(targets, extensionId) {
    return (Array.isArray(targets) ? targets : []).find((target) => (
      target?.type === 'service_worker' && extensionIdFromServiceWorkerUrl(target.url) === extensionId
    )) || null;
  }

  async function ensureExtensionWorkerSession(extensionId) {
    const dbg = state.extensionBridgeHost?.webContents?.debugger;
    if (!dbg || !state.extensionBridgeHost?.webContents || state.extensionBridgeHost.webContents.isDestroyed()) return null;
    const knownSession = state.extensionWorkerByExtension.get(extensionId);
    if (knownSession) {
      const knownTarget = [...state.extensionWorkerByTarget.entries()]
        .find(([, sessionId]) => sessionId === knownSession)?.[0];
      if (knownTarget) return knownSession;
      forgetExtensionWorkerSession({ sessionId: knownSession, extensionId, status: 'stale' });
    }
    try {
      let result = await dbg.sendCommand('Target.getTargets');
      let targetInfo = findExtensionWorkerTarget(result?.targetInfos, extensionId);
      if (!targetInfo) {
        // MV3 service workers stop after ~30s idle; our CDP dispatch can't wake a stopped
        // worker, so start it explicitly (this re-runs the worker and re-registers its
        // event listeners), then poll briefly for its target to appear.
        try {
          await getBrowserSession()?.serviceWorkers?.startWorkerForScope?.(`chrome-extension://${extensionId}/`);
        } catch { /* startWorkerForScope unsupported or already running */ }
        for (let i = 0; i < 12 && !targetInfo; i++) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          result = await dbg.sendCommand('Target.getTargets');
          targetInfo = findExtensionWorkerTarget(result?.targetInfos, extensionId);
        }
        if (!targetInfo) return null;
        // Give the freshly-started worker a moment to finish top-level evaluation so its
        // event listeners (e.g. tabs.onUpdated) are registered before we dispatch into it.
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const session = await registerExtensionServiceWorker(targetInfo);
      return session || null;
    } catch (err) {
      if (DEBUG_EXTENSION) {
        console.debug('[extension-bridge] failed to ensure service-worker session', extensionId, err?.message || String(err));
      }
      return null;
    }
  }

  async function evaluateInWorker(extensionId, expression, options = {}) {
    const timeoutMs = Math.max(1_000, Math.min(Number(options.timeoutMs) || 30_000, 180_000));
    const attempts = options.retry === false ? 1 : 2;
    const attemptTimeoutMs = Math.max(1_000, Math.floor(timeoutMs / attempts));
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await evaluateInWorkerAttempt(extensionId, expression, options, attemptTimeoutMs);
      } catch (err) {
        lastError = err;
        if (attempt + 1 >= attempts || Number(err?.status) === 404) throw err;
        await recoverExtensionWorkerSession(extensionId);
      }
    }
    throw lastError;
  }

  async function evaluateInWorkerAttempt(extensionId, expression, options, timeoutMs) {
    let timer;
    let requestId = '';
    try {
      return await Promise.race([
        (async () => {
          const sessionId = await ensureExtensionWorkerSession(extensionId);
          if (!sessionId) throw statusError(`Extension service worker not found: ${extensionId}`, 404);
          const dbg = state.extensionBridgeHost?.webContents?.debugger;
          if (!dbg || !state.extensionBridgeHost?.webContents || state.extensionBridgeHost.webContents.isDestroyed()) {
            throw statusError('Extension bridge host is not available', 503);
          }
          if (options.awaitPromise === true) {
            requestId = randomUUID();
            const settled = new Promise((resolve, reject) => {
              state.extensionWorkerEvaluations.set(requestId, { sessionId, resolve, reject });
            });
            const wrappedExpression = `(() => {
              const requestId = ${JSON.stringify(requestId)};
              const report = (ok, value) => {
                let payload;
                try {
                  payload = JSON.stringify(ok
                    ? { requestId, ok: true, value }
                    : { requestId, ok: false, error: String(value && value.message || value) });
                } catch (error) {
                  payload = JSON.stringify({ requestId, ok: false, error: String(error && error.message || error) });
                }
                globalThis.${EXTENSION_EVAL_RESULT_BINDING}(payload);
              };
              try {
                Promise.resolve(${expression}).then(
                  (value) => report(true, value),
                  (error) => report(false, error),
                );
              } catch (error) {
                report(false, error);
              }
              return { started: true };
            })()`;
            const started = await dbg.sendCommand('Runtime.evaluate', {
              expression: wrappedExpression,
              awaitPromise: false,
              returnByValue: true,
            }, sessionId);
            if (DEBUG_EXTENSION) console.debug('[extension-eval] started', requestId, sessionId, JSON.stringify(started?.result || null));
            if (started?.exceptionDetails) throw new Error(started.exceptionDetails.text || 'Worker evaluation failed');
            return settled;
          }
          const result = await dbg.sendCommand('Runtime.evaluate', {
            expression,
            awaitPromise: false,
            returnByValue: true,
          }, sessionId);
          if (result?.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Worker evaluation failed');
          return result?.result?.value;
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(statusError(
            `Extension service worker operation timed out after ${Math.ceil(timeoutMs / 1000)} seconds`,
            504,
          )), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (requestId) state.extensionWorkerEvaluations.delete(requestId);
    }
  }

  async function recoverExtensionWorkerSession(extensionId) {
    const sessionId = state.extensionWorkerByExtension.get(extensionId) || '';
    forgetExtensionWorkerSession({ sessionId, extensionId, status: 'recovering' });
    const dbg = state.extensionBridgeHost?.webContents?.debugger;
    if (sessionId && dbg?.isAttached()) {
      void dbg.sendCommand('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
    const workers = getBrowserSession()?.serviceWorkers;
    const scope = `chrome-extension://${extensionId}/`;
    try { await workers?.stopWorkerForScope?.(scope); } catch { /* unsupported or already stopped */ }
    try { await workers?.startWorkerForScope?.(scope); } catch { /* unsupported or already running */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  // Synthesize chrome.webNavigation / chrome.tabs.onUpdated events into extension service
  // workers when an internal-browser tab navigates. Electron does not deliver these events
  // for our custom WebContentsView tabs, so extensions that rely on them (e.g. AMC's
  // checkout-tracker watching for /purchased-callback-v2 to start the Codex login) never
  // react. We dispatch them via CDP, reusing the event objects' .dispatch() method (the
  // same mechanism that powers chrome.action.onClicked dispatch).
  async function dispatchWorkerEvent(runtimeId, namespace, eventName, argsExpr) {
    const expression = `(async () => {
      try {
        const ns = globalThis.chrome && globalThis.chrome.${namespace};
        const ev = ns && ns.${eventName};
        if (ev && typeof ev.dispatch === 'function') { ev.dispatch(${argsExpr}); return { ok: true }; }
        return { ok: false, reason: 'no_dispatch' };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    })()`;
    try {
      const r = await evaluateInWorker(runtimeId, expression, { awaitPromise: true });
      if (DEBUG_EXTENSION && (!r || !r.ok)) console.debug('[nav-dispatch]', namespace, eventName, runtimeId, r?.reason || 'no result');
      return r;
    } catch (err) {
      if (DEBUG_EXTENSION) console.debug('[nav-dispatch] threw', namespace, eventName, runtimeId, err?.message || String(err));
      return null;
    }
  }

  // Fire navigation events to every loaded extension that wants them and can access the URL.
  // phase: 'committed' (top-level navigation) | 'history' (in-page/SPA) | 'completed'.
  function dispatchNavigationToExtensions(page, rawUrl, phase) {
    if (!page || page.popup) return;
    const url = String(rawUrl || '');
    if (!/^https?:/i.test(url)) return;
    const tabId = tabIdToChromeId(page);
    if (!tabId) return;
    const browserSession = getBrowserSession();
    if (!browserSession) return;
    let extensions = [];
    try { extensions = sessionGetAllExtensions(browserSession); } catch { return; }
    for (const ext of extensions) {
      const runtimeId = String(ext?.id || '');
      if (!runtimeId) continue;
      const manifest = ext?.manifest || {};
      const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
      const hostPerms = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
      // Only chrome.tabs.onUpdated is dispatchable via Electron's event objects (.dispatch);
      // chrome.webNavigation.* events expose no dispatch method, so we rely on tabs.onUpdated
      // (which extensions like AMC's checkout-tracker also listen to). Requires the `tabs`
      // permission and host access to the URL.
      if (!perms.includes('tabs')) continue;
      if (!canAccessHostPermissions(hostPerms, url)) continue;
      const tab = safeForCdp(toChromeTab(page, runtimeId));
      if (phase === 'committed') {
        void dispatchWorkerEvent(runtimeId, 'tabs', 'onUpdated', `${Number(tabId)}, ${safeForCdp({ status: 'loading', url })}, ${tab}`);
      } else if (phase === 'history') {
        void dispatchWorkerEvent(runtimeId, 'tabs', 'onUpdated', `${Number(tabId)}, ${safeForCdp({ url })}, ${tab}`);
      } else if (phase === 'completed') {
        void dispatchWorkerEvent(runtimeId, 'tabs', 'onUpdated', `${Number(tabId)}, ${safeForCdp({ status: 'complete', url })}, ${tab}`);
      }
    }
  }

  function mapElectronSameSite(value) {
    switch (String(value || '').toLowerCase()) {
      case 'no_restriction': case 'none': return 'no_restriction';
      case 'lax': return 'lax';
      case 'strict': return 'strict';
      default: return 'unspecified';
    }
  }

  function toChromeCookie(c) {
    if (!c || typeof c !== 'object') return null;
    return {
      name: typeof c.name === 'string' ? c.name : '',
      value: typeof c.value === 'string' ? c.value : '',
      domain: typeof c.domain === 'string' ? c.domain : '',
      hostOnly: c.hostOnly === true,
      path: typeof c.path === 'string' ? c.path : '/',
      secure: c.secure === true,
      httpOnly: c.httpOnly === true,
      sameSite: mapElectronSameSite(c.sameSite),
      session: c.session === true || (c.expirationDate == null),
      expirationDate: typeof c.expirationDate === 'number' ? c.expirationDate : undefined,
      storeId: '0',
    };
  }

  async function handleExtensionCookiesGetAll(details) {
    const ses = getBrowserSession();
    if (!ses?.cookies?.get) return [];
    const filter = {};
    if (typeof details.url === 'string' && details.url) filter.url = details.url;
    if (typeof details.name === 'string') filter.name = details.name;
    if (typeof details.domain === 'string') filter.domain = details.domain;
    if (typeof details.path === 'string') filter.path = details.path;
    if (typeof details.secure === 'boolean') filter.secure = details.secure;
    if (typeof details.session === 'boolean') filter.session = details.session;
    if (typeof details.httpOnly === 'boolean') filter.httpOnly = details.httpOnly;
    let cookies = [];
    try { cookies = await ses.cookies.get(filter); } catch { cookies = []; }
    return (Array.isArray(cookies) ? cookies : []).map(toChromeCookie).filter(Boolean);
  }

  async function handleExtensionCookiesSet(details) {
    const ses = getBrowserSession();
    if (!ses?.cookies?.set) throw new Error('cookies api unavailable');
    const url = typeof details.url === 'string' && details.url
      ? details.url
      : `http${details.secure ? 's' : ''}://${String(details.domain || '').replace(/^\./, '')}${details.path || '/'}`;
    const setDetails = { url, name: details.name, value: details.value };
    if (typeof details.domain === 'string') setDetails.domain = details.domain;
    if (typeof details.path === 'string') setDetails.path = details.path;
    if (typeof details.secure === 'boolean') setDetails.secure = details.secure;
    if (typeof details.httpOnly === 'boolean') setDetails.httpOnly = details.httpOnly;
    if (typeof details.expirationDate === 'number') setDetails.expirationDate = details.expirationDate;
    if (typeof details.sameSite === 'string') setDetails.sameSite = details.sameSite === 'no_restriction' ? 'no_restriction' : details.sameSite;
    await ses.cookies.set(setDetails);
    const list = await handleExtensionCookiesGetAll({ url, name: details.name });
    return list.length ? list[0] : null;
  }

  async function handleExtensionCookiesRemove(details) {
    const ses = getBrowserSession();
    if (!ses?.cookies?.remove) throw new Error('cookies api unavailable');
    const url = typeof details.url === 'string' ? details.url : '';
    if (!url || !details.name) return null;
    try { await ses.cookies.remove(url, details.name); } catch { /* ignore */ }
    return { url, name: details.name, storeId: '0' };
  }

  // Electron exposes a session-level cookie 'changed' event; relay it into each loaded
  // extension's service worker so chrome.cookies.onChanged listeners fire (e.g. AMC
  // capturing TradingView/Kling/Skool cookies on login).
  function setupCookieChangeBridge() {
    if (state.cookieChangeBridgeReady) return;
    const ses = getBrowserSession();
    if (!ses?.cookies?.on) return;
    state.cookieChangeBridgeReady = true;
    ses.cookies.on('changed', (_event, cookie, cause, removed) => {
      try {
        const changeInfo = {
          cause: String(cause || 'explicit').replace(/-/g, '_'),
          removed: removed === true,
          cookie: toChromeCookie(cookie),
        };
        const browserSession = getBrowserSession();
        if (!browserSession) return;
        let extensions = [];
        try { extensions = sessionGetAllExtensions(browserSession); } catch { return; }
        for (const ext of extensions) {
          const runtimeId = String(ext?.id || '');
          if (!runtimeId) continue;
          const perms = Array.isArray(ext?.manifest?.permissions) ? ext.manifest.permissions : [];
          if (!perms.includes('cookies')) continue;
          const expr = `try{ if(typeof globalThis.__cortexDispatchCookieChanged==='function'){ globalThis.__cortexDispatchCookieChanged(${safeForCdp(changeInfo)}); } }catch(e){}`;
          void evaluateInWorker(runtimeId, expr, { awaitPromise: false }).catch(() => {});
        }
        if (removed !== true && isGrokSessionCookie(cookie)) {
          scheduleWebSessionRestored('grok-web');
        }
      } catch { /* best effort */ }
    });
  }

  function handleExtensionActionBadge(extensionId, method, details) {
    handleBadgeUpdate({
      method,
      extensionId,
      details: details || {},
    });
    return null;
  }

  async function handleExtensionTabsQuery(extensionId, queryInfo = {}) {
    const query = queryInfo || {};
    const active = typeof query.active === 'boolean' ? query.active : undefined;
    const urlFilter = queryInfo.url;
    const titleFilter = queryInfo.title;
    const windowId = Number.isFinite(Number(queryInfo.windowId)) ? Number(queryInfo.windowId) : null;
    const currentWindowId = browserWindowIdForTabs();
    let tabs = browserTabs({ extensionId });
    if (query.currentWindow === true || query.lastFocusedWindow === true) {
      if (windowId !== null && windowId !== currentWindowId) return [];
    }
    if (typeof active === 'boolean') {
      tabs = tabs.filter((tab) => tab.active === active);
    }
    if (windowId !== null && windowId !== currentWindowId) tabs = [];
    if (urlFilter) {
      tabs = tabs.filter((tab) => matchUrlPattern(tab.webContents.getURL(), urlFilter));
    }
    if (titleFilter) {
      tabs = tabs.filter((tab) => matchTextPattern(tab.webContents.getTitle(), titleFilter));
    }
    return tabs.map((tab) => toChromeTab(tab, extensionId));
  }

  async function handleExtensionTabsCreate(extensionId, createProperties = {}) {
    const url = normalizeExtensionRequestedUrl(extensionId, createProperties.url || 'about:blank');
    const page = createPage(url, {
      active: createProperties.active !== false,
      openerTabId: Number.isFinite(Number(createProperties.openerTabId))
        ? Number(createProperties.openerTabId)
        : undefined,
      extensionApiNavigationAt: Date.now(),
    });
    if (Number.isFinite(Number(createProperties.index))) {
      page.index = Number(createProperties.index);
    }
    return toChromeTab(page, extensionId);
  }

  async function handleExtensionTabsGet(extensionId, tabId) {
    const target = browserTabById(tabId, extensionId);
    if (!target) throw new Error(`No tab found for id ${tabId}`);
    return toChromeTab(target, extensionId);
  }

  async function handleExtensionTabsUpdate(extensionId, tabId, updateProperties = {}) {
    const target = tabId == null ? getActiveBrowserTab() : browserTabById(tabId, extensionId);
    if (!target) throw new Error(`No tab found for id ${tabId}`);
    const updated = updateBrowserTab(target, {
      url: updateProperties.url,
      active: updateProperties.active,
      muted: updateProperties.muted,
    });
    if (typeof updateProperties.url === 'string') {
      updated.extensionApiNavigationAt = Date.now();
    }
    return toChromeTab(updated, extensionId);
  }

  async function handleExtensionTabsRemove(extensionId, tabIds) {
    const requested = Array.isArray(tabIds) ? tabIds : [tabIds];
    const targets = requested.map((tabId) => {
      const target = browserTabById(tabId, extensionId);
      if (!target) throw new Error(`No tab found for id ${tabId}`);
      return target;
    });
    for (const target of targets) {
      if (state.pages.includes(target)) await closePage(target.id);
    }
    return undefined;
  }

  async function handleExtensionTabsCapture(extensionId, tabId, options = {}) {
    const extension = getLoadedExtensionById(extensionId);
    const permissions = Array.isArray(extension?.manifest?.permissions) ? extension.manifest.permissions : [];
    if (!permissions.includes('tabCapture') && !permissions.includes('activeTab')) {
      throw new Error('tabCapture or activeTab permission is required');
    }
    const target = browserTabById(tabId, extensionId);
    if (!target) throw new Error(`No tab found for id ${tabId}`);
    const hostPermissions = Array.isArray(extension?.manifest?.host_permissions) ? extension.manifest.host_permissions : [];
    if (!canAccessHostPermissions(hostPermissions, target.webContents.getURL())) {
      throw new Error('The extension cannot capture this tab URL');
    }
    const image = await target.webContents.capturePage();
    if (options?.format === 'png') return `data:image/png;base64,${image.toPNG().toString('base64')}`;
    const requestedQuality = Number(options?.quality);
    const quality = Number.isFinite(requestedQuality)
      ? Math.min(100, Math.max(1, Math.round(requestedQuality)))
      : 70;
    return `data:image/jpeg;base64,${image.toJPEG(quality).toString('base64')}`;
  }

  function extensionStateKey(extensionId, name) {
    return `${String(extensionId || '')}:${String(name || '')}`;
  }

  function handleExtensionAlarmCreate(extensionId, name, alarmInfo = {}) {
    const extension = getLoadedExtensionById(extensionId);
    const permissions = Array.isArray(extension?.manifest?.permissions) ? extension.manifest.permissions : [];
    if (!permissions.includes('alarms')) throw new Error('alarms permission is required');
    const alarmName = String(name || '');
    if (!alarmName) throw new Error('Alarm name is required');
    const key = extensionStateKey(extensionId, alarmName);
    const previous = state.extensionAlarms.get(key);
    if (previous?.timer) clearTimeout(previous.timer);
    const now = Date.now();
    const when = Number(alarmInfo.when);
    const delayInMinutes = Number(alarmInfo.delayInMinutes);
    const periodInMinutes = Number(alarmInfo.periodInMinutes);
    const scheduledTime = Number.isFinite(when) && when > now
      ? when
      : now + Math.max(1000, Number.isFinite(delayInMinutes) ? delayInMinutes * 60_000 : 1000);
    const periodMs = Number.isFinite(periodInMinutes) && periodInMinutes > 0
      ? Math.max(1000, periodInMinutes * 60_000)
      : null;
    const alarm = { name: alarmName, scheduledTime, ...(periodMs ? { periodInMinutes: periodMs / 60_000 } : {}) };
    const schedule = (delayMs) => {
      const timer = setTimeout(() => {
        void dispatchExtensionAlarm(extensionId, alarm);
        if (periodMs) {
          alarm.scheduledTime = Date.now() + periodMs;
          schedule(periodMs);
        } else {
          state.extensionAlarms.delete(key);
        }
      }, Math.max(1, delayMs));
      timer.unref?.();
      state.extensionAlarms.set(key, { extensionId, alarm, timer });
    };
    schedule(scheduledTime - now);
    return undefined;
  }

  function handleExtensionAlarmClear(extensionId, name) {
    const key = extensionStateKey(extensionId, name);
    const entry = state.extensionAlarms.get(key);
    if (!entry) return false;
    clearTimeout(entry.timer);
    state.extensionAlarms.delete(key);
    return true;
  }

  function handleExtensionAlarmsGetAll(extensionId) {
    return [...state.extensionAlarms.values()]
      .filter((entry) => entry.extensionId === extensionId)
      .map((entry) => ({ ...entry.alarm }));
  }

  function clearExtensionAlarms(extensionId) {
    for (const [key, entry] of state.extensionAlarms.entries()) {
      if (entry.extensionId !== extensionId) continue;
      clearTimeout(entry.timer);
      state.extensionAlarms.delete(key);
    }
  }

  function dispatchExtensionAlarm(extensionId, alarm) {
    const expression = `try { if (typeof globalThis.__cortexDispatchAlarm === 'function') { globalThis.__cortexDispatchAlarm(${safeForCdp(alarm)}); } } catch {}`;
    return evaluateInWorker(extensionId, expression, { awaitPromise: false }).catch(() => {});
  }

  function handleExtensionNotificationCreate(extensionId, requestedId, options = {}) {
    const extension = getLoadedExtensionById(extensionId);
    const permissions = Array.isArray(extension?.manifest?.permissions) ? extension.manifest.permissions : [];
    if (!permissions.includes('notifications')) throw new Error('notifications permission is required');
    if (!Notification?.isSupported?.()) throw new Error('Desktop notifications are not supported');
    const notificationId = String(requestedId || randomUUID());
    handleExtensionNotificationClear(extensionId, notificationId);
    const notification = new Notification({
      title: sanitizeDiagnosticText(options.title || extension.name || appLocale.t('extNotifTitle'), 160),
      body: sanitizeDiagnosticText(options.message || '', 500),
      silent: options.silent === true,
    });
    notification.on('click', () => dispatchExtensionNotificationEvent(extensionId, 'Clicked', [notificationId]));
    notification.on('close', () => {
      state.extensionNotifications.delete(extensionStateKey(extensionId, notificationId));
      dispatchExtensionNotificationEvent(extensionId, 'Closed', [notificationId, true]);
    });
    state.extensionNotifications.set(extensionStateKey(extensionId, notificationId), { extensionId, notificationId, notification });
    notification.show();
    return notificationId;
  }

  function handleExtensionNotificationClear(extensionId, notificationId) {
    if (!String(notificationId || '')) {
      let cleared = false;
      for (const entry of [...state.extensionNotifications.values()]) {
        if (entry.extensionId !== extensionId) continue;
        cleared = handleExtensionNotificationClear(extensionId, entry.notificationId) || cleared;
      }
      return cleared;
    }
    const key = extensionStateKey(extensionId, notificationId);
    const entry = state.extensionNotifications.get(key);
    if (!entry) return false;
    state.extensionNotifications.delete(key);
    try { entry.notification.close(); } catch {}
    return true;
  }

  function clearExtensionNotifications(extensionId) {
    for (const entry of [...state.extensionNotifications.values()]) {
      if (entry.extensionId === extensionId) handleExtensionNotificationClear(extensionId, entry.notificationId);
    }
  }

  function dispatchExtensionNotificationEvent(extensionId, eventName, args) {
    const expression = `try { if (typeof globalThis.__cortexDispatchNotification${eventName} === 'function') { globalThis.__cortexDispatchNotification${eventName}(...${safeForCdp(args)}); } } catch {}`;
    void evaluateInWorker(extensionId, expression, { awaitPromise: false }).catch(() => {});
  }

  function hasExtensionOffscreenDocument(extensionId) {
    const win = state.extensionOffscreenDocuments.get(extensionId);
    return !!win && !win.isDestroyed();
  }

  async function createExtensionOffscreenDocument(extensionId, options = {}) {
    if (hasExtensionOffscreenDocument(extensionId)) return undefined;
    const extension = getLoadedExtensionById(extensionId);
    const permissions = Array.isArray(extension?.manifest?.permissions) ? extension.manifest.permissions : [];
    if (!permissions.includes('offscreen')) throw new Error('offscreen permission is required');
    const relativeUrl = String(options.url || '').replace(/^\/+/, '');
    if (!relativeUrl || relativeUrl.includes('..')) throw new Error('A safe offscreen document URL is required');
    const offscreenWindow = new BrowserWindow({
      width: 1,
      height: 1,
      show: false,
      skipTaskbar: true,
      webPreferences: {
        partition: BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    state.extensionOffscreenDocuments.set(extensionId, offscreenWindow);
    offscreenWindow.on('closed', () => state.extensionOffscreenDocuments.delete(extensionId));
    await offscreenWindow.loadURL(`chrome-extension://${extensionId}/${relativeUrl}`);
    return undefined;
  }

  function closeExtensionOffscreenDocument(extensionId) {
    const win = state.extensionOffscreenDocuments.get(extensionId);
    state.extensionOffscreenDocuments.delete(extensionId);
    if (!win || win.isDestroyed()) return false;
    try { win.close(); } catch {}
    return true;
  }

  async function handleExtensionWindowsCreate(extensionId, createData = {}) {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) throw statusError('Main window is not ready', 503);
    const runtime = getRuntimeByIdentifier(extensionId);
    const rawUrl = Array.isArray(createData.url) ? createData.url[0] : createData.url;
    const targetUrl = normalizeExtensionRequestedUrl(extensionId, rawUrl || 'about:blank');
    const type = normalizeExtensionWindowType(createData.type);
    const parentBounds = mainWindow.getBounds();
    const requestedWidth = Number(createData.width);
    const requestedHeight = Number(createData.height);
    const width = Number.isFinite(requestedWidth) ? clampInt(requestedWidth, 240, 1000) : 360;
    const height = Number.isFinite(requestedHeight) ? clampInt(requestedHeight, 240, 900) : 620;
    const requestedLeft = Number(createData.left);
    const requestedTop = Number(createData.top);
    const defaultX = Math.round(parentBounds.x + Math.max(0, parentBounds.width - width) / 2);
    const defaultY = Math.round(parentBounds.y + Math.max(0, parentBounds.height - height) / 2);
    const maxX = Math.max(parentBounds.x, parentBounds.x + parentBounds.width - width);
    const maxY = Math.max(parentBounds.y, parentBounds.y + parentBounds.height - height);
    const x = Number.isFinite(requestedLeft) ? clampInt(requestedLeft, parentBounds.x, maxX) : defaultX;
    const y = Number.isFinite(requestedTop) ? clampInt(requestedTop, parentBounds.y, maxY) : defaultY;

    const extensionWindow = new BrowserWindow({
      width,
      height,
      x,
      y,
      title: runtime?.name || 'Extension',
      parent: mainWindow,
      modal: false,
      frame: true,
      resizable: true,
      alwaysOnTop: type === 'popup' || type === 'panel',
      show: false,
      backgroundColor: '#111111',
      webPreferences: {
        partition: BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    const page = registerPopupWindow(null, extensionWindow, {
      url: targetUrl,
      extensionWindow: true,
      extensionId,
      windowType: type,
    });
    attachPopupBadgeBridge(extensionWindow.webContents);
    extensionWindow.loadURL(targetUrl).catch((err) => {
      if (page) recordConsole(page, 'error', `Extension window navigation failed: ${err.message || String(err)}`);
    });
    extensionWindow.once('ready-to-show', () => {
      if (extensionWindow.isDestroyed()) return;
      if (createData.focused === false) {
        if (typeof extensionWindow.showInactive === 'function') extensionWindow.showInactive();
        else extensionWindow.show();
      } else {
        extensionWindow.show();
        extensionWindow.focus();
      }
    });
    markChanged();
    return toChromeWindow(page, extensionId, { populate: true });
  }

  async function handleExtensionWindowsUpdate(extensionId, windowId, updateInfo = {}) {
    const target = extensionWindowById(windowId, extensionId);
    const win = target?.window || mainWindowById(windowId);
    if (!win || win.isDestroyed()) throw new Error(`No window found for id ${windowId}`);
    const bounds = {};
    if (Number.isFinite(Number(updateInfo.left))) bounds.x = Number(updateInfo.left);
    if (Number.isFinite(Number(updateInfo.top))) bounds.y = Number(updateInfo.top);
    if (Number.isFinite(Number(updateInfo.width))) bounds.width = Math.max(120, Number(updateInfo.width));
    if (Number.isFinite(Number(updateInfo.height))) bounds.height = Math.max(120, Number(updateInfo.height));
    if (Object.keys(bounds).length) win.setBounds(bounds);
    if (typeof updateInfo.drawAttention === 'boolean' && typeof win.flashFrame === 'function') {
      win.flashFrame(updateInfo.drawAttention);
    }
    if (typeof updateInfo.state === 'string') applyWindowState(win, updateInfo.state);
    if (updateInfo.focused === true) {
      win.show();
      win.focus();
    }
    markChanged();
    return target
      ? toChromeWindow(target, extensionId, { populate: true })
      : toChromeMainWindow(extensionId, { populate: true });
  }

  async function handleExtensionWindowsRemove(extensionId, windowId) {
    const target = extensionWindowById(windowId, extensionId);
    if (!target?.window || target.window.isDestroyed()) throw new Error(`No extension window found for id ${windowId}`);
    closePageObject(target);
    return undefined;
  }

  async function handleExtensionWindowsGet(extensionId, windowId, getInfo = {}) {
    const numericWindowId = Number(windowId);
    if (numericWindowId === -2) return handleExtensionWindowsGetCurrent(extensionId, getInfo);
    const target = extensionWindowById(windowId, extensionId);
    if (target) return toChromeWindow(target, extensionId, getInfo);
    const mainWindow = mainWindowById(windowId);
    if (mainWindow) return toChromeMainWindow(extensionId, getInfo);
    throw new Error(`No window found for id ${windowId}`);
  }

  async function handleExtensionWindowsGetCurrent(extensionId, getInfo = {}) {
    const focused = focusedExtensionWindow(extensionId);
    if (focused) return toChromeWindow(focused, extensionId, getInfo);
    return toChromeMainWindow(extensionId, getInfo);
  }

  async function handleExtensionWindowsGetLastFocused(extensionId, getInfo = {}) {
    const focused = focusedExtensionWindow(extensionId);
    if (focused) return toChromeWindow(focused, extensionId, getInfo);
    return toChromeMainWindow(extensionId, getInfo);
  }

  async function handleExtensionWindowsGetAll(extensionId, getInfo = {}) {
    const types = Array.isArray(getInfo.windowTypes) ? getInfo.windowTypes.map((item) => String(item)) : null;
    const windows = [];
    if (!types || types.includes('normal')) windows.push(toChromeMainWindow(extensionId, getInfo));
    for (const page of extensionWindowPages(extensionId)) {
      const type = page.windowType || 'popup';
      if (!types || types.includes(type)) windows.push(toChromeWindow(page, extensionId, getInfo));
    }
    return windows.filter(Boolean);
  }

  function extensionWindowPages(extensionId = '') {
    const ownerId = String(extensionId || '');
    return state.pages.filter((page) => (
      page?.extensionWindow &&
      (!ownerId || page.extensionId === ownerId) &&
      page.window &&
      !page.window.isDestroyed() &&
      !page.webContents.isDestroyed()
    ));
  }

  function dispatchExtensionWindowRemoved(extensionId, windowId) {
    const runtimeId = String(extensionId || '');
    if (!runtimeId || !Number.isFinite(Number(windowId))) return;
    const expression = `try { if (typeof globalThis.__cortexDispatchWindowRemoved === 'function') { globalThis.__cortexDispatchWindowRemoved(${Number(windowId)}); } } catch {}`;
    void evaluateInWorker(runtimeId, expression, { awaitPromise: false }).catch(() => {});
  }

  function extensionWindowById(windowId, extensionId = '') {
    const id = Number(windowId);
    if (!Number.isFinite(id)) return null;
    return extensionWindowPages(extensionId).find((page) => Number(page.window?.id) === id) || null;
  }

  function focusedExtensionWindow(extensionId = '') {
    return extensionWindowPages(extensionId).find((page) => page.window?.isFocused?.()) || null;
  }

  function mainWindowById(windowId) {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const id = Number(windowId);
    return Number.isFinite(id) && id === Number(mainWindow.id) ? mainWindow : null;
  }

  function normalizeExtensionWindowType(type) {
    const value = String(type || 'popup').toLowerCase();
    return new Set(['normal', 'popup', 'panel', 'app', 'devtools']).has(value) ? value : 'popup';
  }

  function applyWindowState(win, stateName) {
    try {
      if (stateName === 'minimized') win.minimize();
      else if (stateName === 'maximized') win.maximize();
      else if (stateName === 'normal') {
        if (win.isMinimized?.()) win.restore();
        if (win.isMaximized?.()) win.unmaximize();
      } else if (stateName === 'fullscreen') {
        win.setFullScreen?.(true);
      }
    } catch {
      // Best effort only; Electron may reject some transitions for child windows.
    }
  }

  function toChromeMainWindow(extensionId, getInfo = {}) {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const bounds = mainWindow.getBounds();
    const payload = {
      id: browserWindowIdForTabs(),
      focused: !!mainWindow.isFocused?.(),
      top: bounds.y,
      left: bounds.x,
      width: bounds.width,
      height: bounds.height,
      incognito: false,
      type: 'normal',
      state: electronWindowState(mainWindow),
      alwaysOnTop: !!mainWindow.isAlwaysOnTop?.(),
    };
    if (getInfo?.populate === true) {
      payload.tabs = browserTabs().map((tab) => toChromeTab(tab, extensionId));
    }
    return payload;
  }

  function toChromeWindow(page, extensionId, getInfo = {}) {
    if (!page?.window || page.window.isDestroyed()) return null;
    const bounds = page.window.getBounds();
    const payload = {
      id: page.window.id,
      focused: !!page.window.isFocused?.(),
      top: bounds.y,
      left: bounds.x,
      width: bounds.width,
      height: bounds.height,
      incognito: false,
      type: page.windowType || 'popup',
      state: electronWindowState(page.window),
      alwaysOnTop: !!page.window.isAlwaysOnTop?.(),
    };
    if (getInfo?.populate === true) payload.tabs = [toChromeExtensionWindowTab(page, extensionId)];
    return payload;
  }

  function toChromeExtensionWindowTab(page, extensionId) {
    const url = page.webContents.getURL() || page.pendingUrl || '';
    const title = page.webContents.getTitle() || page.title || '';
    return {
      id: Number(page.webContents.id),
      index: 0,
      windowId: Number(page.window?.id || 0),
      highlighted: true,
      active: true,
      pinned: false,
      selected: true,
      url,
      pendingUrl: page.pendingUrl || undefined,
      title,
      status: page.loading ? 'loading' : 'complete',
      mutedInfo: { muted: false },
    };
  }

  function electronWindowState(win) {
    try {
      if (win.isFullScreen?.()) return 'fullscreen';
      if (win.isMinimized?.()) return 'minimized';
      if (win.isMaximized?.()) return 'maximized';
    } catch {}
    return 'normal';
  }

  async function triggerExtensionAction(extensionId) {
    const runtime = getRuntimeByIdentifier(String(extensionId || ''));
    if (!runtime) throw statusError(`Unknown extension: ${extensionId}`, 404);
    if (!runtime.enabled) throw statusError(`Extension is disabled: ${runtime.name || extensionId}`, 403);
    let activeTab = getActiveBrowserTab();
    if (!activeTab) {
      const tabs = browserTabs();
      activeTab = tabs.find((tab) => !!tab.active) || tabs[0] || null;
      if (activeTab) {
        focusBrowserTab(activeTab);
      } else {
        activeTab = createPage(DEFAULT_URL, { active: true });
      }
    }
    if (!activeTab) throw statusError('No active browser tab', 404);
    if (!runtime.hasAction) throw statusError(`Extension has no action: ${runtime.folderId || runtime.electronId}`, 400);

    if (runtime.popupUrl) {
      return openExtensionPopup(runtime.popupUrl);
    }

    const runtimeId = runtime.electronId || runtime.folderId;
    if (!runtimeId) throw statusError(`Unknown runtime id for extension: ${extensionId}`, 404);

    const tab = toChromeTab(activeTab, runtimeId);
    const expression = `(async () => {
      const tab = ${safeForCdp(tab)};
      try {
        const ns = globalThis.chrome && (globalThis.chrome.action || globalThis.chrome.browserAction);
        const clicked = ns && ns.onClicked;
        if (clicked && typeof clicked.dispatch === 'function') {
          const result = clicked.dispatch(tab);
          if (result && typeof result.then === 'function') {
            await result;
          }
          return { ok: true, listenerCount: -1 };
        }
      } catch (err) {
        return { ok: false, listenerCount: 0, reason: String(err && err.message || err) };
      }

      const handler = globalThis.__cortexDispatchActionClicked;
      if (typeof handler !== 'function') {
        return { ok: false, listenerCount: 0, reason: 'missing_dispatch_handler' };
      }
      return handler(tab);
    })()`;
    let result;
    try {
      result = await evaluateInWorker(runtimeId, expression, { awaitPromise: true });
    } catch (err) {
      if (DEBUG_EXTENSION) console.debug('[action-dispatch] evaluateInWorker threw for', runtimeId, ':', err?.message || String(err));
      throw statusError(`Failed to dispatch extension action: ${runtimeId}`, 500);
    }
    if (DEBUG_EXTENSION) console.debug('[action-dispatch] result for', runtimeId, ':', JSON.stringify(result));
    if (!result || !result.ok) {
      throw statusError(`Failed to dispatch extension action: ${runtimeId} (${result?.reason || 'no result'})`, 500);
    }
    return result;
  }

  function openExtensionPopup(popupUrl, iconRect, parentWindow, options = {}) {
    if (!popupUrl) return { error: 'No popup URL' };
    if (DEBUG_EXTENSION) {
      console.debug('[internal-browser] open-extension-popup', { popupUrl, iconRect });
    }
    const mainWindow = parentWindow
      && typeof parentWindow.isDestroyed === 'function'
      && !parentWindow.isDestroyed()
      ? parentWindow
      : getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return { error: 'Main window is not ready' };

    if (activePopupWindow && !activePopupWindow.isDestroyed()) {
      activePopupWindow.close();
      activePopupWindow = null;
    }

    const popupMode = options?.mode === 'full-page' ? 'full-page' : 'popup';
    const targetUrl = String(popupUrl).trim();
    if (!targetUrl) return { error: 'No popup URL' };
    const popupTitle = String(options?.title || 'MetaMask').trim().slice(0, 120) || 'Wallet';
    const windowBounds = mainWindow.getBounds();
    const presentation = extensionPopupPresentation({
      mode: popupMode,
      parentBounds: windowBounds,
      iconRect,
      appOwned: !!parentWindow,
    });
    // Electron can leave a macOS fullscreen parent's Space black after a child
    // popup closes. Keep the action popup independent in that one case.
    const fullscreenMacPopup = isFullscreenMacWorkspace(mainWindow);

    const extensionPopupWindow = new BrowserWindow({
      width: presentation.width,
      height: presentation.height,
      x: presentation.x,
      y: presentation.y,
      frame: presentation.frame,
      fullscreenable: false,
      resizable: true,
      alwaysOnTop: presentation.alwaysOnTop,
      show: false,
      title: popupMode === 'full-page' || parentWindow ? popupTitle : undefined,
      backgroundColor: '#111111',
      parent: fullscreenMacPopup ? undefined : mainWindow,
      webPreferences: {
        partition: BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    if (fullscreenMacPopup) floatOverFullscreenWorkspace(extensionPopupWindow);

    activePopupWindow = extensionPopupWindow;

    // Mirror chrome.action.setBadgeText (and friends) called from the popup onto the
    // Cortex toolbar icon. Preloads never initialise and webContents.executeJavaScript
    // hangs on chrome-extension:// popups, but the DevTools Protocol still works: we
    // evaluate a patch into the popup's main world via Runtime.evaluate and receive each
    // badge call back through Runtime.addBinding -> Runtime.bindingCalled.
    if (presentation.attachBadgeBridge && process.env.CORTEX_DISABLE_POPUP_BRIDGE !== '1') {
      attachPopupBadgeBridge(extensionPopupWindow.webContents);
    }

    extensionPopupWindow.loadURL(targetUrl).catch((error) => {
      console.error('[internal-browser] Extension popup failed to load.', error?.message || String(error));
    });
    extensionPopupWindow.webContents.on('did-finish-load', () => {
      if (!presentation.resizeToContent) return;
      extensionPopupWindow.webContents.executeJavaScript(
        '(()=>{const body=document.body||document.documentElement; return { w: Math.max(200, body.scrollWidth || 0), h: Math.max(100, body.scrollHeight || 0) }; })()',
      ).then((payload) => {
        if (!extensionPopupWindow.isDestroyed() && payload && typeof payload === 'object') {
          const width = clampInt(payload.w, 200, 800);
          const height = clampInt(payload.h, 100, 700);
          extensionPopupWindow.setContentSize(width, height);
        }
      }).catch(() => {});
    });
    // Tracks when the popup actually became visible. A frameless child BrowserWindow on
    // macOS briefly focuses then blurs as the parent window reclaims key focus right after
    // show(); without a grace window that spurious blur closes the popup <1s after it opens.
    let popupShownAt = 0;
    let closedByBlur = false;
    const popupExtIdMatch = String(targetUrl).match(/^chrome-extension:\/\/([^/]+)\//);
    const popupExtId = popupExtIdMatch ? popupExtIdMatch[1] : null;
    extensionPopupWindow.once('ready-to-show', () => {
      if (extensionPopupWindow.isDestroyed()) return;
      extensionPopupWindow.show();
      // Give the popup key focus so it behaves like a real action popup (and so the next
      // genuine blur — the user clicking elsewhere — is a real intent to dismiss it).
      extensionPopupWindow.focus();
      popupShownAt = Date.now();
      if (DEBUG_EXTENSION) console.debug('[popup] ready-to-show -> shown', extensionPopupWindow.getBounds(), 'visible:', extensionPopupWindow.isVisible());
    });
    extensionPopupWindow.on('blur', () => {
      if (extensionPopupWindow.isDestroyed()) return;
      if (!presentation.dismissOnBlur) return;
      const sinceShown = popupShownAt === 0 ? -1 : Date.now() - popupShownAt;
      if (DEBUG_EXTENSION) console.debug('[popup] blur, sinceShown=', sinceShown);
      // Ignore focus churn in the first moments after the popup appears.
      if (popupShownAt === 0 || Date.now() - popupShownAt < 600) return;
      closedByBlur = true;
      extensionPopupWindow.close();
    });
    extensionPopupWindow.webContents.on('render-process-gone', (_event, details) => {
      console.error('[internal-browser] Extension popup renderer exited.', {
        mode: popupMode,
        reason: details?.reason,
        exitCode: details?.exitCode,
        url: targetUrl,
      });
    });
    extensionPopupWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (isMainFrame !== false) {
        console.error('[internal-browser] Extension popup navigation failed.', {
          mode: popupMode,
          errorCode,
          errorDescription,
          url: validatedUrl || targetUrl,
        });
      }
    });
    extensionPopupWindow.webContents.on('before-input-event', (event, input) => {
      if (input?.type === 'keyDown' && input.key === 'Escape' && !extensionPopupWindow.isDestroyed()) {
        event.preventDefault();
        extensionPopupWindow.close();
      }
    });
    if (DEBUG_EXTENSION) {
      extensionPopupWindow.webContents.on('console-message', (_e, level, message) => {
        console.debug('[popup-console]', message);
      });
      extensionPopupWindow.webContents.on('did-navigate', (_e, url) => {
        console.debug('[popup] did-navigate', url);
      });
    }
    extensionPopupWindow.on('closed', () => {
      if (DEBUG_EXTENSION) console.debug('[popup] closed');
      if (activePopupWindow === extensionPopupWindow) activePopupWindow = null;
      // If the popup closed itself shortly after opening — MetaMask's first-install /
      // not-onboarded flow closes the popup and expects onboarding to open in a tab — and
      // we didn't already open a tab for it, fall back to the extension's home.html.
      // App-owned requests keep that full-page UI visibly parented above the app;
      // toolbar requests retain the normal Cortex Browser tab handoff.
      if (popupMode !== 'popup' || !popupExtId) return;
      try {
        const ext = getLoadedExtensionById(popupExtId);
        const dir = ext?.path;
        const homePath = dir ? path.join(dir, 'home.html') : '';
        const fallbackMode = extensionPopupFallbackMode({
          closedByBlur,
          openedTab: extensionPopupWindow.__cortexOpenedTab === true,
          popupShownAt,
          now: Date.now(),
          hasExtension: !!ext,
          hasHomePage: !!homePath && fs.existsSync(homePath),
          hasParentWindow: !!parentWindow && !parentWindow.isDestroyed?.(),
        });
        if (!fallbackMode) return;
        const homeUrl = `chrome-extension://${popupExtId}/home.html`;
        if (fallbackMode === 'parent-window') {
          if (DEBUG_EXTENSION) console.debug('[popup] self-closed fast -> opening visible parented home.html');
          openExtensionPopup(homeUrl, null, parentWindow, { mode: 'full-page', title: popupTitle });
        } else {
          if (DEBUG_EXTENSION) console.debug('[popup] self-closed fast -> opening home.html onboarding tab');
          openUrlInNewPage(homeUrl);
        }
      } catch { /* ignore */ }
    });
    return { ok: true };
  }

  function openExtensionOptions(optionsUrl, openInTab) {
    const targetUrl = String(optionsUrl || '').trim();
    if (!targetUrl) return { error: 'No options URL' };
    if (DEBUG_EXTENSION) {
      console.debug('[internal-browser] open-extension-options', { targetUrl, openInTab });
    }
    if (openInTab) {
      openUrlInNewPage(targetUrl);
      return { ok: true, method: 'tab' };
    }

    const optionsWindow = new BrowserWindow({
      width: 800,
      height: 600,
      title: 'Extension Options',
      webPreferences: {
        partition: BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
      show: false,
      backgroundColor: '#111111',
    });
    optionsWindow.loadURL(targetUrl).catch(() => {});
    optionsWindow.once('ready-to-show', () => {
      if (!optionsWindow.isDestroyed()) optionsWindow.show();
    });
    return { ok: true, method: 'window' };
  }

  function normalizeAiTraderSymbols(value) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 8) {
      throw statusError('AI Trader requires between 1 and 8 symbols', 400);
    }
    const symbols = [...new Set(value.map((item) => String(item || '').trim().toUpperCase()))];
    if (symbols.length !== value.length) throw statusError('AI Trader symbols must be unique', 400);
    for (const symbol of symbols) {
      if (!/^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(symbol)) {
        throw statusError(`Invalid AI Trader symbol: ${symbol}`, 400);
      }
    }
    return symbols;
  }

  function normalizeAiTraderDecisions(value) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 8) {
      throw statusError('AI Trader requires between 1 and 8 trade decisions', 400);
    }
    const symbols = normalizeAiTraderSymbols(value.map((decision) => decision?.symbol));
    return value.map((decision, index) => {
      const side = String(decision?.side || '').trim().toLowerCase();
      if (side !== 'buy' && side !== 'sell') throw statusError(`Invalid side for ${symbols[index]}`, 400);
      const takeProfitPrice = Number(decision?.takeProfitPrice);
      const stopLossPrice = Number(decision?.stopLossPrice);
      const confidence = Number(decision?.confidence);
      const amount = decision?.amount == null ? undefined : Number(decision.amount);
      const leverage = decision?.leverage == null ? undefined : Number(decision.leverage);
      const entryPrice = decision?.entryPrice == null ? undefined : Number(decision.entryPrice);
      if (!(takeProfitPrice > 0) || !(stopLossPrice > 0)) {
        throw statusError(`Positive take-profit and stop-loss prices are required for ${symbols[index]}`, 400);
      }
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
        throw statusError(`Confidence for ${symbols[index]} must be between 0 and 100`, 400);
      }
      if (amount !== undefined && (!(amount > 0) || !Number.isFinite(amount))) {
        throw statusError(`Amount for ${symbols[index]} must be positive`, 400);
      }
      if (leverage !== undefined && (!Number.isFinite(leverage) || leverage < 1 || leverage > 100)) {
        throw statusError(`Leverage for ${symbols[index]} must be between 1 and 100`, 400);
      }
      if (entryPrice !== undefined && (!(entryPrice > 0) || !Number.isFinite(entryPrice))) {
        throw statusError(`Entry price for ${symbols[index]} must be positive`, 400);
      }
      if (entryPrice !== undefined) {
        if (side === 'buy' && !(stopLossPrice < entryPrice && takeProfitPrice > entryPrice)) {
          throw statusError(`Buy levels for ${symbols[index]} must satisfy stop loss < entry < take profit`, 400);
        }
        if (side === 'sell' && !(takeProfitPrice < entryPrice && stopLossPrice > entryPrice)) {
          throw statusError(`Sell levels for ${symbols[index]} must satisfy take profit < entry < stop loss`, 400);
        }
      }
      return compactObject({
        symbol: symbols[index],
        side,
        takeProfitPrice,
        stopLossPrice,
        confidence,
        amount,
        leverage,
        entryPrice,
        rationale: typeof decision?.rationale === 'string'
          ? decision.rationale.trim().slice(0, 2000)
          : '',
      });
    });
  }

  async function ensureAppPluginRuntime(pluginId) {
    const existing = appPluginRuntimeRequests.get(pluginId);
    if (existing) return existing;
    const request = (async () => {
      const runtimePath = extensionDirectoryPath(pluginId);
      if (!runtimePath || !isDirectory(runtimePath)) throw statusError('App plugin is not installed', 404);
      patchExtensionPagePolyfills(runtimePath);
      const manifestChanged = pluginId === 'ai-trader' ? patchAiTraderHeadlessManifest(runtimePath) : false;
      const bridgeChanged = pluginId === 'ai-trader' ? patchAiTraderCortexBridge(runtimePath) : false;
      const bootstrapChanged = patchExtensionServiceWorkerPolyfills(runtimePath);
      let runtime = getRuntimeByIdentifier(pluginId);
      if (runtime && (manifestChanged || bridgeChanged || bootstrapChanged)) {
        await reloadExtension(pluginId);
        runtime = getRuntimeByIdentifier(pluginId);
      }
      if (runtime) return runtime;
      const loaded = await loadBrowserExtension(runtimePath);
      if (loaded?.id) rememberLoadedExtension(pluginId, loaded.id);
      runtime = getRuntimeByIdentifier(pluginId);
      if (!runtime) throw statusError('App plugin runtime is unavailable', 503);
      return runtime;
    })();
    appPluginRuntimeRequests.set(pluginId, request);
    try {
      return await request;
    } finally {
      if (appPluginRuntimeRequests.get(pluginId) === request) appPluginRuntimeRequests.delete(pluginId);
    }
  }

  async function invokeAiTraderBridge(method, payload) {
    const allowed = new Set([
      'executeTradePlan', 'stop', 'extensionStorage', 'configureLegacyInference',
      'syncLegacyInferenceMode',
    ]);
    if (!allowed.has(method)) throw statusError('Unknown AI Trader operation', 400);
    let runtime = await ensureAppPluginRuntime('ai-trader');
    const expression = `(async () => {
      const bridge = globalThis.__cortexAiTrader;
      const method = ${JSON.stringify(method)};
      if (!bridge || typeof bridge[method] !== 'function') {
        throw new Error('Cortex AI Trader bridge is unavailable');
      }
      return await bridge[method](${safeForCdp(payload || {})});
    })()`;
    const evaluate = async () => {
      const runtimeId = runtime.electronId || runtime.folderId;
      if (!runtimeId) throw statusError('AI Trader runtime id is unavailable', 503);
      return evaluateInWorker(runtimeId, expression, {
        awaitPromise: true,
        timeoutMs: AI_TRADER_WORKER_TIMEOUT_MS[method],
      });
    };
    try {
      return await evaluate();
    } catch (error) {
      if (/Cortex AI Trader bridge is unavailable|Invalid Cortex AI Trader control token/i.test(String(error?.message || error))) {
        await reloadExtension('ai-trader');
        runtime = getRuntimeByIdentifier('ai-trader');
        if (runtime) {
          try { return await evaluate(); } catch (retryError) { error = retryError; }
        }
      }
      const message = String(error?.message || error || 'AI Trader operation failed')
        .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
        .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
        .replace(/[\r\n\t]+/g, ' ')
        .slice(0, 2000);
      throw statusError(message, error?.status || 502);
    }
  }

  async function aiTraderStatusForAgent() {
    const nativeStatus = typeof aiTraderNativeHandlers?.productStatusFromHost === 'function'
      ? aiTraderNativeHandlers.productStatusFromHost() : getAppPluginStatus('ai-trader');
    if (!nativeStatus.installed) return { ...nativeStatus, analysisProvider: 'cortex-session', aiApiKeyRequired: false };
    if (typeof aiTraderNativeHandlers?.statusFromMcp !== 'function') {
      throw statusError('AI Trader native runtime is unavailable', 503);
    }
    const runtimeStatus = await aiTraderNativeHandlers.statusFromMcp();
    return { ...nativeStatus, ...runtimeStatus };
  }

  function getAppPluginStatus(id) {
    const pluginId = String(id || '');
    if (!isAppPluginFolderId(pluginId)) {
      throw statusError('Unknown app plugin', 404);
    }
    const runtimePath = extensionDirectoryPath(pluginId);
    const manifest = runtimePath ? readExtensionManifest(runtimePath) : null;
    const runtime = getRuntimeByIdentifier(pluginId);
    const pluginWindow = appPluginWindows.get(pluginId);
    return {
      id: pluginId,
      installed: !!manifest,
      loaded: !!runtime,
      open: !!pluginWindow && !pluginWindow.isDestroyed(),
      version: typeof manifest?.version === 'string' ? manifest.version : '',
    };
  }

  async function installBundledAppPlugin({ id, sourcePath, installNotice }) {
    const pluginId = String(id || '');
    if (!isAppPluginFolderId(pluginId)) {
      throw statusError('Unknown app plugin', 404);
    }
    const source = path.resolve(String(sourcePath || ''));
    if (!isDirectory(source)) {
      throw statusError('Bundled app plugin files are missing', 500);
    }
    await installFromUnpacked(source, {
      installId: pluginId,
      productId: pluginId,
      productSurface: 'native-app-plugin',
      source: 'cortex-app-plugin',
      installNotice,
    });
    return getAppPluginStatus(pluginId);
  }

  async function removeBundledAppPlugin(id) {
    const pluginId = String(id || '');
    if (!isAppPluginFolderId(pluginId)) {
      throw statusError('Unknown app plugin', 404);
    }
    const pluginWindow = appPluginWindows.get(pluginId);
    if (pluginWindow && !pluginWindow.isDestroyed()) pluginWindow.close();
    appPluginWindows.delete(pluginId);
    await removeExtension(pluginId);
    return getAppPluginStatus(pluginId);
  }

  async function openBundledAppPlugin(id, options = {}) {
    const pluginId = String(id || '');
    if (!isAppPluginFolderId(pluginId)) {
      throw statusError('Unknown app plugin', 404);
    }
    if (pluginId === 'ai-trader') {
      throw statusError('AI Trader UI is available only through its native product window', 409);
    }
    const existing = appPluginWindows.get(pluginId);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return { ...getAppPluginStatus(pluginId), focused: true };
    }

    const runtime = await ensureAppPluginRuntime(pluginId);
    if (!runtime?.optionsUrl) {
      throw statusError('App plugin UI is unavailable', 500);
    }

    const title = typeof options.title === 'string' && options.title.trim()
      ? options.title.trim()
      : 'Cortex App Plugin';
    const preloadPath = typeof options.preloadPath === 'string' && path.isAbsolute(options.preloadPath) && isFile(options.preloadPath)
      ? options.preloadPath
      : undefined;
    const pluginWindow = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      title,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f5f5f5',
      webPreferences: {
        partition: BROWSER_PARTITION,
        ...(preloadPath ? { preload: preloadPath } : {}),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    appPluginWindows.set(pluginId, pluginWindow);
    pluginWindow.setMenu(null);
    if (DEBUG_EXTENSION) {
      pluginWindow.webContents.on('console-message', (details) => {
        console.debug(`[app-plugin-console:${pluginId}]`, details?.message || '');
      });
      pluginWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
        if (errorCode === -3) return;
        console.debug(`[app-plugin-load:${pluginId}]`, errorCode, errorDescription, redactUrl(validatedURL || pluginWindow.webContents.getURL()));
      });
      pluginWindow.webContents.on('render-process-gone', (_event, details) => {
        console.debug(`[app-plugin-renderer:${pluginId}]`, details?.reason || 'unknown');
      });
    }
    pluginWindow.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!pluginWindow.isDestroyed()) pluginWindow.setTitle(title);
    });
    pluginWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    pluginWindow.once('ready-to-show', () => {
      if (pluginWindow.isDestroyed()) return;
      pluginWindow.show();
      pluginWindow.focus();
    });
    pluginWindow.on('closed', () => {
      if (appPluginWindows.get(pluginId) === pluginWindow) appPluginWindows.delete(pluginId);
    });
    await pluginWindow.loadURL(runtime.optionsUrl);
    return getAppPluginStatus(pluginId);
  }

  function showExtensionIconMenu(extensionId, position) {
    const runtime = getRuntimeByIdentifier(extensionId || '');
    if (!runtime) return { error: 'Extension not found' };
    const menuTemplate = [];
    if (runtime.popupUrl) {
      menuTemplate.push({
        label: appLocale.t('extOpenPopup'),
        click: () => {
          openExtensionPopup(runtime.popupUrl, null);
        },
      });
    }
    if (runtime.optionsUrl) {
      menuTemplate.push({
        label: appLocale.t('extOptions'),
        click: () => {
          openExtensionOptions(runtime.optionsUrl, runtime.openInTab !== false);
        },
      });
    }
    if (menuTemplate.length > 0) {
      menuTemplate.push({ type: 'separator' });
    }
    menuTemplate.push({
      label: runtime.enabled ? appLocale.t('extDisable') : appLocale.t('extEnable'),
      click: async () => {
        await setExtensionEnabled(runtime.folderId, !runtime.enabled);
      },
    });
    menuTemplate.push({
      label: appLocale.t('extRemove'),
      click: async () => {
        await removeExtension(runtime.folderId);
      },
    });

    const menu = Menu.buildFromTemplate(menuTemplate);
    const mainWindow = getMainWindow();
    const menuX = Number.isFinite(position?.x) ? position.x : 0;
    const menuY = Number.isFinite(position?.y) ? position.y : 0;
    if (mainWindow) {
      menu.popup({ window: mainWindow, x: Math.round(menuX), y: Math.round(menuY) });
      return { ok: true };
    }
    menu.popup();
    return { ok: true };
  }

  function promoteOAuthNavigationToPopup(page, event, url) {
    if (!shouldPromoteNavigationToPopup(page, url)) return false;
    event.preventDefault();
    try {
      const popupWindow = new BrowserWindow(popupWindowOptions());
      if (!popupWindow.getParentWindow() && isFullscreenMacWorkspace()) floatOverFullscreenWorkspace(popupWindow);
      registerPopupWindow(page, popupWindow, { url, oauthPopup: true, returnUrl: page.webContents.getURL() });
      popupWindow.loadURL(url).catch((err) => {
        recordConsole(page, 'error', `OAuth popup navigation failed: ${err.message || String(err)}`);
      });
      popupWindow.show();
      popupWindow.focus();
      recordConsole(page, 'info', `Opened OAuth navigation in popup: ${redactUrl(url)}`);
      markChanged();
      return true;
    } catch (err) {
      recordConsole(page, 'error', `Could not open OAuth popup: ${err.message || String(err)}`);
      return false;
    }
  }

  function shouldPromoteNavigationToPopup(page, rawUrl) {
    // ElevenLabs currently uses Firebase's redirect-based Google sign-in. Its
    // initial state is held in the existing tab's sessionStorage; moving the
    // redirect into a fresh BrowserWindow makes Firebase report that state as
    // missing. Keep only this fixed Voice TTS login flow in its original
    // Cortex Browser tab. Ordinary browser OAuth navigation still uses the
    // native popup path below.
    if (shouldKeepElevenLabsVoiceKeyLoginInTab(voiceApiKeyFlow, page)) return false;
    if (!page || page.popup || !rawUrl || !isOAuthNavigationUrl(rawUrl)) return false;
    const source = safeUrl(page.webContents.getURL());
    if (isAgentsMarketcapPurchasedCallbackUrl(source)) return false;
    if (
      Number.isFinite(page.extensionApiNavigationAt) &&
      page.extensionApiNavigationAt > 0 &&
      Date.now() - page.extensionApiNavigationAt < EXTENSION_API_NAVIGATION_POPUP_GRACE_MS
    ) {
      return false;
    }
    const target = safeUrl(rawUrl);
    if (!source || !target) return false;
    if (source.origin === target.origin) return false;
    return true;
  }

  function installPopupCloseGuard(page) {
    if (!page.oauthPopup || !page.window || page.window.isDestroyed()) return;
    page.window.on('close', (event) => {
      if (state.shuttingDown || page.allowClose || shouldAllowOAuthPopupClose(page)) return;
      event.preventDefault();
      page.window.show();
      page.window.focus();
      recordConsole(page, 'info', `Blocked OAuth popup auto-close: ${redactUrl(page.webContents.getURL())}`);
    });
  }

  function shouldAllowOAuthPopupClose(page) {
    if (Date.now() > page.protectCloseUntil) return true;
    const url = safeUrl(page.webContents.isDestroyed() ? '' : page.webContents.getURL());
    if (!url) return false;
    const hostname = url.hostname.toLowerCase();
    const pathname = url.pathname.toLowerCase();
    return hostname === 'chatgpt.com' && pathname.includes('/api/auth/callback/');
  }

  function refreshOAuthPopupCloseProtection(page, rawUrl) {
    if (!page.oauthPopup || !isProtectedOAuthPopupUrl(rawUrl)) return;
    page.protectCloseUntil = Date.now() + OAUTH_POPUP_CLOSE_GUARD_MS;
  }

  function handleOAuthPopupNavigation(page, rawUrl) {
    refreshOAuthPopupCloseProtection(page, rawUrl);
    const handoff = () => {
      void completeOAuthPopup(page, rawUrl).catch((err) => {
        recordConsole(page, 'error', `OAuth popup handoff failed: ${err.message || String(err)}`);
      });
    };
    if (shouldCompleteOAuthPopup(page, rawUrl)) {
      handoff();
      return;
    }
    if (!isOAuthReturnUrl(page, rawUrl)) return;
    // A redirect sign-in promoted out of the tab has no opener to report to, so
    // hand off at once. A window.open() popup may still postMessage its opener
    // and close itself; give it that chance before taking over.
    if (page.oauthPopup) {
      handoff();
      return;
    }
    clearTimeout(page.oauthReturnTimer);
    page.oauthReturnTimer = setTimeout(() => {
      if (page.webContents.isDestroyed() || page.oauthComplete) return;
      if (page.webContents.getURL() !== rawUrl) return;
      handoff();
    }, OAUTH_POPUP_RETURN_GRACE_MS);
  }

  function shouldCompleteOAuthPopup(page, rawUrl) {
    if (!page || page.oauthComplete) return false;
    return (page.oauthPopup && isChatGptOAuthTerminalUrl(rawUrl))
      || isLocalFederatedOAuthTerminalUrl(page, rawUrl);
  }

  // The popup is back on the site that opened it, past any callback hop.
  function isOAuthReturnUrl(page, rawUrl) {
    if (!page || page.oauthComplete || !page.oauthReturnOrigin) return false;
    const url = safeUrl(rawUrl);
    if (!url || url.origin !== page.oauthReturnOrigin) return false;
    return !isOAuthCallbackUrl(url);
  }

  function isLocalFederatedOAuthTerminalUrl(page, rawUrl) {
    if (!page?.federatedSignIn) return false;
    const targetUrl = safeUrl(rawUrl);
    const opener = dockedPageForPopup(page);
    const openerUrl = safeUrl(opener?.webContents?.isDestroyed() ? '' : opener?.webContents?.getURL());
    if (!targetUrl || !openerUrl || targetUrl.origin !== openerUrl.origin) return false;
    const hostname = targetUrl.hostname.toLowerCase();
    if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]') return false;
    return targetUrl.pathname !== openerUrl.pathname || targetUrl.search !== openerUrl.search;
  }

  async function completeOAuthPopup(page, rawUrl) {
    if (!page || page.webContents.isDestroyed() || page.oauthComplete) return;
    page.oauthComplete = true;
    page.allowClose = true;
    recordConsole(page, 'info', `OAuth popup completed; handing off to docked browser: ${redactUrl(rawUrl)}`);

    await flushPersistentBrowserSession();

    const target = dockedPageForPopup(page) || createPage();
    if (!target.webContents.isDestroyed()) {
      state.activePageId = target.id;
      applyActiveViewBounds();
      target.webContents.loadURL(rawUrl).catch((err) => {
        recordConsole(target, 'error', `OAuth handoff navigation failed: ${err.message || String(err)}`);
      });
      focusPage(target);
    }

    await delay(250);
    detachPage(page);
    closePageObject(page);
    removePage(page);
    markChanged();
  }

  function dockedPageForPopup(page) {
    return state.pages.find((item) => (
      item.id === page.openedByPageId &&
      item.view &&
      !item.webContents.isDestroyed()
    )) ||
      state.pages.find((item) => item.view && !item.webContents.isDestroyed()) ||
      null;
  }

  function attachDebugger(page) {
    if (page.federatedSignIn) return;
    const dbg = page.webContents.debugger;
    if (dbg.isAttached()) return;

    try {
      dbg.attach('1.3');
      page.debuggerAttached = true;
      dbg.sendCommand('Network.enable', {
        maxResourceBufferSize: MAX_RESPONSE_BODY_CAPTURE_BYTES,
        maxTotalBufferSize: MAX_RESPONSE_BODY_CAPTURE_BYTES * 4,
      }).catch(() => {});
      dbg.sendCommand('Runtime.enable').catch(() => {});
    } catch (err) {
      recordConsole(page, 'warning', `Could not attach network debugger: ${err.message || String(err)}`);
      return;
    }
    browserInjection.onDebuggerAttached(page);

    dbg.on('message', (_event, method, params) => {
      handleDebuggerEvent(page, method, params).catch((err) => {
        recordConsole(page, 'warning', `Browser diagnostics failed: ${err.message || String(err)}`);
      });
    });
    dbg.on('detach', (_event, reason) => {
      page.debuggerAttached = false;
      // Chromium drops the emulated metrics with the session.
      delete page.viewportOverride;
      browserInjection.onDebuggerDetached(page);
      recordConsole(page, 'warning', `Browser diagnostics detached: ${reason || 'unknown'}`);
      page.webContents.once('devtools-closed', () => {
        attachDebugger(page);
        void browserDevtools.cleanupAll().catch(() => {});
      });
    });
  }

  async function handleDebuggerEvent(page, method, params) {
    if (method === 'Network.requestWillBeSent') {
      const request = params.request || {};
      const resourceType = String(params.type || '').toLowerCase();
      const privateHistoryRead = Object.entries(request.headers || {}).some(([name, value]) => (
        String(name).toLowerCase() === 'x-cortex-history-read' && String(value) === '1'
      ));
      page.requests.set(params.requestId, {
        requestId: params.requestId,
        url: request.url || '',
        method: request.method || 'GET',
        resourceType,
        mimeType: '',
        responseEventId: null,
        startedAt: Date.now(),
        privateHistoryRead,
      });
      if (privateHistoryRead) return;
      pushNetworkEvent({
        id: randomUUID(),
        requestId: params.requestId,
        sequence: nextDiagnosticsSequence(),
        timestamp: wallTime(params.wallTime),
        pageId: page.id,
        workspaceOwner: page.workspaceOwner || undefined,
        pageUrl: redactUrl(page.webContents.getURL()),
        type: 'request',
        method: request.method || 'GET',
        url: redactUrl(request.url || ''),
        resourceType,
        navigation: resourceType === 'document',
        requestHeaders: sanitizeHeaders(request.headers || {}),
        postDataPreview: sanitizePayloadPreview(request.postData),
      });
      return;
    }

    if (method === 'Network.responseReceived') {
      const response = params.response || {};
      const info = page.requests.get(params.requestId) || {};
      const resourceType = String(params.type || info.resourceType || '').toLowerCase();
      if (info.privateHistoryRead) {
        page.requests.set(params.requestId, {
          ...info,
          resourceType,
          mimeType: response.mimeType || '',
          status: response.status,
        });
        return;
      }
      const id = randomUUID();
      page.requests.set(params.requestId, {
        ...info,
        resourceType,
        mimeType: response.mimeType || '',
        status: response.status,
        responseEventId: id,
      });
      pushNetworkEvent({
        id,
        requestId: params.requestId,
        sequence: nextDiagnosticsSequence(),
        timestamp: new Date().toISOString(),
        pageId: page.id,
        workspaceOwner: page.workspaceOwner || undefined,
        pageUrl: redactUrl(page.webContents.getURL()),
        type: 'response',
        method: info.method || 'GET',
        url: redactUrl(response.url || info.url || ''),
        resourceType,
        navigation: resourceType === 'document',
        status: response.status,
        statusText: response.statusText || '',
        responseHeaders: sanitizeHeaders(response.headers || {}),
        durationMs: info.startedAt ? Date.now() - info.startedAt : undefined,
      });
      return;
    }

    if (method === 'Network.loadingFinished') {
      const info = page.requests.get(params.requestId) || {};
      page.requests.set(params.requestId, { ...info, finishedAt: Date.now() });
      await captureResponseBody(page, params.requestId);
      return;
    }

    if (method === 'Network.loadingFailed') {
      const info = page.requests.get(params.requestId) || {};
      page.requests.set(params.requestId, {
        ...info,
        failedAt: Date.now(),
        failureText: params.errorText || 'Request failed',
      });
      if (info.privateHistoryRead) return;
      const resourceType = String(params.type || info.resourceType || '').toLowerCase();
      pushNetworkEvent({
        id: randomUUID(),
        requestId: params.requestId,
        sequence: nextDiagnosticsSequence(),
        timestamp: new Date().toISOString(),
        pageId: page.id,
        workspaceOwner: page.workspaceOwner || undefined,
        pageUrl: redactUrl(page.webContents.getURL()),
        type: 'failed',
        method: info.method || 'GET',
        url: redactUrl(info.url || ''),
        resourceType,
        navigation: resourceType === 'document',
        failureText: sanitizeDiagnosticText(params.errorText || 'Request failed'),
        durationMs: info.startedAt ? Date.now() - info.startedAt : undefined,
      });
      return;
    }

    if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails || {};
      recordConsole(page, 'pageerror', details.exception?.description || details.text || 'Page exception', {
        url: details.url,
        lineNumber: numberOrUndefined(details.lineNumber),
        columnNumber: numberOrUndefined(details.columnNumber),
      });
    }
  }

  async function captureResponseBody(page, requestId) {
    const info = page.requests.get(requestId);
    if (!info?.responseEventId || !isTextualResponse(info)) return;
    try {
      const data = await page.webContents.debugger.sendCommand('Network.getResponseBody', { requestId });
      let body = data?.body || '';
      if (!body) return;
      if (data.base64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
      const entry = state.networkEvents.find((item) => item.id === info.responseEventId);
      if (entry) entry.responseBodyPreview = sanitizePayloadPreview(body);
    } catch {
      // Chrome only keeps bodies for some responses. Missing bodies are expected.
    }
  }

  function isTextualResponse(info) {
    const type = String(info.resourceType || '').toLowerCase();
    const mime = String(info.mimeType || '').toLowerCase();
    return (
      type === 'fetch' ||
      type === 'xhr' ||
      mime.includes('json') ||
      mime.startsWith('text/') ||
      mime.includes('javascript') ||
      mime.includes('xml')
    );
  }

  async function navigate(url, settle) {
    const page = await ensurePage();
    const targetUrl = normalizeUrl(url);
    const mainWindow = getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      // Reveal the dock as soon as Cortex accepts the navigation. Waiting for
      // loadURL to settle leaves slow pages running invisibly in the background
      // and can outlive the realtime preflight timeout.
      mainWindow.webContents.send('internal-browser:opened', {
        url: targetUrl,
        activePageId: page.id,
        loading: true,
        workspaceOwner: page.workspaceOwner || undefined,
      });
    }
    await page.webContents.loadURL(targetUrl);
    page.title = page.webContents.getTitle() || page.title;
    state.selected = null;
    markChanged();
    if (settle && typeof settle === 'object') await waitFor(settle, page.id);
    return snapshot({ includeScreenshot: false });
  }

  async function establishAiTraderMonitorSession({ appUrl, token } = {}) {
    const destination = new URL(String(appUrl || ''));
    if (!['127.0.0.1', '::1', 'localhost'].includes(destination.hostname.toLowerCase()) || !/^[A-Za-z0-9-]{16,128}$/.test(String(token || ''))) {
      throw statusError('Invalid AI Trader monitor session request', 400);
    }
    const browserSession = getBrowserSession();
    if (!browserSession?.cookies?.set) throw statusError('Native browser session is unavailable', 503);
    await browserSession.cookies.set({
      url: new URL('/api/ai-trader/monitor', destination).toString(),
      name: 'cortex_ai_trader_monitor',
      value: String(token),
      httpOnly: true,
      secure: destination.protocol === 'https:',
      sameSite: 'strict',
      path: '/api/ai-trader/monitor',
    });
    return { ok: true };
  }

  async function interactionPage(pageId) {
    const requestedId = typeof pageId === 'string' ? pageId.trim() : '';
    if (!requestedId) return ensurePage();
    const page = state.pages.find((item) => item.id === requestedId
      && pageMatchesWorkspaceOwner(item)
      && !item.webContents.isDestroyed());
    if (!page) throw statusError('Browser page not found', 404);
    return page;
  }

  function elementReferenceState(page) {
    if (!page.elementRefs || typeof page.elementRefs !== 'object') {
      page.elementRefs = { epoch: 1, byRef: new Map(), nextIndex: 0 };
    }
    if (!(page.elementRefs.byRef instanceof Map)) page.elementRefs.byRef = new Map();
    if (!Number.isSafeInteger(page.elementRefs.nextIndex)) page.elementRefs.nextIndex = page.elementRefs.byRef.size;
    return page.elementRefs;
  }

  function bumpElementReferenceEpoch(page) {
    const refs = elementReferenceState(page);
    refs.epoch = Number.isSafeInteger(refs.epoch) ? refs.epoch + 1 : 1;
    refs.nextIndex = 0;
    refs.byRef.clear();
  }

  function actionTarget(body, { required = false, legacyFocus = false } = {}) {
    const source = body && typeof body === 'object' ? body : {};
    const coordinatePresent = source.x !== undefined || source.y !== undefined;
    const focus = legacyFocus && source.focus && typeof source.focus === 'object' ? source.focus : null;
    const focusPresent = focus && (focus.x !== undefined || focus.y !== undefined);
    const refPresent = typeof source.ref === 'string' && source.ref.trim().length > 0;
    const selectorPresent = typeof source.selector === 'string' && source.selector.trim().length > 0;
    const modeCount = Number(coordinatePresent || focusPresent) + Number(refPresent) + Number(selectorPresent);
    if (modeCount > 1 || (coordinatePresent && focusPresent)) {
      throw statusError('provide exactly one target mode: coordinates, ref, or selector', 400);
    }
    if (modeCount === 0) {
      if (required) throw statusError('a coordinate, ref, or selector target is required', 400);
      return null;
    }
    if (coordinatePresent || focusPresent) {
      const point = focusPresent ? focus : source;
      if (point.x === undefined || point.y === undefined) {
        throw statusError('coordinate targets require both x and y', 400);
      }
      const x = Number(point.x);
      const y = Number(point.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw statusError('x and y must be finite', 400);
      return { mode: 'point', point: { x, y } };
    }
    if (refPresent) {
      const ref = source.ref.trim();
      if (!parseElementRef(ref)) throw statusError('ref must match e<epoch>-<index>', 400);
      return { mode: 'ref', ref };
    }
    const selector = source.selector.trim();
    if (selector.length > 512) throw statusError('selector must be at most 512 characters', 400);
    const matchIndex = source.matchIndex === undefined ? 0 : Number(source.matchIndex);
    if (!Number.isInteger(matchIndex) || matchIndex < 0 || matchIndex > 10_000) {
      throw statusError('matchIndex must be an integer between 0 and 10000', 400);
    }
    return { mode: 'selector', selector, matchIndex };
  }

  function optionSelection(body) {
    const modes = ['value', 'label', 'index'].filter((key) => body?.[key] !== undefined);
    if (modes.length !== 1) throw statusError('select-option requires exactly one of value, label, or index', 400);
    const kind = modes[0];
    if (kind === 'index') {
      const index = Number(body.index);
      if (!Number.isInteger(index) || index < 0) throw statusError('index must be a non-negative integer', 400);
      return { kind, value: index };
    }
    return { kind, value: String(body[kind]) };
  }

  async function executeDomOperation(page, input) {
    return page.webContents.executeJavaScript(`${BROWSER_DOM_OPERATION_SOURCE}(${JSON.stringify(input)})`, true);
  }

  async function pageVisualViewport(page) {
    return page.webContents.executeJavaScript(`(() => {
      const viewport = window.visualViewport;
      return viewport ? { scale: viewport.scale, offsetLeft: viewport.offsetLeft, offsetTop: viewport.offsetTop } : null;
    })()`, true).catch(() => null);
  }

  function nativePagePoint(page, point, viewport) {
    const scale = Math.max(1, Number(viewport?.scale) || 1) * (page.viewportOverride?.scale || 1);
    const bounds = page.view?.getBounds?.() || currentViewport();
    return {
      x: Math.max(0, Math.min(Math.max(0, bounds.width - 1), Math.round((point.x - (Number(viewport?.offsetLeft) || 0)) * scale))),
      y: Math.max(0, Math.min(Math.max(0, bounds.height - 1), Math.round((point.y - (Number(viewport?.offsetTop) || 0)) * scale))),
    };
  }

  function targetDefinition(page, target) {
    if (!target || target.mode === 'point') return target ? { point: target.point } : null;
    if (target.mode === 'selector') return { selector: target.selector, matchIndex: target.matchIndex };
    const parsed = parseElementRef(target.ref);
    const refs = elementReferenceState(page);
    if (!parsed || parsed.epoch !== refs.epoch) {
      throw statusError('element ref is stale after navigation; re-query elements', 409);
    }
    const stored = refs.byRef.get(target.ref);
    if (!stored) throw statusError('element ref no longer matches an element; re-query elements', 409);
    return { selector: stored.selector, matchIndex: stored.matchIndex };
  }

  function domOperationError(result, target) {
    switch (result?.code) {
      case 'invalid-selector':
        return statusError('selector is not valid CSS', 400);
      case 'not-found':
        return target?.mode === 'ref'
          ? statusError('element ref no longer matches an element; re-query elements', 409)
          : statusError('selector no longer matches an element', 409);
      case 'not-visible':
        return statusError(`element is not visible${result?.tagName ? ` (${result.tagName})` : ''}`, 409);
      case 'occluded': {
        const coveredBy = [result?.occludedBy?.tagName, result?.occludedBy?.role && `role=${result.occludedBy.role}`]
          .filter(Boolean)
          .join(' ');
        return statusError(`element is covered by another element at its click point${coveredBy ? ` (${coveredBy})` : ''}`, 409);
      }
      case 'not-editable':
        return statusError(`target is not editable${result?.tagName ? ` (${result.tagName})` : ''}`, 400);
      case 'not-select':
        return statusError(`select-option requires a native select element; found ${result?.tagName || 'element'}`, 400);
      case 'option-not-found': {
        const labels = Array.isArray(result?.options) ? result.options.map((option) => option.label).filter(Boolean).join(', ') : '';
        return statusError(`option not found${labels ? `; available options: ${labels}` : ''}`, 400);
      }
      default:
        return statusError('browser element operation failed', 500);
    }
  }

  async function resolveInteractionTarget(page, target, { editable = false, focus = false, checkOcclusion = true } = {}) {
    if (!target) return null;
    if (target.mode === 'point' && !editable && !focus) {
      return { point: clampFocusPoint(target.point, currentViewport(page)) };
    }
    const definition = targetDefinition(page, target);
    const result = await executeDomOperation(page, {
      operation: 'resolve',
      ...definition,
      viewport: currentViewport(page),
      editable,
      focus,
      checkOcclusion,
    });
    if (!result?.ok) throw domOperationError(result, target);
    return {
      point: clampFocusPoint(result.point, currentViewport(page)),
      element: result.element,
      ...(target.mode === 'ref' ? { ref: target.ref } : {}),
    };
  }

  async function queryElements(body) {
    const page = await interactionPage(body.pageId);
    const selector = typeof body.selector === 'string' ? body.selector.trim() : '';
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const role = typeof body.role === 'string' ? body.role.trim() : '';
    if (selector.length > 512) throw statusError('selector must be at most 512 characters', 400);
    if (text.length > 200) throw statusError('text must be at most 200 characters', 400);
    if (role.length > 80) throw statusError('role must be at most 80 characters', 400);
    const result = await executeDomOperation(page, {
      operation: 'query',
      selector,
      text,
      role,
      limit: elementQueryLimit(body.limit),
      viewport: currentViewport(page),
    });
    if (!result?.ok) throw domOperationError(result, { mode: 'selector' });
    const refs = elementReferenceState(page);
    const elements = (Array.isArray(result.elements) ? result.elements : []).map((description) => {
      const ref = elementRef(refs.epoch, refs.nextIndex++);
      while (refs.byRef.size >= MAX_ELEMENT_REFS_PER_PAGE) {
        refs.byRef.delete(refs.byRef.keys().next().value);
      }
      refs.byRef.set(ref, {
        selector: String(description?.selector || ''),
        matchIndex: Math.max(0, Math.trunc(Number(description?.matchIndex) || 0)),
      });
      const { matchIndex: _privateMatchIndex, ...publicDescription } = description || {};
      return {
        ref,
        ...publicDescription,
        selector: String(publicDescription.selector || '').slice(0, 200),
      };
    });
    return {
      url: page.webContents.getURL(),
      title: page.webContents.getTitle() || page.title || '',
      epoch: refs.epoch,
      total: Math.max(elements.length, Number(result.total) || 0),
      returned: elements.length,
      truncated: result.truncated === true,
      viewport: currentViewport(page),
      elements,
    };
  }

  async function inspectAt(target, addToContext, pageId) {
    const page = await interactionPage(pageId);
    const resolved = await resolveInteractionTarget(page, target, { checkOcclusion: false });
    const element = await readElementAt(page, resolved.point.x, resolved.point.y);
    if (element) addSelectedElement(page, { ...element, ...(resolved.ref ? { ref: resolved.ref } : {}) }, addToContext);
    else {
      state.selected = null;
      markChanged();
    }
    return snapshot({ includeScreenshot: false });
  }

  async function pageText(requestedMaxChars, pageId) {
    const page = await interactionPage(pageId);
    const requested = Number(requestedMaxChars);
    const maxChars = Number.isFinite(requested)
      ? Math.max(1_000, Math.min(MAX_PAGE_TEXT_CHARS, Math.round(requested)))
      : MAX_PAGE_TEXT_CHARS;
    const result = await page.webContents.executeJavaScript(`(() => {
      const raw = document.body?.innerText || document.documentElement?.innerText || '';
      const text = String(raw)
        .replace(/\\r/g, '')
        .split('\\n')
        .map((line) => line.replace(/\\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\\n');
      const maxChars = ${JSON.stringify(maxChars)};
      return { text: text.slice(0, maxChars), truncated: text.length > maxChars };
    })()`, true);
    return {
      url: page.webContents.getURL(),
      title: page.webContents.getTitle() || page.title || '',
      text: sanitizePageText(result?.text || '', maxChars),
      truncated: result?.truncated === true,
    };
  }

  async function uploadFiles(body) {
    const page = await interactionPage(body.pageId);
    const target = actionTarget(body, { required: true });
    const result = await browserDevtools.uploadFile(
      { ...body, pageId: page.id },
      String(body.__cortexDevtoolsOwner || 'renderer'),
      {
        target: target.mode === 'point' ? null : targetDefinition(page, target),
        click: () => clickAt(target, false, page.id),
      },
    );
    // Audit trail: what left the machine, and to which site.
    const files = (Array.isArray(body.files) ? body.files : []).map((file) => path.basename(String(file)));
    recordConsole(page, 'info', `Uploaded ${files.length} file(s) via ${result.via} to ${redactUrl(page.webContents.getURL())}: ${files.join(', ')}`);
    markChanged();
    return result;
  }

  async function clickAt(target, addToContext, pageId, settle) {
    const page = await interactionPage(pageId);
    const resolved = await resolveInteractionTarget(page, target);
    const point = resolved.point;
    // The visual-viewport read is independent of the element read below, so
    // overlap the two executeJavaScript round trips instead of queueing them.
    const viewportRead = pageVisualViewport(page);
    const recordedElement = state.actionRecording ? await readElementAt(page, point.x, point.y) : null;
    if (addToContext || target.mode !== 'point') {
      const element = recordedElement || await readElementAt(page, point.x, point.y);
      if (element) addSelectedElement(page, { ...element, ...(resolved.ref ? { ref: resolved.ref } : {}) }, addToContext);
    }
    page.webContents.focus();
    const inputPoint = nativePagePoint(page, point, await viewportRead);
    const clickedAt = Date.now();
    page.webContents.sendInputEvent({ type: 'mouseDown', ...inputPoint, button: 'left', clickCount: 1 });
    page.webContents.sendInputEvent({ type: 'mouseUp', ...inputPoint, button: 'left', clickCount: 1 });
    if (settle && typeof settle === 'object') {
      await delay(25);
      await waitFor(settle, page.id);
    } else {
      await settleAfterInput(page, clickedAt);
    }
    if (state.actionRecording) {
      recordActionEntry({
        type: 'click',
        timestamp: new Date().toISOString(),
        page: pageSnapshotForRecording(page),
        viewport: currentViewport(page),
        point,
        element: normalizeRecordedElement(recordedElement),
      });
    }
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function typeText(text, target, pageId) {
    if (!text) return snapshot({ includeScreenshot: false });
    const page = await interactionPage(pageId);
    if (target) await resolveInteractionTarget(page, target, { editable: true, focus: true, checkOcclusion: false });
    page.webContents.focus();
    await page.webContents.insertText(text);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function pressKey(key, target, pageId) {
    const page = await interactionPage(pageId);
    const normalized = normalizeKey(key);
    if (!normalized) throw statusError('Unsupported key', 400);
    if (target) await resolveInteractionTarget(page, target, { focus: true, checkOcclusion: false });
    page.webContents.focus();
    for (const event of keyEventsFor(normalized)) {
      page.webContents.sendInputEvent(event);
    }
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function scrollBy(deltaX, deltaY, target, pageId) {
    const page = await interactionPage(pageId);
    const resolved = target
      ? await resolveInteractionTarget(page, target, { checkOcclusion: false })
      : { point: clampFocusPoint({
        x: Math.round(currentViewport(page).width / 2),
        y: Math.round(currentViewport(page).height / 2),
      }, currentViewport(page)) };
    const point = resolved.point;
    const dx = clampDelta(deltaX);
    const dy = clampDelta(deltaY);
    if (!dx && !dy) return snapshot({ includeScreenshot: false });

    await page.webContents.executeJavaScript(`
      (() => {
        const x = ${JSON.stringify(point.x)};
        const y = ${JSON.stringify(point.y)};
        const dx = ${JSON.stringify(dx)};
        const dy = ${JSON.stringify(dy)};
        const canScroll = (el) => {
          if (!el || el === document.documentElement || el === document.body) return false;
          const style = getComputedStyle(el);
          const yScroll = /(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
          const xScroll = /(auto|scroll|overlay)/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
          return yScroll || xScroll;
        };
        let el = document.elementFromPoint(x, y);
        while (el && !canScroll(el)) el = el.parentElement;
        if (el) el.scrollBy({ left: dx, top: dy, behavior: 'instant' });
        else window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
        return true;
      })();
    `).catch(() => {
      page.webContents.sendInputEvent({ type: 'mouseWheel', x: point.x, y: point.y, deltaX: dx, deltaY: dy });
    });
    recordActionEntry({
      type: 'scroll',
      timestamp: new Date().toISOString(),
      page: pageSnapshotForRecording(page),
      viewport: currentViewport(page),
      point,
      deltaX: dx,
      deltaY: dy,
    });
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function hoverAt(target, pageId) {
    const page = await interactionPage(pageId);
    const { point } = await resolveInteractionTarget(page, target);
    const viewport = currentViewport(page);
    const prime = clampFocusPoint({ x: point.x > 0 ? point.x - 1 : point.x + 1, y: point.y }, viewport);
    const visualViewport = await pageVisualViewport(page);
    const inputPrime = nativePagePoint(page, prime, visualViewport);
    const inputPoint = nativePagePoint(page, point, visualViewport);
    page.webContents.focus();
    page.webContents.sendInputEvent({ type: 'mouseMove', ...inputPrime, movementX: 0, movementY: 0 });
    page.webContents.sendInputEvent({ type: 'mouseMove', ...inputPoint, movementX: inputPoint.x - inputPrime.x, movementY: inputPoint.y - inputPrime.y });
    await delay(250);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function selectOption(target, selection, pageId) {
    const page = await interactionPage(pageId);
    const definition = targetDefinition(page, target);
    const result = await executeDomOperation(page, {
      operation: 'select-option',
      ...definition,
      viewport: currentViewport(page),
      checkOcclusion: false,
      selection,
    });
    if (!result?.ok) throw domOperationError(result, target);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function dragBetween(fromTarget, toTarget, requestedSteps, pageId) {
    const page = await interactionPage(pageId);
    const pair = await executeDomOperation(page, {
      operation: 'resolve-pair',
      from: targetDefinition(page, fromTarget),
      to: targetDefinition(page, toTarget),
      viewport: currentViewport(page),
    });
    if (!pair?.ok) throw domOperationError(pair, pair?.endpoint === 'to' ? toTarget : fromTarget);
    const from = { point: clampFocusPoint(pair.from.point, currentViewport(page)) };
    const to = { point: clampFocusPoint(pair.to.point, currentViewport(page)) };
    const requested = Number(requestedSteps);
    const steps = Number.isFinite(requested) ? Math.max(1, Math.min(40, Math.round(requested))) : 12;
    const visualViewport = await pageVisualViewport(page);
    page.webContents.focus();
    await dispatchPageMouseEvent(page, 'mouseMoved', from.point, { button: 'none', buttons: 0 }, visualViewport);
    await delay(16);
    await dispatchPageMouseEvent(page, 'mousePressed', from.point, { button: 'left', buttons: 1, clickCount: 1 }, visualViewport);
    await delay(24);
    let previous = from.point;
    for (let step = 1; step <= steps; step += 1) {
      const progress = step / steps;
      const x = Math.round(from.point.x + ((to.point.x - from.point.x) * progress));
      const y = Math.round(from.point.y + ((to.point.y - from.point.y) * progress));
      await dispatchPageMouseEvent(page, 'mouseMoved', { x, y }, {
        button: 'left',
        buttons: 1,
        movementX: x - previous.x,
        movementY: y - previous.y,
      }, visualViewport);
      previous = { x, y };
      await delay(8);
    }
    await dispatchPageMouseEvent(page, 'mouseReleased', to.point, { button: 'left', buttons: 0, clickCount: 1 }, visualViewport);
    await delay(100);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function dispatchPageMouseEvent(page, type, point, details, visualViewport) {
    const local = clampFocusPoint(point, currentViewport(page));
    const inputPoint = nativePagePoint(page, local, visualViewport);
    if (page.webContents.debugger.isAttached()) {
      try {
        await page.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
          type,
          x: inputPoint.x,
          y: inputPoint.y,
          ...details,
        });
        return;
      } catch {}
    }
    const electronType = type === 'mousePressed' ? 'mouseDown' : type === 'mouseReleased' ? 'mouseUp' : 'mouseMove';
    page.webContents.sendInputEvent({
      type: electronType,
      x: inputPoint.x,
      y: inputPoint.y,
      ...(details.button && details.button !== 'none' ? { button: details.button } : {}),
      ...(Number.isFinite(details.clickCount) ? { clickCount: details.clickCount } : {}),
      ...(Number.isFinite(details.movementX) ? { movementX: details.movementX } : {}),
      ...(Number.isFinite(details.movementY) ? { movementY: details.movementY } : {}),
    });
  }

  function waitCondition(input) {
    const present = ['selector', 'text', 'urlContains', 'state'].filter((key) => (
      typeof input?.[key] === 'string' && input[key].trim().length > 0
    ));
    if (present.length !== 1) throw statusError('wait-for requires exactly one of selector, text, urlContains, or state', 400);
    const kind = present[0];
    const value = input[kind].trim();
    if (kind === 'selector' && value.length > 512) throw statusError('selector must be at most 512 characters', 400);
    if (kind === 'text' && value.length > 200) throw statusError('text must be at most 200 characters', 400);
    if (kind === 'urlContains' && value.length > 2000) throw statusError('urlContains must be at most 2000 characters', 400);
    if (kind === 'state' && !['load', 'network-idle'].includes(value)) {
      throw statusError('state must be load or network-idle', 400);
    }
    if (input?.absent === true && !['selector', 'text'].includes(kind)) {
      throw statusError('absent is supported only with selector or text waits', 400);
    }
    return { kind, value };
  }

  // Replaces the flat 160 ms sleep after a click. Returns once the page is
  // quiet: a click with no visible consequence costs SETTLE_MIN_MS, while one
  // that starts a navigation or a request is awaited, bounded by SETTLE_MAX_MS.
  // Only requests that began after the click count, and streaming transports
  // are ignored so a long-lived connection cannot pin the wait to the cap.
  const SETTLE_MIN_MS = 40;
  const SETTLE_MAX_MS = 300;
  async function settleAfterInput(page, since) {
    const startedAt = Date.now();
    await delay(SETTLE_MIN_MS);
    while (Date.now() - startedAt < SETTLE_MAX_MS) {
      if (page.webContents.isDestroyed()) return;
      const busy = page.webContents.isLoading() || Array.from(page.requests.values()).some((request) => (
        !request.finishedAt && !request.failedAt && request.startedAt >= since
        && !['websocket', 'eventsource'].includes(request.resourceType)
      ));
      if (!busy) return;
      await delay(20);
    }
  }

  async function waitFor(input, pageId) {
    const page = await interactionPage(pageId);
    const condition = waitCondition(input);
    const timeoutMs = waitTimeoutMs(input?.timeoutMs);
    const startedAt = Date.now();
    let idleStartedAt = null;
    // Poll quickly at first so a condition that is already true, or becomes
    // true within a frame or two, is not charged a flat 100 ms.
    let pollMs = 10;
    while (true) {
      let matched = false;
      if (condition.kind === 'urlContains') {
        matched = page.webContents.getURL().includes(condition.value);
      } else if (condition.kind === 'state' && condition.value === 'load') {
        matched = !page.webContents.isLoading();
      } else if (condition.kind === 'state') {
        const inFlight = Array.from(page.requests.values()).some((request) => !request.finishedAt && !request.failedAt);
        if (inFlight) idleStartedAt = null;
        else if (idleStartedAt === null) idleStartedAt = Date.now();
        matched = idleStartedAt !== null && Date.now() - idleStartedAt >= 500;
      } else {
        const result = await executeDomOperation(page, {
          operation: 'wait-check',
          [condition.kind]: condition.value,
          absent: input?.absent === true,
        });
        if (!result?.ok) throw domOperationError(result, { mode: 'selector' });
        matched = result.matched === true;
      }
      const waitedMs = Date.now() - startedAt;
      if (matched || waitedMs >= timeoutMs) {
        return {
          matched,
          waitedMs,
          url: page.webContents.getURL(),
          title: page.webContents.getTitle() || page.title || '',
        };
      }
      await delay(Math.min(pollMs, Math.max(1, timeoutMs - waitedMs)));
      pollMs = Math.min(100, pollMs * 2);
    }
  }

  async function activatePage(id) {
    const page = state.pages.find((item) => item.id === id && pageMatchesWorkspaceOwner(item));
    if (!page) throw statusError('Browser page not found', 404);
    state.activePageId = page.id;
    applyActiveViewBounds();
    focusPage(page);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function closePage(id) {
    const page = state.pages.find((item) => item.id === id && pageMatchesWorkspaceOwner(item));
    if (!page) throw statusError('Browser page not found', 404);
    detachPage(page);
    closePageObject(page);
    removePage(page);
    return snapshot({ includeScreenshot: false });
  }

  function handlePageCloseRequest(page) {
    if (page.webContents.isDestroyed()) return;
    // Popups, detached and extension windows own their BrowserWindow, so
    // closing it keeps today's behavior, including the OAuth close guard.
    if (page.window && !page.window.isDestroyed()) {
      page.window.close();
      return;
    }
    // Chrome lets a script close a tab only when a script opened it or the tab
    // has a single history entry; a tab the user or agent navigated stays.
    const historyLength = page.webContents.navigationHistory?.length?.() ?? 1;
    if (!page.openerTabId && historyLength > 1) {
      recordConsole(page, 'warning', 'Scripts may close only the windows that were opened by them.');
      return;
    }
    void closePage(page.id).catch((err) => {
      recordConsole(page, 'error', `Could not close page: ${err.message || String(err)}`);
    });
  }

  let appIsQuitting = false;
  app.on('before-quit', () => { appIsQuitting = true; });

  const DETACH_OPEN_ANIMATION_MS = 200;
  const DETACH_CLOSE_ANIMATION_MS = 150;

  /**
   * Tweens a window's bounds and opacity, one frame at a time.
   *
   * Electron gives a `WebContentsView` no opacity or transform, so the window
   * around it is what moves. Frames are driven by a timer rather than by the
   * platform's own animated `setBounds`, which only exists on macOS — this way
   * the gesture looks the same everywhere. Resolves as soon as the window is
   * gone so a user who closes mid-flight is never left waiting.
   */
  function animateWindow(win, { from, to, fromOpacity = 1, toOpacity = 1, durationMs }) {
    return new Promise((resolve) => {
      if (!win || win.isDestroyed()) {
        resolve();
        return;
      }
      const frames = tweenProgress(durationMs);
      let index = 0;
      const step = () => {
        if (win.isDestroyed()) {
          clearInterval(timer);
          resolve();
          return;
        }
        const progress = frames[index];
        index += 1;
        try {
          if (from && to) win.setBounds(interpolateBounds(from, to, progress));
          if (fromOpacity !== toOpacity) win.setOpacity(interpolateOpacity(fromOpacity, toOpacity, progress));
        } catch {
          // A window torn down between frames is not an error worth surfacing.
        }
        if (index >= frames.length) {
          clearInterval(timer);
          resolve();
        }
      };
      const timer = setInterval(step, 16);
      step();
    });
  }

  /** The dock's rectangle in screen coordinates, or null when it is not on screen. */
  function browserDockScreenBounds() {
    const win = getMainWindow();
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return null;
    const contentBounds = win.getContentBounds();
    // While the page is detached the dock reports itself hidden, so fall back to
    // where it last stood — that is still the spot the page belongs to.
    return dockScreenBounds(contentBounds, state.bounds)
      || dockScreenBounds(contentBounds, state.lastVisibleBounds);
  }

  /**
   * Moves a docked page out of the workspace dock and into its own OS window.
   *
   * The page keeps its `WebContentsView` — and therefore its renderer, session
   * and scroll position — so this is a move, not a reload in a second tab, in
   * both directions: the dock falls back to whatever page is left, and closing
   * the new window hands the very same live page back to the dock.
   */
  async function openPageWindow(body = {}) {
    const requestedId = typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : '';
    const page = requestedId
      ? state.pages.find((item) => item.id === requestedId)
      : activePage();
    if (!page) throw statusError('No browser page to open in a window.', 404);
    if (page.webContents.isDestroyed()) throw statusError('That browser page is gone.', 409);

    // Popups and already-detached pages own a window: raise it instead of
    // building a second one around the same view.
    if (page.window && !page.window.isDestroyed()) {
      page.window.show();
      page.window.focus();
      return snapshot({ includeScreenshot: false });
    }
    if (!page.view) throw statusError('That browser page cannot be opened in a window.', 409);

    // Captured before the page leaves the dock, so the window can grow out of
    // the rectangle the user is looking at (and later shrink back into it).
    const dockRect = browserDockScreenBounds();
    const pageWindow = new BrowserWindow({
      width: Math.max(640, state.bounds.width || 1200),
      height: Math.max(480, state.bounds.height || 820),
      title: page.webContents.getTitle() || page.title || 'Cortex Browser',
      backgroundColor: '#111111',
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });

    detachPage(page);
    page.window = pageWindow;
    page.detachedWindow = true;
    pageWindow.contentView.addChildView(page.view);

    const layoutDetachedView = () => {
      if (pageWindow.isDestroyed() || !page.view) return;
      const [width, height] = pageWindow.getContentSize();
      page.view.setBounds({ x: 0, y: 0, width, height });
      refitViewport(page);
    };
    layoutDetachedView();
    page.view.setVisible?.(true);
    pageWindow.on('resize', layoutDetachedView);
    pageWindow.on('closed', () => redockDetachedPage(page));

    const targetBounds = pageWindow.getBounds();
    pageWindow.setOpacity(0);
    if (dockRect) pageWindow.setBounds(dockRect);
    pageWindow.show();
    void animateWindow(pageWindow, {
      from: dockRect || targetBounds,
      to: targetBounds,
      fromOpacity: 0,
      toOpacity: 1,
      durationMs: DETACH_OPEN_ANIMATION_MS,
    });

    // The close button must play the reverse animation, so intercept the first
    // close and destroy the window ourselves once the page has flown home.
    pageWindow.on('close', (event) => {
      // Quitting must not wait on decoration: let the window go immediately.
      if (page.closingAnimation || appIsQuitting) return;
      page.closingAnimation = true;
      event.preventDefault();
      const home = browserDockScreenBounds();
      void animateWindow(pageWindow, {
        from: pageWindow.getBounds(),
        to: home || pageWindow.getBounds(),
        fromOpacity: 1,
        toOpacity: 0,
        durationMs: DETACH_CLOSE_ANIMATION_MS,
      }).then(() => {
        page.closingAnimation = false;
        if (!pageWindow.isDestroyed()) pageWindow.destroy();
      });
    });

    if (state.activePageId === page.id) {
      state.activePageId = activePage()?.id || null;
    }
    applyActiveViewBounds();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function goBack() {
    const page = await ensurePage();
    if (page.webContents.canGoBack()) page.webContents.goBack();
    await delay(250);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function goForward() {
    const page = await ensurePage();
    if (page.webContents.canGoForward()) page.webContents.goForward();
    await delay(250);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function reload() {
    const page = await ensurePage();
    page.webContents.reload();
    await delay(50);
    await waitForWebContentsToStopLoading(page.webContents, 5000);
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function focus() {
    const page = await ensurePage();
    focusPage(page);
    return snapshot({ includeScreenshot: false });
  }

  async function walletStatus(body = {}) {
    const page = await resolveWalletTargetPage(body, { activate: false });
    try {
      const result = await page.webContents.executeJavaScript(walletStatusExpression(), false);
      return compactObject({
        ...walletPageInfo(page),
        ...(result && typeof result === 'object' ? result : { ok: false, error: 'invalid_wallet_status_result' }),
      });
    } catch (err) {
      return compactObject({
        ok: false,
        error: 'wallet_status_failed',
        message: err?.message || String(err),
        ...walletPageInfo(page),
      });
    }
  }

  async function walletRequest(body = {}) {
    const method = normalizeWalletMethod(body?.method);
    const params = normalizeWalletParams(body?.params);
    const readOnly = WALLET_READ_METHODS.has(method);
    const requiresApproval = WALLET_APPROVAL_METHODS.has(method);
    const page = await resolveWalletTargetPage(body, { activate: requiresApproval });
    const result = await executeWalletProviderRequest(page, { method, params }, {
      userGesture: requiresApproval,
    });
    return compactObject({
      method,
      readOnly,
      requiresApproval,
      paramsCount: params.length,
      ...walletPageInfo(page),
      ...result,
    });
  }

  async function walletConnect(body = {}) {
    const params = body?.params === undefined ? [] : normalizeWalletParams(body.params);
    const page = await ensureWalletHarnessPage({ activate: true });
    const result = await executeWalletProviderRequest(page, {
      method: 'eth_requestAccounts',
      params,
    }, {
      userGesture: true,
    });
    return compactObject({
      method: 'eth_requestAccounts',
      readOnly: false,
      requiresApproval: true,
      paramsCount: params.length,
      ...walletPageInfo(page),
      ...result,
    });
  }

  async function walletResolveChain(body = {}) {
    const page = await resolveWalletTargetPage(body, { activate: false });
    const currentChainId = await readCurrentWalletChainId(page);
    const requested = body?.chain ?? body?.chainId ?? body?.network ?? currentChainId;
    const chain = normalizeWalletChain(requested);
    return compactObject({
      ok: true,
      ...walletChainResponse(chain),
      currentChainId,
      currentChainName: currentChainId ? walletChainName(currentChainId) : undefined,
      switchRequired: !!(currentChainId && chain.chainId !== currentChainId),
      ...walletPageInfo(page),
    });
  }

  async function walletResolveAsset(body = {}) {
    const page = await resolveWalletTargetPage(body, { activate: false });
    const currentChainId = await readCurrentWalletChainId(page);
    const chain = normalizeWalletChain(body?.chainId ?? body?.chain ?? body?.network ?? currentChainId);
    const asset = await resolveWalletAssetForChain({
      page,
      chain,
      currentChainId,
      assetInput: body?.asset ?? body?.symbol ?? body?.address,
    });
    return compactObject({
      ok: true,
      ...walletChainResponse(chain),
      currentChainId,
      switchRequired: !!(currentChainId && chain.chainId !== currentChainId),
      asset,
      ...walletPageInfo(page),
    });
  }

  async function walletPrepareTransfer(body = {}) {
    const page = await resolveWalletTargetPage(body, { activate: false });
    const currentChainId = await readCurrentWalletChainId(page);
    const chain = normalizeWalletChain(body?.chainId ?? body?.chain ?? body?.network ?? currentChainId);
    const switchRequired = !!(currentChainId && chain.chainId !== currentChainId);
    const warnings = [];

    const accounts = await readWalletAccounts(page);
    if (!accounts.length) {
      return {
        ok: false,
        error: 'wallet_not_connected',
        message: 'Connect MetaMask before preparing a transfer.',
        ...walletPageInfo(page),
      };
    }

    const from = body?.from
      ? normalizeEthereumAddress(body.from, { allowLowerOrUpper: true })
      : accounts[0];
    if (!accounts.some((account) => sameEthereumAddress(account, from))) {
      return {
        ok: false,
        error: 'from_account_not_connected',
        message: `The from account ${shortAddress(from)} is not connected in MetaMask.`,
        accounts,
      };
    }

    const recipient = await resolveTransferRecipient({
      page,
      rawTo: body?.to ?? body?.recipient,
      chain,
      currentChainId,
    });
    if (sameEthereumAddress(from, recipient.address)) {
      return { ok: false, error: 'self_transfer_rejected', message: 'The recipient matches the sender account.' };
    }

    const asset = await resolveWalletAssetForChain({
      page,
      chain,
      currentChainId,
      assetInput: body?.asset ?? body?.token ?? body?.symbol ?? chain.nativeSymbol,
    });
    warnings.push(...(asset.warnings || []));
    if (!asset.verified && asset.kind === 'erc20') {
      warnings.push(`Token ${asset.symbol} is not fully verified against the curated token map on ${chain.name}.`);
    }

    const amountInput = body?.amount;
    const amountBaseUnits = parseTokenUnits(amountInput, asset.decimals);
    const amountHuman = normalizeAmountText(amountInput);
    const tx = buildTransferTransaction({
      asset,
      from,
      to: recipient.address,
      amountBaseUnits,
    });

    const validation = await validatePreparedTransferOnCurrentChain({
      page,
      chain,
      currentChainId,
      from,
      recipient,
      asset,
      amountBaseUnits,
      tx,
      allowContractRecipient: body?.allowContractRecipient === true,
    });
    warnings.push(...validation.warnings);
    if (switchRequired) {
      warnings.push(`MetaMask is currently on ${walletChainName(currentChainId) || currentChainId}; submit will request a switch to ${chain.name} before sending.`);
    }

    const now = Date.now();
    const prepared = compactObject({
      id: randomUUID(),
      kind: 'asset-transfer',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + WALLET_PREPARED_TRANSFER_TTL_MS).toISOString(),
      chainId: chain.chainId,
      chainName: chain.name,
      from,
      recipient,
      asset: compactObject({
        kind: asset.kind,
        symbol: asset.symbol,
        decimals: asset.decimals,
        address: asset.address,
        verified: asset.verified === true,
        curated: asset.curated === true,
      }),
      amount: amountHuman,
      amountBaseUnits: amountBaseUnits.toString(),
      tx,
      blockSubmitReason: validation.blockSubmitReason || undefined,
    });
    prepared.digest = walletPreparedTransferDigest(prepared);
    rememberPreparedTransfer(prepared);

    const summary = transferSummary({
      chain,
      from,
      recipient,
      asset,
      amountHuman,
      validation,
      warnings,
    });

    return compactObject({
      ok: true,
      preparedId: prepared.id,
      digest: prepared.digest,
      prepared,
      tx,
      summary,
      warnings: uniqueStrings(warnings),
      chainId: chain.chainId,
      chainName: chain.name,
      currentChainId,
      switchRequired,
      asset,
      from,
      recipient,
      amountBaseUnits: amountBaseUnits.toString(),
      gasEstimate: validation.gasEstimate,
      gasCostWei: validation.gasCostWei,
      nativeBalanceWei: validation.nativeBalanceWei,
      tokenBalance: validation.tokenBalance,
      canSubmit: !validation.blockSubmitReason,
      blockSubmitReason: validation.blockSubmitReason,
      ...walletPageInfo(page),
    });
  }

  async function walletSubmitTransfer(body = {}) {
    const page = await resolveWalletTargetPage(body, { activate: true });
    const prepared = resolvePreparedTransferInput(body);
    if (!prepared) {
      throw statusError('A valid preparedId or prepared transfer from wallet-prepare-transfer is required', 400);
    }
    const autoApprove = body?.autoApprove === true || body?.autonomous === true;
    const chain = normalizeWalletChain(prepared.chainId);
    let policyCheck = null;
    if (autoApprove) {
      policyCheck = assertWalletAutoPolicyAllowsPreparedTransfer(prepared, { phase: 'pre-switch' });
    }
    const switchResult = await ensureWalletChain(page, chain, {
      autoApprove: autoApprove && policyCheck?.allowChainSwitch === true,
      autoApproveLabel: `Switch MetaMask to ${chain.name}`,
    });
    if (!switchResult.ok) return switchResult;

    const asset = prepared.asset || {};
    const amountBaseUnits = BigInt(String(prepared.amountBaseUnits || '0'));
    const recipient = prepared.recipient || {};
    const validation = await validatePreparedTransferOnCurrentChain({
      page,
      chain,
      currentChainId: chain.chainId,
      from: prepared.from,
      recipient,
      asset,
      amountBaseUnits,
      tx: prepared.tx,
      allowContractRecipient: true,
      strictAssetVerification: true,
    });
    if (validation.blockSubmitReason) {
      return {
        ok: false,
        error: 'prepared_transfer_failed_revalidation',
        message: validation.blockSubmitReason,
        warnings: validation.warnings,
      };
    }
    if (autoApprove) {
      policyCheck = assertWalletAutoPolicyAllowsPreparedTransfer(prepared, {
        phase: 'submit',
        validation,
      });
    }

    const result = await executeWalletProviderRequest(page, {
      method: 'eth_sendTransaction',
      params: [prepared.tx],
    }, {
      userGesture: true,
      autoApprove,
      autoApproveLabel: preparedAutoApprovalLabel(prepared, chain),
      approvalContext: {
        type: 'wallet-submit-transfer',
        prepared,
        preparedId: prepared.id,
        chain,
        warnings: validation.warnings,
        autoApprove,
        autoPolicyId: policyCheck?.policyId,
      },
    });
    if (!result.ok) {
      return compactObject({
        ...result,
        rejected: Number(result.code) === 4001,
        autoApproved: autoApprove === true,
        autoPolicyId: policyCheck?.policyId,
      });
    }

    return result;
  }

  async function walletTxReceipt(body = {}) {
    const txHash = normalizeTransactionHash(body?.txHash ?? body?.hash);
    const page = await resolveWalletTargetPage(body, { activate: false });
    const currentChainId = await readCurrentWalletChainId(page);
    const chain = normalizeWalletChain(body?.chainId ?? body?.chain ?? body?.network ?? currentChainId);
    if (currentChainId && currentChainId !== chain.chainId) {
      return {
        ok: false,
        error: 'wallet_on_wrong_chain',
        chainId: chain.chainId,
        currentChainId,
        switchRequired: true,
      };
    }
    const receipt = await walletProviderRead(page, 'eth_getTransactionReceipt', [txHash]).catch(() => null);
    return compactObject({
      ok: true,
      txHash,
      chainId: chain.chainId,
      chainName: chain.name,
      status: receipt ? 'mined' : 'pending',
      success: receipt?.status ? receipt.status === '0x1' : undefined,
      receipt,
      explorerUrl: transactionExplorerUrl(chain, txHash),
    });
  }

  function normalizeWalletProviderResult(result) {
    if (result && typeof result === 'object') return result;
    return { ok: true, result };
  }

  async function executeWalletProviderRequest(page, request, options = {}) {
    const userGesture = options.userGesture === true;
    const autoApprove = userGesture && options.autoApprove === true;
    const requestedAt = Date.now();
    let promise;
    try {
      promise = Promise.resolve(
        page.webContents.executeJavaScript(walletRequestExpression(request), userGesture),
      );
    } catch (err) {
      return { ok: false, error: 'wallet_request_failed', message: err?.message || String(err) };
    }

    const settle = promise.then(
      (result) => finalizeWalletApprovalResult(normalizeWalletProviderResult(result), options.approvalContext),
      (err) => ({ ok: false, error: 'wallet_request_failed', message: err?.message || String(err) }),
    );

    // Read calls resolve quickly; await them fully.
    if (!userGesture) return settle;

    // Approval calls (sign/send/switch) block on the MetaMask popup. Wait a short window
    // for a fast approval, then hand back a pollable handle instead of hanging the request.
    const approvalId = randomUUID();
    const record = {
      id: approvalId,
      method: request?.method || '',
      status: 'pending',
      result: null,
      startedAt: requestedAt,
      updatedAt: requestedAt,
      autoApprove,
      autoApproveLabel: options.autoApproveLabel,
      approvalContext: options.approvalContext,
    };
    state.walletPendingApprovals.set(approvalId, record);
    pruneWalletPendingApprovals();
    settle.then((result) => {
      record.status = 'settled';
      record.result = result;
      record.updatedAt = Date.now();
    });
    if (autoApprove) {
      void attemptWalletAutoApproval({
        approvalId,
        method: record.method,
        label: options.autoApproveLabel || record.method,
        openedAfter: requestedAt - 1000,
      }).then((result) => {
        record.autoApproveResult = result;
      }).catch((err) => {
        const result = { ok: false, error: err?.message || String(err) };
        record.autoApproveResult = result;
        recordWalletAutoApprovalEvent({
          ok: false,
          approvalId,
          method: record.method,
          label: options.autoApproveLabel,
          error: result.error,
        });
      });
    }

    const TIMEOUT = Symbol('wallet-approval-timeout');
    const raced = await Promise.race([
      settle.then((result) => ({ result })),
      new Promise((resolve) => setTimeout(() => resolve(TIMEOUT), WALLET_APPROVAL_SYNC_WAIT_MS)),
    ]);
    if (raced !== TIMEOUT) {
      state.walletPendingApprovals.delete(approvalId);
      return raced.result;
    }
    return {
      ok: false,
      pending: true,
      approvalId,
      method: record.method,
      autoApprove,
      autoApproveResult: record.autoApproveResult || undefined,
      message: 'Awaiting user approval in MetaMask. Poll {"action":"wallet-approval-status","approvalId":"' + approvalId + '"} to get the result once the user approves or rejects.',
    };
  }

  function finalizeWalletApprovalResult(result, context = {}) {
    if (context?.type !== 'wallet-submit-transfer') return result;
    if (!result?.ok) {
      return compactObject({
        ...result,
        rejected: Number(result?.code) === 4001,
        autoApproved: context.autoApprove === true,
        autoPolicyId: context.autoPolicyId,
      });
    }
    const txHash = String(result.result || '');
    if (!context.completed) {
      if (context.preparedId) state.walletPreparedTransfers.delete(context.preparedId);
      if (context.autoApprove === true) consumeWalletAutoPolicy(context.prepared);
      context.completed = true;
    }
    return compactObject({
      ok: true,
      result: txHash,
      txHash,
      chainId: context.chain?.chainId,
      chainName: context.chain?.name,
      explorerUrl: transactionExplorerUrl(context.chain, txHash),
      warnings: context.warnings,
      autoApproved: context.autoApprove === true,
      autoPolicyId: context.autoPolicyId,
    });
  }

  function pruneWalletPendingApprovals() {
    const cutoff = Date.now() - WALLET_APPROVAL_RETENTION_MS;
    for (const [id, record] of state.walletPendingApprovals) {
      if (record.status === 'settled' && record.updatedAt < cutoff) {
        state.walletPendingApprovals.delete(id);
      }
    }
  }

  function walletApprovalStatus(body = {}) {
    const approvalId = String(body?.approvalId || '').trim();
    if (!approvalId) throw statusError('approvalId is required', 400);
    const record = state.walletPendingApprovals.get(approvalId);
    if (!record) {
      return { ok: false, error: 'unknown_approval', approvalId, message: 'No pending approval with that id (it may have already been consumed or expired).' };
    }
    if (record.status !== 'settled') {
      return {
        ok: false,
        pending: true,
        approvalId,
        method: record.method,
        autoApprove: record.autoApprove === true,
        autoApproveResult: record.autoApproveResult || undefined,
        waitedMs: Date.now() - record.startedAt,
      };
    }
    state.walletPendingApprovals.delete(approvalId);
    return compactObject({
      approvalId,
      method: record.method,
      autoApprove: record.autoApprove === true,
      autoApproveResult: record.autoApproveResult || undefined,
      ...record.result,
    });
  }

  function walletAutoPolicySet(body = {}) {
    const enabled = body?.enabled !== false;
    if (!enabled) return walletAutoPolicyClear();
    const now = Date.now();
    const requestedTtl = Number(body?.ttlMs ?? body?.expiresInMs ?? body?.durationMs ?? (10 * 60 * 1000));
    const ttlMs = clampInt(requestedTtl, 30_000, WALLET_AUTO_POLICY_MAX_TTL_MS);
    const chainIds = normalizeWalletAutoChainList(body?.chains ?? body?.chainIds ?? body?.networks);
    const from = normalizeWalletAutoAddressList(body?.from ?? body?.accounts);
    const recipients = normalizeWalletAutoAddressList(body?.recipients ?? body?.to);
    const assets = normalizeWalletAutoAssetList(body?.assets ?? body?.tokens ?? body?.asset);
    const maxAmountBaseUnits = normalizeOptionalBigIntString(body?.maxAmountBaseUnits ?? body?.maxBaseUnits);
    const maxTrades = clampInt(body?.maxTrades ?? body?.tradeLimit ?? 1, 1, 100);
    const policy = compactObject({
      id: randomUUID(),
      enabled: true,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      ttlMs,
      chainIds,
      from,
      recipients,
      assets,
      maxAmountBaseUnits,
      maxTrades,
      usedTrades: 0,
      allowChainSwitch: body?.allowChainSwitch !== false,
      allowedKinds: ['asset-transfer'],
      note: typeof body?.note === 'string' ? body.note.slice(0, 500) : undefined,
    });
    state.walletAutoPolicy = policy;
    recordWalletAutoApprovalEvent({
      ok: true,
      event: 'policy-set',
      policyId: policy.id,
      summary: walletAutoPolicySummary(policy),
    });
    return walletAutoPolicyStatus();
  }

  function walletAutoPolicyStatus() {
    const policy = currentWalletAutoPolicy();
    return {
      ok: true,
      enabled: !!policy,
      policy,
      events: state.walletAutoApprovalEvents.slice(-30),
    };
  }

  function walletAutoPolicyClear() {
    const policyId = state.walletAutoPolicy?.id;
    state.walletAutoPolicy = null;
    recordWalletAutoApprovalEvent({
      ok: true,
      event: 'policy-clear',
      policyId,
    });
    return walletAutoPolicyStatus();
  }

  function currentWalletAutoPolicy() {
    const policy = state.walletAutoPolicy;
    if (!policy?.enabled) return null;
    if (Date.parse(policy.expiresAt || '') <= Date.now()) {
      state.walletAutoPolicy = null;
      recordWalletAutoApprovalEvent({ ok: false, event: 'policy-expired', policyId: policy.id });
      return null;
    }
    if (Number(policy.usedTrades || 0) >= Number(policy.maxTrades || 0)) {
      state.walletAutoPolicy = null;
      recordWalletAutoApprovalEvent({ ok: false, event: 'policy-exhausted', policyId: policy.id });
      return null;
    }
    return policy;
  }

  function assertWalletAutoPolicyAllowsPreparedTransfer(prepared, context = {}) {
    const policy = currentWalletAutoPolicy();
    if (!policy) throw statusError('Auto approval is not enabled or the active policy expired.', 403);
    const reasons = walletAutoPolicyRejectionReasons(policy, prepared, context);
    if (reasons.length) {
      recordWalletAutoApprovalEvent({
        ok: false,
        event: 'policy-rejected-transfer',
        policyId: policy.id,
        preparedId: prepared?.id,
        reasons,
      });
      throw statusError(`Auto approval policy rejected this transfer: ${reasons.join(' | ')}`, 403);
    }
    return {
      ok: true,
      policyId: policy.id,
      allowChainSwitch: policy.allowChainSwitch === true,
    };
  }

  function walletAutoPolicyRejectionReasons(policy, prepared, context = {}) {
    const reasons = [];
    if (!prepared || prepared.kind !== 'asset-transfer') reasons.push('Only prepared asset-transfer requests are eligible.');
    if (prepared?.blockSubmitReason) reasons.push(`Prepared transfer is blocked: ${prepared.blockSubmitReason}`);
    if (context.validation?.warnings?.length) reasons.push(`Revalidation warnings present: ${context.validation.warnings.join(' ')}`);
    if (Array.isArray(policy.chainIds) && policy.chainIds.length && !policy.chainIds.includes(String(prepared?.chainId || '').toLowerCase())) {
      reasons.push(`Chain ${prepared?.chainId || 'unknown'} is not allowed.`);
    }
    if (Array.isArray(policy.from) && policy.from.length && !policy.from.some((address) => sameEthereumAddress(address, prepared?.from))) {
      reasons.push(`From account ${shortAddress(prepared?.from)} is not allowed.`);
    }
    const recipientAddress = prepared?.recipient?.address;
    if (Array.isArray(policy.recipients) && policy.recipients.length && !policy.recipients.some((address) => sameEthereumAddress(address, recipientAddress))) {
      reasons.push(`Recipient ${shortAddress(recipientAddress)} is not allowed.`);
    }
    if (Array.isArray(policy.assets) && policy.assets.length && !walletAutoPolicyAllowsAsset(policy.assets, prepared?.asset)) {
      reasons.push(`Asset ${walletAutoPreparedAssetLabel(prepared)} is not allowed.`);
    }
    if (policy.maxAmountBaseUnits !== undefined) {
      try {
        if (BigInt(String(prepared?.amountBaseUnits || '0')) > BigInt(String(policy.maxAmountBaseUnits))) {
          reasons.push('Transfer amount exceeds maxAmountBaseUnits.');
        }
      } catch {
        reasons.push('Transfer amount is not a valid integer.');
      }
    }
    if (prepared?.asset?.kind === 'erc20' && prepared.asset.verified !== true) {
      reasons.push('ERC-20 asset is not verified.');
    }
    return reasons;
  }

  function consumeWalletAutoPolicy(prepared) {
    const policy = currentWalletAutoPolicy();
    if (!policy) return;
    policy.usedTrades = Number(policy.usedTrades || 0) + 1;
    policy.updatedAt = new Date().toISOString();
    recordWalletAutoApprovalEvent({
      ok: true,
      event: 'policy-consumed',
      policyId: policy.id,
      preparedId: prepared?.id,
      usedTrades: policy.usedTrades,
      maxTrades: policy.maxTrades,
    });
    if (Number(policy.usedTrades || 0) >= Number(policy.maxTrades || 0)) {
      state.walletAutoPolicy = null;
      recordWalletAutoApprovalEvent({ ok: true, event: 'policy-complete', policyId: policy.id });
    }
  }

  async function attemptWalletAutoApproval({ approvalId, method, label, openedAfter }) {
    const allowedMethods = new Set(['eth_sendTransaction', 'wallet_switchEthereumChain']);
    if (!allowedMethods.has(String(method || ''))) {
      const result = { ok: false, skipped: true, reason: `Auto approval does not support ${method}` };
      recordWalletAutoApprovalEvent({ ...result, approvalId, method, label });
      return result;
    }
    const deadline = Date.now() + WALLET_AUTO_APPROVAL_TIMEOUT_MS;
    let lastReason = 'MetaMask approval popup not found.';
    let lastResult = null;
    while (Date.now() < deadline) {
      const popup = findMetaMaskApprovalPopup({ openedAfter });
      if (popup) {
        const result = await clickMetaMaskApprovalButton(popup, method);
        lastResult = result;
        lastReason = result?.reason || result?.error || lastReason;
        if (result?.ok || result?.blocked) {
          recordWalletAutoApprovalEvent({
            ...result,
            approvalId,
            method,
            label,
            popupId: popup.id,
            popupUrl: redactUrl(popup.webContents.getURL()),
          });
          return result;
        }
      }
      await delay(WALLET_AUTO_APPROVAL_POLL_MS);
    }
    const result = compactObject({ ok: false, error: lastReason, lastResult });
    recordWalletAutoApprovalEvent({ ...result, approvalId, method, label });
    return result;
  }

  function findMetaMaskApprovalPopup(options = {}) {
    const ids = metaMaskRuntimeIds();
    const openedAfter = Number(options.openedAfter);
    const popupPages = state.pages
      .filter((page) => page?.popup && !page.webContents.isDestroyed())
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    return popupPages.find((page) => {
      if (Number.isFinite(openedAfter) && Number(page.createdAt || 0) < openedAfter) return false;
      const url = String(page.webContents.getURL() || page.pendingUrl || '');
      if (!url.startsWith('chrome-extension://')) return false;
      const match = url.match(/^chrome-extension:\/\/([^/]+)\//);
      return !!(match?.[1] && ids.has(match[1]));
    }) || null;
  }

  function metaMaskRuntimeIds() {
    const ids = new Set(['nkbihfbeogaeaoehlefnkodbefgpgknn']);
    for (const runtime of getExtensionRuntime()) {
      const name = String(runtime?.name || '').toLowerCase();
      if (name.includes('metamask')) {
        if (runtime.electronId) ids.add(runtime.electronId);
        if (runtime.folderId) ids.add(runtime.folderId);
      }
    }
    return ids;
  }

  async function clickMetaMaskApprovalButton(page, method) {
    if (!page?.webContents || page.webContents.isDestroyed()) {
      return { ok: false, error: 'MetaMask popup is not available.' };
    }
    focusPage(page);
    const expression = `(() => {
      const visible = (el) => {
        if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const bodyText = String(document.body && document.body.innerText || '');
      const hasPassword = !!document.querySelector('input[type="password"], input[name*="password" i], input[id*="password" i]');
      if (hasPassword || /\\b(unlock|password)\\b/i.test(bodyText)) {
        return { ok: false, blocked: true, reason: 'MetaMask is locked or showing a password screen.' };
      }
      const method = ${JSON.stringify(String(method || ''))};
      const patterns = method === 'wallet_switchEthereumChain'
        ? [/^switch$/i, /^switch network$/i, /^approve$/i, /^confirm$/i]
        : [/^confirm$/i, /^approve$/i];
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(visible);
      const described = buttons.map((button, index) => ({
        index,
        text: String(button.innerText || button.textContent || button.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim(),
      }));
      const candidate = described.find((item) => patterns.some((pattern) => pattern.test(item.text)));
      if (!candidate) return { ok: false, reason: 'No eligible MetaMask confirm button found.', buttons: described.slice(0, 12) };
      buttons[candidate.index].click();
      return { ok: true, clickedText: candidate.text, buttons: described.slice(0, 12) };
    })()`;
    try {
      return await page.webContents.executeJavaScript(expression, true);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function recordWalletAutoApprovalEvent(event) {
    const entry = compactObject({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      ...event,
    });
    state.walletAutoApprovalEvents.push(entry);
    if (state.walletAutoApprovalEvents.length > WALLET_AUTO_APPROVAL_MAX_EVENTS) {
      state.walletAutoApprovalEvents.splice(0, state.walletAutoApprovalEvents.length - WALLET_AUTO_APPROVAL_MAX_EVENTS);
    }
  }

  function normalizeWalletAutoChainList(value) {
    const raw = Array.isArray(value) ? value : value == null ? [] : [value];
    if (raw.some(isWalletAutoWildcard)) return [];
    return uniqueStrings(raw.map((item) => {
      try { return normalizeWalletChain(item).chainId.toLowerCase(); } catch { return ''; }
    }).filter(Boolean));
  }

  function normalizeWalletAutoAddressList(value) {
    const raw = Array.isArray(value) ? value : value == null ? [] : [value];
    if (raw.some(isWalletAutoWildcard)) return [];
    return uniqueStrings(raw.map((item) => {
      try { return normalizeEthereumAddress(item, { allowLowerOrUpper: true }).toLowerCase(); } catch { return ''; }
    }).filter(Boolean));
  }

  function normalizeWalletAutoAssetList(value) {
    const raw = Array.isArray(value) ? value : value == null ? [] : [value];
    if (raw.some(isWalletAutoWildcard)) return [];
    return uniqueStrings(raw.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean));
  }

  function isWalletAutoWildcard(value) {
    return ['*', 'all', 'any'].includes(String(value || '').trim().toLowerCase());
  }

  function normalizeOptionalBigIntString(value) {
    if (value === undefined || value === null || value === '') return undefined;
    const text = String(value).trim();
    if (!/^\d+$/.test(text)) throw statusError('maxAmountBaseUnits must be a non-negative integer string.', 400);
    return text;
  }

  function walletAutoPolicyAllowsAsset(allowedAssets, asset = {}) {
    const keys = new Set([
      String(asset.kind || '').toLowerCase(),
      String(asset.symbol || '').toLowerCase(),
      asset.address ? String(asset.address).toLowerCase() : '',
    ].filter(Boolean));
    return allowedAssets.some((item) => keys.has(String(item || '').toLowerCase()));
  }

  function walletAutoPreparedAssetLabel(prepared) {
    const asset = prepared?.asset || {};
    return asset.address ? `${asset.symbol || 'ERC20'}:${shortAddress(asset.address)}` : String(asset.symbol || asset.kind || 'unknown');
  }

  function preparedAutoApprovalLabel(prepared, chain) {
    return `Confirm ${prepared?.amount || ''} ${prepared?.asset?.symbol || ''} on ${chain?.name || prepared?.chainName || prepared?.chainId}`;
  }

  function walletAutoPolicySummary(policy) {
    if (!policy) return '';
    return [
      `expires ${policy.expiresAt}`,
      policy.chainIds?.length ? `chains=${policy.chainIds.join(',')}` : 'chains=any',
      policy.assets?.length ? `assets=${policy.assets.join(',')}` : 'assets=any',
      policy.recipients?.length ? `recipients=${policy.recipients.map(shortAddress).join(',')}` : 'recipients=any',
      `maxTrades=${policy.maxTrades}`,
      policy.maxAmountBaseUnits ? `maxAmountBaseUnits=${policy.maxAmountBaseUnits}` : '',
    ].filter(Boolean).join('; ');
  }

  async function walletProviderRead(page, method, params = []) {
    const result = await executeWalletProviderRequest(page, { method, params }, { userGesture: false });
    if (!result.ok) {
      const error = statusError(result.error || `Wallet provider ${method} failed`, 400);
      error.code = result.code;
      throw error;
    }
    return result.result;
  }

  async function readCurrentWalletChainId(page) {
    try {
      const chainId = await walletProviderRead(page, 'eth_chainId', []);
      return normalizeChainIdHex(chainId);
    } catch {
      return null;
    }
  }

  async function readWalletAccounts(page) {
    try {
      const accounts = await walletProviderRead(page, 'eth_accounts', []);
      return (Array.isArray(accounts) ? accounts : [])
        .map((account) => normalizeEthereumAddress(account, { allowLowerOrUpper: true }))
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  async function resolveWalletAssetForChain({ page, chain, currentChainId, assetInput }) {
    const parsed = parseWalletAssetInput(assetInput);
    const warnings = [];
    const nativeAliases = new Set(['', 'NATIVE', chain.nativeSymbol.toUpperCase()]);
    if (!parsed.address && nativeAliases.has(parsed.symbolKey)) {
      return {
        kind: 'native',
        symbol: chain.nativeSymbol,
        decimals: 18,
        verified: true,
        curated: true,
        warnings,
      };
    }

    const curated = resolveCuratedToken(chain.chainId, parsed);
    if (!parsed.address && !curated) {
      throw statusError(`Unknown token ${parsed.symbol || String(assetInput || '')} on ${chain.name}; provide an explicit contract address.`, 400);
    }

    const tokenAddress = normalizeEthereumAddress(parsed.address || curated.address, { allowLowerOrUpper: true });
    let onChain = null;
    if (currentChainId === chain.chainId) {
      onChain = await verifyErc20OnChain(page, tokenAddress).catch((err) => {
        warnings.push(`Could not verify token on-chain: ${err.message || String(err)}`);
        return null;
      });
    } else {
      warnings.push(`Token on-chain verification requires MetaMask to be on ${chain.name}.`);
    }

    const expectedDecimals = numberOrUndefined(curated?.decimals);
    const decimals = numberOrUndefined(onChain?.decimals) ?? expectedDecimals;
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
      throw statusError('Token decimals could not be resolved safely', 400);
    }
    const symbol = sanitizeTokenSymbol(onChain?.symbol || curated?.symbol || parsed.symbol || 'ERC20');
    const curatedAddressMatch = !!(curated && sameEthereumAddress(curated.address, tokenAddress));
    const decimalsMatch = expectedDecimals == null || expectedDecimals === decimals;
    const symbolMatch = !curated?.symbol || symbol.toUpperCase() === String(curated.symbol).toUpperCase();
    const verified = !!(onChain && curatedAddressMatch && decimalsMatch && symbolMatch);

    if (onChain && !verified) {
      warnings.push(`Token contract ${shortAddress(tokenAddress)} did not fully match the curated ${curated?.symbol || parsed.symbol || 'token'} metadata.`);
    }

    return compactObject({
      kind: 'erc20',
      address: tokenAddress,
      symbol,
      decimals,
      verified,
      curated: curatedAddressMatch,
      onChainVerified: !!onChain,
      onChainSymbol: onChain?.symbol,
      onChainDecimals: onChain?.decimals,
      warnings,
    });
  }

  async function verifyErc20OnChain(page, tokenAddress) {
    const [decimalsRaw, symbolRaw] = await Promise.all([
      walletProviderRead(page, 'eth_call', [{ to: tokenAddress, data: ERC20_DECIMALS_SELECTOR }, 'latest']),
      walletProviderRead(page, 'eth_call', [{ to: tokenAddress, data: ERC20_SYMBOL_SELECTOR }, 'latest']),
    ]);
    const decimals = decodeAbiUint(decimalsRaw);
    if (decimals < 0n || decimals > 255n) throw new Error('Invalid ERC-20 decimals response');
    return {
      decimals: Number(decimals),
      symbol: sanitizeTokenSymbol(decodeAbiString(symbolRaw) || 'ERC20'),
    };
  }

  async function resolveTransferRecipient({ page, rawTo, chain, currentChainId }) {
    const value = String(rawTo || '').trim();
    if (!value) throw statusError('Recipient address is required', 400);
    if (isEthereumAddressLike(value)) {
      const address = normalizeEthereumAddress(value, { allowLowerOrUpper: true });
      if (isZeroEthereumAddress(address)) throw statusError('Recipient cannot be the zero address', 400);
      return { input: value, address, type: 'address' };
    }

    if (/^[a-z0-9.-]+\.eth$/i.test(value)) {
      if (chain.chainId !== '0x1') {
        throw statusError('ENS recipient resolution is currently supported only on Ethereum mainnet.', 400);
      }
      if (currentChainId !== '0x1') {
        throw statusError('Switch MetaMask to Ethereum mainnet before preparing an ENS transfer.', 400);
      }
      const address = await resolveEnsName(page, value);
      if (!address || isZeroEthereumAddress(address)) throw statusError(`ENS name did not resolve: ${value}`, 400);
      return { input: value, address, name: value, type: 'ens' };
    }

    throw statusError('Recipient must be an Ethereum address or .eth ENS name', 400);
  }

  async function resolveEnsName(page, name) {
    const node = ensNamehash(name);
    const resolverRaw = await walletProviderRead(page, 'eth_call', [{
      to: ENS_REGISTRY_ADDRESS,
      data: ENS_RESOLVER_SELECTOR + node.slice(2),
    }, 'latest']);
    const resolver = addressFromAbiWord(resolverRaw);
    if (!resolver || isZeroEthereumAddress(resolver)) return null;
    const addrRaw = await walletProviderRead(page, 'eth_call', [{
      to: resolver,
      data: ENS_ADDR_SELECTOR + node.slice(2),
    }, 'latest']);
    return addressFromAbiWord(addrRaw);
  }

  function buildTransferTransaction({ asset, from, to, amountBaseUnits }) {
    const amountHex = bigIntToHexQuantity(amountBaseUnits);
    if (asset.kind === 'native') {
      return {
        from,
        to,
        value: amountHex,
      };
    }
    return {
      from,
      to: asset.address,
      value: '0x0',
      data: encodeErc20Transfer(to, amountBaseUnits),
    };
  }

  async function validatePreparedTransferOnCurrentChain({
    page,
    chain,
    currentChainId,
    from,
    recipient,
    asset,
    amountBaseUnits,
    tx,
    allowContractRecipient = false,
    strictAssetVerification = false,
  }) {
    const warnings = [];
    const result = { warnings };
    if (currentChainId !== chain.chainId) {
      warnings.push(`Balance, contract-recipient, and gas checks require MetaMask to be on ${chain.name}.`);
      return result;
    }

    if (asset.kind === 'erc20') {
      const onChain = await verifyErc20OnChain(page, asset.address).catch((err) => {
        warnings.push(`Could not re-verify token before send: ${err.message || String(err)}`);
        return null;
      });
      const symbolMismatch = asset.curated === true &&
        onChain?.symbol &&
        asset.symbol &&
        String(onChain.symbol).toUpperCase() !== String(asset.symbol).toUpperCase();
      if (strictAssetVerification && (!onChain || Number(onChain.decimals) !== Number(asset.decimals) || symbolMismatch)) {
        result.blockSubmitReason = 'Token verification failed on the target chain.';
        return result;
      }
    }

    const code = await walletProviderRead(page, 'eth_getCode', [recipient.address, 'latest']).catch(() => '0x');
    if (typeof code === 'string' && code !== '0x') {
      const message = `Recipient ${shortAddress(recipient.address)} is a contract on ${chain.name}.`;
      if (!allowContractRecipient) warnings.push(`${message} Confirm that this is intentional before submitting.`);
      else warnings.push(message);
    }

    const nativeBalance = await walletProviderRead(page, 'eth_getBalance', [from, 'latest']).catch(() => null);
    if (nativeBalance != null) {
      result.nativeBalanceWei = String(hexToBigInt(nativeBalance));
    }

    if (asset.kind === 'erc20') {
      const tokenBalanceRaw = await walletProviderRead(page, 'eth_call', [{
        to: asset.address,
        data: encodeErc20BalanceOf(from),
      }, 'latest']).catch(() => null);
      if (tokenBalanceRaw != null) {
        const tokenBalance = decodeAbiUint(tokenBalanceRaw);
        result.tokenBalance = tokenBalance.toString();
        if (tokenBalance < amountBaseUnits) {
          result.blockSubmitReason = `Insufficient ${asset.symbol} balance.`;
          warnings.push(result.blockSubmitReason);
        }
      }
    } else if (nativeBalance != null && hexToBigInt(nativeBalance) < amountBaseUnits) {
      result.blockSubmitReason = `Insufficient ${asset.symbol} balance.`;
      warnings.push(result.blockSubmitReason);
    }

    const gasEstimateRaw = await walletProviderRead(page, 'eth_estimateGas', [tx]).catch((err) => {
      warnings.push(`Gas estimate failed: ${err.message || String(err)}`);
      return null;
    });
    if (gasEstimateRaw != null) {
      const gasEstimate = hexToBigInt(gasEstimateRaw);
      result.gasEstimate = gasEstimate.toString();
      const gasPriceRaw = await walletProviderRead(page, 'eth_gasPrice', []).catch(() => null);
      if (gasPriceRaw != null) {
        const gasCost = gasEstimate * hexToBigInt(gasPriceRaw);
        result.gasCostWei = gasCost.toString();
        if (nativeBalance != null) {
          const nativeBalanceBig = hexToBigInt(nativeBalance);
          const requiredNative = asset.kind === 'native' ? amountBaseUnits + gasCost : gasCost;
          if (nativeBalanceBig < requiredNative) {
            result.blockSubmitReason = `Insufficient ${chain.nativeSymbol} for amount plus estimated gas.`;
            warnings.push(result.blockSubmitReason);
          }
        }
      }
    }

    return result;
  }

  async function ensureWalletChain(page, chain, options = {}) {
    const currentChainId = await readCurrentWalletChainId(page);
    if (currentChainId === chain.chainId) return { ok: true, chainId: chain.chainId };

    const switched = await executeWalletProviderRequest(page, {
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chain.chainId }],
    }, {
      userGesture: true,
      autoApprove: options.autoApprove === true,
      autoApproveLabel: options.autoApproveLabel || `Switch to ${chain.name}`,
    });

    if (!switched.ok && Number(switched.code) === 4902 && chain.rpcUrls?.length) {
      const added = await executeWalletProviderRequest(page, {
        method: 'wallet_addEthereumChain',
        params: [walletAddEthereumChainParams(chain)],
      }, {
        userGesture: true,
      });
      if (!added.ok) return compactObject({ ...added, rejected: Number(added.code) === 4001 });
      const retry = await executeWalletProviderRequest(page, {
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chain.chainId }],
      }, {
        userGesture: true,
      });
      if (!retry.ok) return compactObject({ ...retry, rejected: Number(retry.code) === 4001 });
    } else if (!switched.ok) {
      return compactObject({ ...switched, rejected: Number(switched.code) === 4001 });
    }

    const nextChainId = await readCurrentWalletChainId(page);
    if (nextChainId !== chain.chainId) {
      return {
        ok: false,
        error: 'wallet_chain_switch_not_confirmed',
        chainId: chain.chainId,
        currentChainId: nextChainId,
      };
    }
    return { ok: true, chainId: chain.chainId };
  }

  function walletAddEthereumChainParams(chain) {
    return compactObject({
      chainId: chain.chainId,
      chainName: chain.name,
      nativeCurrency: {
        name: chain.nativeSymbol,
        symbol: chain.nativeSymbol,
        decimals: 18,
      },
      rpcUrls: chain.rpcUrls,
      blockExplorerUrls: chain.explorerUrl ? [chain.explorerUrl] : undefined,
    });
  }

  function rememberPreparedTransfer(prepared) {
    cleanupPreparedTransfers();
    state.walletPreparedTransfers.set(prepared.id, prepared);
    const extra = state.walletPreparedTransfers.size - WALLET_MAX_PREPARED_TRANSFERS;
    if (extra > 0) {
      for (const key of state.walletPreparedTransfers.keys()) {
        state.walletPreparedTransfers.delete(key);
        if (state.walletPreparedTransfers.size <= WALLET_MAX_PREPARED_TRANSFERS) break;
      }
    }
  }

  function cleanupPreparedTransfers() {
    const now = Date.now();
    for (const [id, prepared] of state.walletPreparedTransfers.entries()) {
      if (Date.parse(prepared.expiresAt || '') <= now) state.walletPreparedTransfers.delete(id);
    }
  }

  function resolvePreparedTransferInput(body = {}) {
    cleanupPreparedTransfers();
    const id = String(body.preparedId || body.id || body?.prepared?.id || '').trim();
    if (id && state.walletPreparedTransfers.has(id)) return state.walletPreparedTransfers.get(id);
    const prepared = body?.prepared && typeof body.prepared === 'object' ? body.prepared : null;
    if (!prepared) return null;
    if (Date.parse(prepared.expiresAt || '') <= Date.now()) return null;
    if (prepared.digest !== walletPreparedTransferDigest(prepared)) return null;
    return prepared;
  }

  function walletPreparedTransferDigest(prepared) {
    return sha256Hex([
      state.walletPrepareSecret,
      stableStringify(walletPreparedDigestPayload(prepared)),
    ].join('\n'));
  }

  function transferSummary({ chain, from, recipient, asset, amountHuman, validation, warnings }) {
    const recipientText = recipient.name
      ? `${recipient.name} (${shortAddress(recipient.address)})`
      : shortAddress(recipient.address);
    const gasText = validation.gasEstimate
      ? ` Estimated gas: ${validation.gasEstimate} units.`
      : '';
    const warningText = warnings.length
      ? ` Warnings: ${uniqueStrings(warnings).join(' ')}`
      : '';
    return `Send ${amountHuman} ${asset.symbol} to ${recipientText} on ${chain.name} from ${shortAddress(from)}.${gasText}${warningText}`;
  }

  function transactionExplorerUrl(chain, txHash) {
    const hash = String(txHash || '').trim();
    if (!chain?.explorerUrl || !hash) return undefined;
    return `${chain.explorerUrl.replace(/\/+$/, '')}/tx/${hash}`;
  }

  async function resolveWalletTargetPage(body = {}, options = {}) {
    const pageId = typeof body?.pageId === 'string' ? body.pageId.trim() : '';
    if (pageId) {
      const page = state.pages.find((item) => item.id === pageId && !item.webContents.isDestroyed());
      if (!page) throw statusError('Wallet target page not found', 404);
      if (options.activate === true) focusPage(page);
      return page;
    }

    const target = String(body?.target || body?.walletTarget || 'harness').trim().toLowerCase();
    if (!target || target === 'harness') {
      return ensureWalletHarnessPage({ activate: options.activate === true });
    }
    if (target === 'active') {
      const page = await ensurePage();
      if (options.activate === true) focusPage(page);
      return page;
    }
    throw statusError('Wallet target must be "harness" or "active"', 400);
  }

  async function ensureWalletHarnessPage(options = {}) {
    const harnessUrl = walletHarnessUrl();
    let page = findWalletHarnessPage();
    if (!page) {
      const shouldActivate = options.activate === true || !state.pages.some((item) => item.view && !item.popup && !item.webContents.isDestroyed());
      page = createPage('', { active: shouldActivate });
      page.pendingUrl = harnessUrl;
      await page.webContents.loadURL(harnessUrl);
    } else if (!isWalletHarnessUrl(page.webContents.getURL())) {
      page.pendingUrl = harnessUrl;
      await page.webContents.loadURL(harnessUrl);
    }

    await waitForWebContentsToStopLoading(page.webContents, 5000);
    page.url = page.webContents.getURL();
    page.title = page.webContents.getTitle() || page.title;
    if (options.activate === true && page.view && !page.popup) {
      focusBrowserTab(page);
    } else if (options.activate === true) {
      focusPage(page);
    }
    markChanged();
    return page;
  }

  function findWalletHarnessPage() {
    return state.pages.find((page) => (
      page.view &&
      !page.popup &&
      !page.webContents.isDestroyed() &&
      isWalletHarnessUrl(page.webContents.getURL() || page.pendingUrl || '')
    )) || null;
  }

  function walletHarnessUrl() {
    const base = state.bridgeUrl || `http://${bridgeHost}:${preferredBridgePort}/api/internal-browser`;
    return new URL(WALLET_HARNESS_PATH, base).toString();
  }

  function isWalletHarnessUrl(rawUrl) {
    const url = safeUrl(rawUrl);
    const harness = safeUrl(walletHarnessUrl());
    if (!url || !harness) return false;
    return url.origin === harness.origin && normalizeWalletHarnessPath(url.pathname) === WALLET_HARNESS_PATH;
  }

  function walletPageInfo(page) {
    return {
      pageId: page?.id || undefined,
      target: page && isWalletHarnessUrl(page.webContents.getURL() || page.pendingUrl || '') ? 'harness' : 'active',
      url: page && !page.webContents.isDestroyed() ? page.webContents.getURL() : undefined,
      title: page && !page.webContents.isDestroyed() ? (page.webContents.getTitle() || page.title || '') : undefined,
    };
  }

  function normalizeWalletMethod(value) {
    const method = String(value || '').trim();
    if (!method) throw statusError('Wallet method is required', 400);
    if (!/^[A-Za-z0-9_]+$/.test(method)) throw statusError('Invalid wallet method', 400);
    if (!WALLET_ALLOWED_METHODS.has(method)) {
      throw statusError(`Unsupported wallet method: ${method}`, 400);
    }
    return method;
  }

  function normalizeWalletParams(value) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw statusError('Wallet params must be an array', 400);
    try {
      JSON.stringify(value);
    } catch {
      throw statusError('Wallet params must be JSON-serializable', 400);
    }
    return value;
  }

  function walletStatusExpression() {
    return walletProviderExpression(`
      const errors = {};
      const read = async (key, method, params) => {
        try {
          return await eth.request({ method, params: params || [] });
        } catch (e) {
          errors[key] = normalizeError(e);
          return null;
        }
      };

      const accountResult = await read('accounts', 'eth_accounts', []);
      const accounts = Array.isArray(accountResult) ? accountResult.map((item) => String(item)) : [];
      const chainIdResult = await read('chainId', 'eth_chainId', []);
      const networkVersionResult = await read('networkVersion', 'net_version', []);
      let balanceWei = null;
      if (accounts[0]) {
        const balanceResult = await read('balanceWei', 'eth_getBalance', [accounts[0], 'latest']);
        balanceWei = balanceResult == null ? null : String(balanceResult);
      }

      return clean({
        ok: true,
        hasProvider: true,
        isMetaMask: eth.isMetaMask === true,
        accounts,
        chainId: chainIdResult == null ? null : String(chainIdResult),
        networkVersion: networkVersionResult == null ? null : String(networkVersionResult),
        balanceWei,
        errors: Object.keys(errors).length ? errors : undefined,
      });
    `, `{ ok: true, hasProvider: false, accounts: [], chainId: null, networkVersion: null, balanceWei: null }`);
  }

  function walletRequestExpression(request) {
    return walletProviderExpression(`
      const request = ${safeForCdp(request)};
      try {
        const result = await eth.request(request);
        return { ok: true, result: safeValue(result) };
      } catch (e) {
        return clean({
          ok: false,
          error: String((e && e.message) || e || 'wallet_request_rejected'),
          code: e && e.code,
          data: e && e.data ? safeValue(e.data) : undefined,
        });
      }
    `);
  }

  function walletProviderExpression(body, noProviderResult = `{ ok: false, error: 'no_provider', hasProvider: false }`) {
    return `(async () => {
      const waitMs = ${JSON.stringify(WALLET_PROVIDER_WAIT_MS)};
      const clean = (value) => {
        if (!value || typeof value !== 'object') return value;
        const out = Array.isArray(value) ? [] : {};
        for (const [key, nested] of Object.entries(value)) {
          if (nested !== undefined) out[key] = nested;
        }
        return out;
      };
      const safeValue = (value) => {
        try {
          return JSON.parse(JSON.stringify(value));
        } catch {
          try { return String(value); } catch { return '[unserializable]'; }
        }
      };
      const normalizeError = (e) => clean({
        message: String((e && e.message) || e || 'wallet_error'),
        code: e && e.code,
        data: e && e.data ? safeValue(e.data) : undefined,
      });
      const pickProvider = () => {
        const eth = window.ethereum;
        if (eth && typeof eth.request === 'function') {
          if (Array.isArray(eth.providers)) {
            return eth.providers.find((provider) => provider && provider.isMetaMask && typeof provider.request === 'function')
              || eth.providers.find((provider) => provider && typeof provider.request === 'function')
              || eth;
          }
          return eth;
        }
        return null;
      };
      const waitForProvider = () => new Promise((resolve) => {
        const ready = pickProvider();
        if (ready) return resolve(ready);
        const started = Date.now();
        const timer = setInterval(() => {
          const provider = pickProvider();
          if (provider || Date.now() - started >= waitMs) {
            clearInterval(timer);
            resolve(provider || null);
          }
        }, 50);
      });
      const eth = await waitForProvider();
      if (!eth || typeof eth.request !== 'function') {
        return ${noProviderResult};
      }
      ${body}
    })()`;
  }

  async function authFallback() {
    const page = findPasskeyChallengePage() || findGoogleSignInPage() || await ensurePage();
    const challengeUrl = page.webContents.getURL();
    focusPage(page);

    if (isGooglePasskeyChallengeUrl(challengeUrl)) {
      const clicked = await clickGoogleAlternativeSignIn(page);
      await delay(clicked ? 700 : 200);
      if (!isGooglePasskeyChallengeUrl(page.webContents.getURL())) {
        markChanged();
        return snapshot({ includeScreenshot: false });
      }
    }

    if (page.webContents.canGoBack()) {
      page.webContents.goBack();
      await delay(700);
    }

    if (isGooglePasskeyChallengeUrl(page.webContents.getURL()) || !isGoogleSignInUrl(page.webContents.getURL())) {
      await page.webContents.loadURL(googleIdentifierFallbackUrl(challengeUrl));
      await delay(700);
    }

    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function startActionRecording(body = {}) {
    const page = await ensurePage();
    const now = new Date().toISOString();
    state.actionRecording = {
      id: randomUUID(),
      kind: 'action-recording',
      workspaceOwner: page.workspaceOwner || currentWorkspaceOwner() || undefined,
      startedAt: now,
      device: normalizeRecordingDevice(body.device),
      start: pageSnapshotForRecording(page),
      actions: [],
    };
    recordActionEntry({
      type: 'viewport',
      timestamp: now,
      reason: 'recording-started',
      page: pageSnapshotForRecording(page),
      viewport: currentViewport(),
      device: state.actionRecording.device,
    });
    syncRecordingMode();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function stopActionRecording() {
    const recording = state.actionRecording;
    if (!recording) return snapshot({ includeScreenshot: false });
    if (!contextItemMatchesWorkspaceOwner(recording)) return snapshot({ includeScreenshot: false });

    const page = activePage();
    const stoppedAt = new Date().toISOString();
    recordActionEntry({
      type: 'viewport',
      timestamp: stoppedAt,
      reason: 'recording-stopped',
      page: pageSnapshotForRecording(page),
      viewport: currentViewport(),
      device: recording.device,
    });

    const item = {
      id: randomUUID(),
      kind: 'action-recording',
      workspaceOwner: recording.workspaceOwner,
      createdAt: stoppedAt,
      startedAt: recording.startedAt,
      stoppedAt,
      durationMs: Math.max(0, Date.parse(stoppedAt) - Date.parse(recording.startedAt)),
      start: recording.start,
      end: pageSnapshotForRecording(page),
      device: recording.device,
      actionCount: recording.actions.length,
      actions: recording.actions.slice(-MAX_RECORDED_ACTIONS),
      summary: recordingSummary(recording),
    };

    state.actionRecording = null;
    addContextItem(item);
    syncRecordingMode();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function cancelActionRecording() {
    if (state.actionRecording && !contextItemMatchesWorkspaceOwner(state.actionRecording)) {
      return snapshot({ includeScreenshot: false });
    }
    state.actionRecording = null;
    syncRecordingMode();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function recordViewport(body = {}) {
    if (!state.actionRecording || !contextItemMatchesWorkspaceOwner(state.actionRecording)) {
      return snapshot({ includeScreenshot: false });
    }
    const page = activePage();
    state.actionRecording.device = normalizeRecordingDevice(body.device) || state.actionRecording.device;
    recordActionEntry({
      type: 'viewport',
      timestamp: new Date().toISOString(),
      reason: sanitizeDiagnosticText(body.reason || 'viewport-changed', 120),
      page: pageSnapshotForRecording(page),
      viewport: currentViewport(),
      device: state.actionRecording.device,
    });
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function saveActionRecording(body = {}) {
    const source = actionRecordingSource(body);
    if (!source) throw statusError('Action recording not found', 404);

    const savedAt = new Date().toISOString();
    const item = normalizeSavedActionRecording(source, savedAt);
    state.savedActionRecordings = [
      item,
      ...state.savedActionRecordings.filter((existing) => existing.id !== item.id),
    ].slice(0, MAX_SAVED_ACTION_RECORDINGS);
    persistSavedActionRecordings();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function removeSavedActionRecording(id) {
    state.savedActionRecordings = state.savedActionRecordings.filter((item) => item.id !== id);
    persistSavedActionRecordings();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function clearSavedActionRecordings() {
    state.savedActionRecordings = [];
    persistSavedActionRecordings();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  function actionRecordingSource(body = {}) {
    const id = String(body.id || '');
    if (id) {
      const contextItem = currentWorkspaceContextItems()
        .find((item) => item?.kind === 'action-recording' && item.id === id);
      if (contextItem) return contextItem;
      const savedItem = state.savedActionRecordings.find((item) => item.id === id);
      if (savedItem) return savedItem;
    }
    if (body.recording && typeof body.recording === 'object') return body.recording;
    return null;
  }

  function recordBrowserAction(page, payload) {
    const recording = state.actionRecording;
    if (!recording || !page || page.webContents.isDestroyed()
      || recording.workspaceOwner !== (page.workspaceOwner || undefined)) return;
    const raw = payload && typeof payload === 'object' ? payload : {};
    const type = String(raw.type || '');
    if (type === 'click') {
      recordActionEntry({
        type: 'click',
        timestamp: timestampOrNow(raw.timestamp),
        page: pageSnapshotForRecording(page, raw),
        viewport: currentViewport(),
        point: normalizeClick(raw.point || raw.click),
        element: normalizeRecordedElement(raw.element),
      });
      return;
    }

    if (type === 'scroll') {
      recordActionEntry({
        type: 'scroll',
        timestamp: timestampOrNow(raw.timestamp),
        page: pageSnapshotForRecording(page, raw),
        viewport: currentViewport(),
        point: normalizeClick(raw.point),
        deltaX: clampDelta(raw.deltaX),
        deltaY: clampDelta(raw.deltaY),
        scroll: normalizeScrollPosition(raw.scroll),
      });
    }
  }

  function recordNavigationAction(page, rawUrl, reason) {
    if (!state.actionRecording || !page || page.webContents.isDestroyed()) return;
    recordActionEntry({
      type: 'navigation',
      timestamp: new Date().toISOString(),
      reason,
      page: pageSnapshotForRecording(page, { url: rawUrl }),
      viewport: currentViewport(),
    });
  }

  function recordActionEntry(action) {
    const recording = state.actionRecording;
    if (!recording) return;

    if (action.type === 'scroll') {
      const previous = recording.actions[recording.actions.length - 1];
      if (
        previous?.type === 'scroll' &&
        previous.page?.url === action.page?.url &&
        Date.parse(action.timestamp) - Date.parse(previous.timestamp) < 800
      ) {
        previous.timestamp = action.timestamp;
        previous.deltaX = clampDelta((previous.deltaX || 0) + (action.deltaX || 0));
        previous.deltaY = clampDelta((previous.deltaY || 0) + (action.deltaY || 0));
        previous.point = action.point;
        previous.scroll = action.scroll;
        previous.viewport = action.viewport;
        return;
      }
    }

    recording.actions.push(compactObject(action));
    if (recording.actions.length > MAX_RECORDED_ACTIONS) {
      recording.actions.splice(0, recording.actions.length - MAX_RECORDED_ACTIONS);
    }
  }

  function pageSnapshotForRecording(page, fallback = {}) {
    const source = fallback && typeof fallback === 'object' ? fallback : {};
    return {
      id: page?.id || undefined,
      url: page && !page.webContents.isDestroyed() ? page.webContents.getURL() : sanitizeDiagnosticText(source.url || ''),
      title: page && !page.webContents.isDestroyed() ? (page.webContents.getTitle() || page.title || '') : sanitizeDiagnosticText(source.title || ''),
    };
  }

  function recordingSummary(recording) {
    const counts = recording.actions.reduce((acc, action) => {
      acc[action.type] = (acc[action.type] || 0) + 1;
      return acc;
    }, {});
    return [
      `${recording.actions.length} browser action${recording.actions.length === 1 ? '' : 's'} recorded`,
      counts.click ? `${counts.click} click${counts.click === 1 ? '' : 's'}` : '',
      counts.scroll ? `${counts.scroll} scroll${counts.scroll === 1 ? '' : 's'}` : '',
      counts.navigation ? `${counts.navigation} navigation${counts.navigation === 1 ? '' : 's'}` : '',
      counts.viewport ? `${counts.viewport} viewport snapshot${counts.viewport === 1 ? '' : 's'}` : '',
    ].filter(Boolean).join(', ');
  }

  function actionRecordingStatus() {
    const recording = state.actionRecording;
    if (!recording || !contextItemMatchesWorkspaceOwner(recording)) return { active: false, actionCount: 0 };
    return {
      active: true,
      id: recording.id,
      startedAt: recording.startedAt,
      actionCount: recording.actions.length,
      device: recording.device,
    };
  }

  function loadSavedActionRecordingsFromStorage() {
    if (!savedActionRecordingsPath) return [];
    try {
      const raw = fs.readFileSync(savedActionRecordingsPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item) => normalizeSavedActionRecording(item, item?.savedAt || item?.createdAt || new Date().toISOString()))
        .filter((item) => item.actions.length > 0)
        .slice(0, MAX_SAVED_ACTION_RECORDINGS);
    } catch {
      return [];
    }
  }

  function persistSavedActionRecordings() {
    if (!savedActionRecordingsPath) return;
    try {
      fs.mkdirSync(path.dirname(savedActionRecordingsPath), { recursive: true });
      fs.writeFileSync(
        savedActionRecordingsPath,
        JSON.stringify(state.savedActionRecordings.slice(0, MAX_SAVED_ACTION_RECORDINGS), null, 2),
        'utf8',
      );
    } catch (err) {
      pushConsoleEvent({
        id: randomUUID(),
        sequence: nextDiagnosticsSequence(),
        timestamp: new Date().toISOString(),
        level: 'error',
        pageId: 'internal-browser',
        pageUrl: '',
        pageTitle: '',
        text: `Could not persist browser action recordings: ${err.message || String(err)}`,
        source: 'internal',
      });
    }
  }

  function loadHistoryFromStorage() {
    if (!historyPath) return [];
    try {
      const raw = fs.readFileSync(historyPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item) => item && typeof item === 'object' && item.url)
        .slice(-MAX_HISTORY_ENTRIES);
    } catch {
      return [];
    }
  }

  function persistHistoryToStorage() {
    if (!historyPath) return;
    if (state.historyPersistTimer) return;
    state.historyPersistTimer = setTimeout(() => {
      state.historyPersistTimer = null;
      try {
        fs.mkdirSync(path.dirname(historyPath), { recursive: true });
        fs.writeFileSync(
          historyPath,
          JSON.stringify(state.historyEntries.slice(-MAX_HISTORY_ENTRIES), null, 2),
          'utf8',
        );
      } catch (err) {
        pushConsoleEvent({
          id: randomUUID(),
          sequence: nextDiagnosticsSequence(),
          timestamp: new Date().toISOString(),
          level: 'error',
          pageId: 'internal-browser',
          pageUrl: '',
          pageTitle: '',
          text: `Could not persist browser history: ${err.message || String(err)}`,
          source: 'internal',
        });
      }
    }, HISTORY_PERSIST_DEBOUNCE_MS);
  }

  function recordHistoryVisit(page) {
    if (page.popup) return;
    const url = String(page.url || '');
    if (!url.startsWith('http://') && !url.startsWith('https://')) return;
    state.historyEntries.push({
      id: randomUUID(),
      url: redactUrl(url),
      title: page.title || '',
      visitedAt: new Date().toISOString(),
    });
    if (state.historyEntries.length > MAX_HISTORY_ENTRIES) {
      state.historyEntries.splice(0, state.historyEntries.length - MAX_HISTORY_ENTRIES);
    }
    persistHistoryToStorage();
  }

  function normalizeSavedActionRecording(source, savedAt) {
    const item = source && typeof source === 'object' ? source : {};
    const actions = Array.isArray(item.actions)
      ? item.actions.filter((action) => action && typeof action === 'object').slice(-MAX_RECORDED_ACTIONS)
      : [];
    return compactObject({
      ...item,
      id: String(item.id || randomUUID()),
      kind: 'action-recording',
      createdAt: timestampOrNow(item.createdAt || savedAt),
      savedAt: timestampOrNow(savedAt),
      startedAt: timestampOrNow(item.startedAt || item.createdAt || savedAt),
      stoppedAt: timestampOrNow(item.stoppedAt || savedAt),
      durationMs: Number.isFinite(Number(item.durationMs)) ? Math.max(0, Number(item.durationMs)) : undefined,
      start: item.start,
      end: item.end,
      device: normalizeRecordingDevice(item.device),
      actionCount: actions.length,
      actions,
      summary: item.summary || recordingSummary({ actions }),
    });
  }

  function findPasskeyChallengePage() {
    return state.pages.find((page) => (
      !page.webContents.isDestroyed() && isGooglePasskeyChallengeUrl(page.webContents.getURL())
    )) || null;
  }

  function findGoogleSignInPage() {
    return state.pages.find((page) => (
      !page.webContents.isDestroyed() && isGoogleSignInUrl(page.webContents.getURL())
    )) || null;
  }

  async function clickGoogleAlternativeSignIn(page) {
    if (!page || page.webContents.isDestroyed()) return false;
    try {
      return await page.webContents.executeJavaScript(`
        (() => {
          const textFor = (element) => [
            element.innerText,
            element.textContent,
            element.getAttribute?.('aria-label'),
            element.getAttribute?.('title'),
          ].filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
          const visible = (element) => {
            const rect = element.getBoundingClientRect();
            const style = window.getComputedStyle(element);
            return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
          };
          const matches = /try another way|use another way|choose another way|more ways|other options|sign in another way/i;
          const candidates = Array.from(document.querySelectorAll('button, a, [role="button"], [tabindex]'))
            .filter((element) => element instanceof HTMLElement && visible(element));
          const target = candidates.find((element) => matches.test(textFor(element)));
          if (!target) return false;
          target.click();
          return true;
        })();
      `, true);
    } catch {
      return false;
    }
  }

  async function stop() {
    const workspaceOwner = currentWorkspaceOwner();
    if (workspaceOwner) {
      closeWorkspacePages(workspaceOwner);
      markChanged();
      return snapshot({ includeScreenshot: false });
    }
    whopPurchaseRestore.cancel();
    const federatedPopupCount = state.pages.filter((page) => page.federatedSignIn && !page.webContents.isDestroyed()).length;
    if (federatedPopupCount > 0) {
      writeClaudeLoginLog('browser_stop_closing_federated_popups', { popupCount: federatedPopupCount });
    }
    clearPostizCaptureWatcher();
    state.actionRecording = null;
    syncRecordingMode();
    closeAllPages();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  async function clearBrowserData() {
    whopPurchaseRestore.cancel();
    clearPostizCaptureWatcher();
    closeAllPages();
    state.actionRecording = null;
    state.contextItems = [];
    state.selected = null;
    state.networkEvents = [];
    state.consoleEvents = [];
    state.extensionLogEvents = new Map();
    state.extensionWorkerStatus = new Map();
    state.walletAutoPolicy = null;
    state.walletAutoApprovalEvents = [];
    state.diagnosticsSequence = 0;
    clearHistory();
    syncRecordingMode();
    await delay(80);
    await clearPersistentBrowserSession();
    markChanged();
    return snapshot({ includeScreenshot: false });
  }

  function closeAllPages() {
    const pages = [...state.pages];
    state.pages = [];
    state.activePageId = null;
    state.selected = null;
    for (const page of pages) {
      detachPage(page);
      closePageObject(page);
    }
  }

  function closeWorkspacePages(workspaceOwner) {
    const pages = state.pages.filter((page) => page.workspaceOwner === workspaceOwner);
    if (!pages.length) return;
    const removed = new Set(pages);
    state.pages = state.pages.filter((page) => !removed.has(page));
    if (pages.some((page) => page.id === state.activePageId)) {
      state.activePageId = activePage()?.id || null;
    }
    state.selected = null;
    for (const page of pages) {
      detachPage(page);
      closePageObject(page);
    }
    applyActiveViewBounds();
  }

  // Cookies Postiz issues for its own origin. `auth` is the JWT session; the
  // rest carry organization/impersonation state that is meaningless once the
  // stack's database is gone.
  const POSTIZ_SESSION_COOKIES = Object.freeze([
    'auth', 'org', 'showorg', 'impersonate', 'track', 'search', 'fbclid',
  ]);

  const POSTIZ_AUTH_COOKIE = 'auth';
  // A year, matching the expiry Postiz itself puts on the cookie.
  const POSTIZ_AUTH_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

  function postizOrigins(body) {
    const port = Number(body?.port);
    if (!Number.isInteger(port) || port <= 0 || port >= 65536) {
      throw statusError('A valid Postiz port is required', 400);
    }
    return { port, origins: [`http://localhost:${port}`, `http://127.0.0.1:${port}`] };
  }

  // Does the embedded browser already hold a Postiz session? Cortex only signs
  // in when it does not, so a session the user established themselves (a
  // different account, or a password they changed in the Postiz UI) is never
  // overwritten.
  async function postizSessionStatus(body) {
    const { origins } = postizOrigins(body);
    const browserSession = getBrowserSession();
    if (!browserSession?.cookies?.get) throw statusError('Electron browser session is not available', 500);
    for (const url of origins) {
      let cookies = [];
      try { cookies = await browserSession.cookies.get({ url, name: POSTIZ_AUTH_COOKIE }); } catch { cookies = []; }
      if (Array.isArray(cookies) && cookies.some((cookie) => String(cookie?.value || '').length > 0)) {
        return { ok: true, signedIn: true };
      }
    }
    return { ok: true, signedIn: false };
  }

  // Install the JWT Cortex got from Postiz's own login endpoint as the `auth`
  // cookie, so opening the add-on lands on the dashboard instead of the sign-up
  // screen. Postiz marks its own cookie Secure+SameSite=None (it assumes
  // HTTPS); this stack is plain http on loopback, so the cookie is written with
  // attributes that a local origin actually accepts. Only the browser's sending
  // behaviour depends on them — the backend just reads the value.
  async function postizSignIn(body) {
    const { origins } = postizOrigins(body);
    const jwt = String(body?.jwt || '').trim();
    if (!jwt) throw statusError('A Postiz session token is required', 400);
    const browserSession = getBrowserSession();
    if (!browserSession?.cookies?.set) throw statusError('Electron browser session is not available', 500);

    const status = await postizSessionStatus(body);
    if (status.signedIn) return { ok: true, applied: false, reason: 'already-signed-in' };

    const expirationDate = Math.floor((Date.now() + POSTIZ_AUTH_COOKIE_MAX_AGE_MS) / 1000);
    let applied = false;
    for (const url of origins) {
      try {
        await browserSession.cookies.set({
          url,
          name: POSTIZ_AUTH_COOKIE,
          value: jwt,
          path: '/',
          httpOnly: true,
          secure: false,
          sameSite: 'lax',
          expirationDate,
        });
        applied = true;
      } catch { /* the other origin may still take it */ }
    }
    await optionalSessionCall(() => browserSession.cookies?.flushStore?.());
    if (!applied) throw statusError('Could not write the Postiz session cookie', 500);
    return { ok: true, applied: true };
  }

  // Uninstalling Postiz destroys its database, so the embedded browser must not
  // keep serving a signed-in session for the origin the next install will reuse.
  // Scoped deliberately: cookies are removed by name (cookies are host-scoped,
  // not port-scoped, so a blanket localhost wipe would sign the user out of
  // every other local add-on), and storage is cleared for the port-scoped
  // origins only.
  async function clearPostizSiteData(body) {
    const { port, origins } = postizOrigins(body);
    const browserSession = getBrowserSession();
    if (!browserSession) throw statusError('Electron browser session is not available', 500);

    // Close live Postiz tabs first: an attached webContents can re-write the
    // cookies we are about to remove.
    for (const page of [...state.pages]) {
      if (!page.webContents || page.webContents.isDestroyed()) continue;
      let url = null;
      try { url = new URL(page.webContents.getURL()); } catch { continue; }
      const isPostiz = (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
        && url.port === String(port);
      if (isPostiz) await Promise.resolve(closePage(page.id)).catch(() => {});
    }

    let removedCookies = 0;
    for (const origin of origins) {
      for (const name of POSTIZ_SESSION_COOKIES) {
        try {
          await browserSession.cookies?.remove?.(origin, name);
          removedCookies += 1;
        } catch { /* cookie may simply not exist */ }
      }
    }

    // Storage is port-scoped, so this only touches the Postiz origins. Both the
    // current and legacy APIs are called for the same reason as in
    // clearExtensionStorage.
    const dataTypes = ['localStorage', 'indexedDB', 'serviceWorkers', 'cachestorage', 'cache', 'fileSystems'];
    const storages = ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem', 'websql'];
    await optionalSessionCall(() => browserSession.flushStorageData?.());
    await optionalSessionCall(() => browserSession.clearData?.({ origins, dataTypes }));
    for (const origin of origins) {
      await optionalSessionCall(() => browserSession.clearStorageData?.({ origin, storages }));
    }
    await optionalSessionCall(() => browserSession.cookies?.flushStore?.());
    await optionalSessionCall(() => browserSession.flushStorageData?.());
    markChanged();
    return { ok: true, origins, removedCookies };
  }

  async function clearPersistentBrowserSession() {
    if (!electronSession?.fromPartition) {
      throw statusError('Electron browser session is not available', 500);
    }
    const browserSession = electronSession.fromPartition(BROWSER_PARTITION);
    if (!browserSession?.clearData && !browserSession?.clearStorageData) {
      throw statusError('Electron browser storage is not available', 500);
    }

    await optionalSessionCall(() => browserSession.closeAllConnections?.());
    await optionalSessionCall(() => browserSession.flushStorageData?.());
    if (browserSession.clearData) await browserSession.clearData();
    else await browserSession.clearStorageData();
    await optionalSessionCall(() => browserSession.clearStorageData?.());
    await optionalSessionCall(() => browserSession.clearCache?.());
    await optionalSessionCall(() => browserSession.clearAuthCache?.());
    await optionalSessionCall(() => browserSession.clearCodeCaches?.({ urls: [] }));
    await optionalSessionCall(() => browserSession.clearHostResolverCache?.());
    await optionalSessionCall(() => browserSession.clearSharedDictionaryCache?.());
    await optionalSessionCall(() => browserSession.cookies?.flushStore?.());
    await optionalSessionCall(() => browserSession.flushStorageData?.());
  }

  async function flushPersistentBrowserSession() {
    if (!electronSession?.fromPartition) return;
    const browserSession = electronSession.fromPartition(BROWSER_PARTITION);
    await optionalSessionCall(() => browserSession.cookies?.flushStore?.());
    await optionalSessionCall(() => browserSession.flushStorageData?.());
  }

  // A page moved into its own window is no longer a dock candidate: picking it
  // would leave the dock blank and re-focus that window on every bounds update.
  function dockablePage(page) {
    return !page.background && !page.window && !page.detachedWindow;
  }

  function activePage() {
    return state.pages.find((page) => page.id === state.activePageId && pageMatchesWorkspaceOwner(page) && dockablePage(page) && page.view && !page.webContents.isDestroyed()) ||
      state.pages.find((page) => pageMatchesWorkspaceOwner(page) && dockablePage(page) && page.view && !page.webContents.isDestroyed()) ||
      state.pages.find((page) => pageMatchesWorkspaceOwner(page) && !page.background && !page.detachedWindow && !page.webContents.isDestroyed()) ||
      null;
  }

  function pageByWebContentsId(id) {
    return state.pages.find((page) => page.webContents.id === id) || null;
  }

  function removePage(page) {
    const existed = state.pages.includes(page);
    state.pages = state.pages.filter((item) => item !== page);
    if (state.activePageId === page.id) {
      state.activePageId = state.pages.find((item) => item.workspaceOwner === page.workspaceOwner
        && item.view && !item.webContents.isDestroyed())?.id
        || state.pages.find((item) => !item.workspaceOwner && item.view && !item.webContents.isDestroyed())?.id
        || null;
      applyActiveViewBounds();
    }
    if (existed) markChanged();
  }

  function applyActiveViewBounds({ promote = false } = {}) {
    const active = activePage();
    for (const page of state.pages) {
      if (page === active) continue;
      detachPage(page);
    }

    if (!active) return;
    if (active.window && !active.window.isDestroyed()) {
      active.window.show();
      active.window.focus();
      return;
    }
    if (!active.view) return;
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (!state.bounds.visible || state.bounds.width < 20 || state.bounds.height < 20) {
      if (!active.attached) {
        win.contentView.addChildView(active.view);
        active.attached = true;
      }
      active.view.setVisible?.(false);
      active.view.setBounds({
        x: -10000,
        y: -10000,
        width: VIEWPORT.width,
        height: VIEWPORT.height,
      });
      refitViewport(active);
      return;
    }

    // Voice/browser API navigation can create and attach the view while the
    // React dock is still closed. On macOS, merely moving that hidden child
    // back on-screen does not reliably promote it above the renderer surface.
    // Reattach once on hidden -> visible so the already-loaded page paints in
    // the newly opened Cortex Browser dock.
    if (active.attached && promote) {
      try {
        win.contentView.removeChildView(active.view);
      } catch {}
      active.attached = false;
    }
    if (!active.attached) {
      win.contentView.addChildView(active.view);
      active.attached = true;
    }
    active.view.setBounds({
      x: state.bounds.x,
      y: state.bounds.y,
      width: state.bounds.width,
      height: state.bounds.height,
    });
    refitViewport(active);
    active.view.setVisible?.(true);
    syncInspectMode(active);
  }

  /**
   * Returns a page from its own window to the workspace dock.
   *
   * Closing the detached window must not take the page with it: the user only
   * asked for the page to stop floating, so the same live `WebContentsView`
   * (renderer, session, scroll position) is re-attached and made the active
   * dock tab. The dock itself may be collapsed in the UI, so the renderer is
   * told to reveal it the same way an agent navigation does.
   */
  function redockDetachedPage(page) {
    if (!page) return;
    page.window = null;
    page.detachedWindow = false;
    page.attached = false;
    if (page.webContents.isDestroyed() || !page.view) {
      removePage(page);
      markChanged();
      return;
    }

    state.activePageId = page.id;
    applyActiveViewBounds({ promote: true });

    const mainWindow = getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('internal-browser:opened', {
        url: page.webContents.getURL(),
        title: page.webContents.getTitle() || page.title || '',
        activePageId: page.id,
        workspaceOwner: page.workspaceOwner || undefined,
      });
    }
    markChanged();
  }

  function detachPage(page) {
    if (!page?.attached || !page.view) return;
    const win = getMainWindow();
    try {
      win?.contentView?.removeChildView(page.view);
    } catch {}
    page.attached = false;
  }

  function syncInspectMode(page = null) {
    const payload = {
      mode: state.inspectMode ? 'inspect' : 'click',
      addToContext: state.addToContext,
    };
    const pages = page ? [page] : state.pages;
    for (const item of pages) {
      // OAuth/login navigations replace Chromium's RenderFrame before the
      // WebContents is marked destroyed. Sending IPC in that short window
      // throws "Render frame was disposed" and used to flood the dev terminal.
      // WebContents.send can emit a native error (rather than throw) while an
      // OAuth redirect is replacing the main frame. Do not send mode updates
      // until that frame has finished loading.
      if (item?.webContents && item.rendererGone !== true && !item.webContents.isDestroyed()
        && !item.webContents.isLoading()
        && !(typeof item.webContents.isLoadingMainFrame === 'function' && item.webContents.isLoadingMainFrame())) {
        try {
          item.webContents.send('internal-browser-mode', payload);
        } catch (error) {
          if (!/render frame was disposed/i.test(String(error?.message || error))) throw error;
        }
      }
    }
  }

  function syncRecordingMode(page = null) {
    const payload = {
      active: !!state.actionRecording,
      recordingId: state.actionRecording?.id || null,
    };
    const pages = page ? [page] : state.pages;
    for (const item of pages) {
      if (item?.webContents && item.rendererGone !== true && !item.webContents.isDestroyed()
        && !item.webContents.isLoading()
        && !(typeof item.webContents.isLoadingMainFrame === 'function' && item.webContents.isLoadingMainFrame())) {
        try {
          item.webContents.send('internal-browser-recording', payload);
        } catch (error) {
          if (!/render frame was disposed/i.test(String(error?.message || error))) throw error;
        }
      }
    }
  }

  function focusPage(page) {
    if (page.window && !page.window.isDestroyed()) {
      page.window.show();
      page.window.focus();
      return;
    }
    if (!page.webContents.isDestroyed()) page.webContents.focus();
  }

  function closePageObject(page) {
    page.allowClose = true;
    if (page.window && !page.window.isDestroyed()) {
      page.window.close();
      return;
    }
    if (!page.webContents.isDestroyed()) page.webContents.close();
  }

  async function snapshot({ includeScreenshot = true, includeClaudeAuthCode = false } = {}) {
    const page = activePage();
    const running = !!page && !page.webContents.isDestroyed();
    const dockedPages = state.pages.filter((item) => pageMatchesWorkspaceOwner(item) && !item.background && !item.detachedWindow && item.view && !item.webContents.isDestroyed());
    const popupPages = state.pages.filter((item) => pageMatchesWorkspaceOwner(item) && item.popup && !item.webContents.isDestroyed());
    // Opt-in only: the code is a credential and is never part of a normal snapshot.
    let claudeAuthCode;
    if (includeClaudeAuthCode) {
      for (const item of state.pages.filter((p) => pageMatchesWorkspaceOwner(p) && !p.webContents.isDestroyed())) {
        claudeAuthCode = await readClaudeAuthCodeFromPage(item.webContents) || undefined;
        if (claudeAuthCode) break;
      }
    }
    return {
      running,
      engine: 'electron-webview',
      version: state.version,
      url: running ? page.webContents.getURL() : '',
      title: running ? (page.webContents.getTitle() || page.title || '') : '',
      workspaceOwner: running ? (page.workspaceOwner || undefined) : undefined,
      viewport: currentViewport(),
      screenshot: running && includeScreenshot ? await screenshotDataUrl(page) : undefined,
      contextItems: currentWorkspaceContextItems(),
      savedActionRecordings: state.savedActionRecordings,
      selected: currentWorkspaceSelected(),
      recording: actionRecordingStatus(),
      diagnostics: diagnosticsSummary(),
      passkeys: webAuthn?.status?.() || { state: 'unavailable', reason: 'api_unavailable' },
      activePageId: running ? page.id : undefined,
      whopPurchaseRestore: whopPurchaseRestore.state(),
      federatedPopupLifecycle: state.federatedPopupLifecycle,
      claudeAuthCode,
      pages: dockedPages
        .map((item) => ({
          id: item.id,
          url: item.webContents.getURL(),
          title: item.webContents.getTitle() || item.title || '',
          active: item === page,
          epoch: item.elementRefs?.epoch ?? 1,
          workspaceOwner: item.workspaceOwner || undefined,
        })),
      popups: await Promise.all(popupPages
        .map(async (item) => ({
          id: item.id,
          url: item.webContents.getURL() || item.pendingUrl || '',
          title: item.webContents.getTitle() || item.title || 'Popup',
          active: false,
          popup: true,
          epoch: item.elementRefs?.epoch ?? 1,
          workspaceOwner: item.workspaceOwner || undefined,
          rendererGone: item.rendererGone === true,
          federatedSignIn: item.federatedSignIn === true,
          visuallyBlank: item.federatedSignIn === true
            ? await popupIsVisuallyBlank(item)
            : false,
        }))),
    };
  }

  async function popupIsVisuallyBlank(page) {
    if (!page?.webContents || page.webContents.isDestroyed() || page.rendererGone) return true;
    try {
      return await Promise.race([
        page.webContents.executeJavaScript(`(() => {
          const body = document.body;
          if (!body) return true;
          const visibleElement = Array.from(body.querySelectorAll('*')).some((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 2 && rect.height > 2 && style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0;
          });
          return !visibleElement;
        })()`, true).then((value) => value === true),
        delay(300).then(() => false),
      ]);
    } catch {
      return false;
    }
  }

  async function screenshotDataUrl(page) {
    try {
      const image = await page.webContents.capturePage();
      return `data:image/jpeg;base64,${image.toJPEG(70).toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  function currentViewport(page = activePage()) {
    if (page?.viewportOverride?.scale) {
      return { width: page.viewportOverride.width, height: page.viewportOverride.height };
    }
    if (state.bounds.width >= 20 && state.bounds.height >= 20) {
      return { width: state.bounds.width, height: state.bounds.height };
    }
    return VIEWPORT;
  }

  function addSelectedElement(page, payload, addToContext) {
    if (!payload || typeof payload !== 'object') return;
    const item = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      workspaceOwner: page.workspaceOwner || currentWorkspaceOwner() || undefined,
      url: page.webContents.getURL() || String(payload.url || ''),
      title: page.webContents.getTitle() || String(payload.title || ''),
      selector: String(payload.selector || ''),
      tagName: String(payload.tagName || 'element'),
      text: sanitizeDiagnosticText(payload.text || ''),
      attributes: sanitizeAttributes(payload.attributes),
      rect: normalizeRect(payload.rect),
      click: normalizeClick(payload.click),
      ...(typeof payload.ref === 'string' ? { ref: payload.ref } : {}),
      snippet: sanitizeDiagnosticText(payload.snippet || ''),
    };
    state.selected = item;
    if (addToContext) addContextItem(item);
    markChanged();
  }

  function addContextItem(item) {
    const ownedItem = item?.workspaceOwner || !currentWorkspaceOwner()
      ? item
      : { ...item, workspaceOwner: currentWorkspaceOwner() };
    const key = contextItemKey(ownedItem);
    state.contextItems = [
      ownedItem,
      ...state.contextItems.filter((existing) => (
        contextItemKey(existing) !== key || !contextItemMatchesWorkspaceOwner(existing)
      )),
    ].slice(0, 12);
  }

  function contextItemMatchesWorkspaceOwner(item) {
    const owner = currentWorkspaceOwner();
    return !owner || item?.workspaceOwner === owner;
  }

  function currentWorkspaceContextItems() {
    return state.contextItems.filter(contextItemMatchesWorkspaceOwner);
  }

  function currentWorkspaceSelected() {
    return state.selected && contextItemMatchesWorkspaceOwner(state.selected) ? state.selected : null;
  }

  function clearCurrentWorkspaceContext() {
    const owner = currentWorkspaceOwner();
    if (!owner) {
      state.contextItems = [];
      state.selected = null;
      return;
    }
    state.contextItems = state.contextItems.filter((item) => item?.workspaceOwner !== owner);
    if (state.selected?.workspaceOwner === owner) state.selected = null;
  }

  async function readElementAt(page, x, y) {
    const result = await executeDomOperation(page, {
      operation: 'read-at',
      x,
      y,
      viewport: currentViewport(),
    });
    return result?.ok ? result.element : null;
  }

  async function formatContextForPrompt() {
    const page = activePage();
    const sections = [];
    if (page) {
      sections.push([
        'Current internal browser page:',
        `URL: ${page.webContents.getURL() || '(blank)'}`,
        `Title: ${page.webContents.getTitle() || page.title || '(untitled)'}`,
        'Engine: Electron native webview. The visible browser in the side panel is the same browser controlled by this API.',
      ].join('\n'));
    }

    const contextItems = currentWorkspaceContextItems();
    if (contextItems.length) {
      sections.push([
        'Browser context:',
        ...contextItems.map(formatContextItemForPrompt),
      ].join('\n'));
    }

    sections.push(formatDiagnosticsForPrompt());
    return sections.filter(Boolean).join('\n\n');
  }

  function formatDiagnosticsForPrompt() {
    const consoleEvents = currentWorkspaceDiagnosticEvents(state.consoleEvents);
    const networkEvents = currentWorkspaceDiagnosticEvents(state.networkEvents);
    const warnings = consoleEvents
      .filter((entry) => /error|warning|pageerror|unhandled/i.test(entry.type))
      .slice(-8);
    const network = networkEvents.slice(-12);
    return [
      'Native webview diagnostics context:',
      `Network request memory: ${networkEvents.length} retained event(s). These entries persist across navigations until clear-network or clear-diagnostics is called.`,
      `Console memory: ${consoleEvents.length} retained event(s).`,
      network.length ? [
        'Recent network events:',
        ...network.map(formatNetworkEntryBrief),
      ].join('\n') : 'Recent network events: none recorded.',
      warnings.length ? [
        'Recent console warnings/errors:',
        ...warnings.map((entry) => `- [${entry.type}] ${entry.text}`),
      ].join('\n') : 'Recent console warnings/errors: none recorded.',
      'For live network/console inspection, call network-summary, console-summary, or diagnostics-summary on the internal browser API.',
    ].join('\n');
  }

  function getNetworkLog(options = {}) {
    const entries = filterNetworkEvents(currentWorkspaceDiagnosticEvents(state.networkEvents), options);
    const returned = entries.slice(-diagnosticLimit(options.limit));
    return {
      total: entries.length,
      returned: returned.length,
      entries: returned,
      text: formatNetworkLog(returned, entries.length),
    };
  }

  // The passive network log keeps only a short response preview, which is
  // enough to recognise a request but not to read a large JSON payload. This
  // re-reads one body on demand from Chromium so a caller that already found
  // the request it wants can work with the whole response.
  async function getNetworkBody(body) {
    const requestId = String(body.requestId || body.id || '').trim();
    if (!requestId) throw statusError('requestId is required', 400);

    const entry = currentWorkspaceDiagnosticEvents(state.networkEvents).find((item) => (
      item.requestId === requestId || item.id === requestId
    ));
    if (!entry) throw statusError(`No recorded network event for ${requestId}`, 404);

    const page = state.pages.find((item) => (
      item.id === entry.pageId && !item.webContents.isDestroyed()
    ));

    const maxBytes = networkBodyLimit(body.maxBytes);
    let text = '';
    let truncated = false;
    let source = 'preview';

    if (page?.debuggerAttached && page.webContents.debugger.isAttached()) {
      try {
        const data = await page.webContents.debugger.sendCommand('Network.getResponseBody', {
          requestId: entry.requestId,
        });
        let raw = data?.body || '';
        if (raw && data.base64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
        if (raw) {
          truncated = raw.length > maxBytes;
          text = sanitizeNetworkBody(truncated ? raw.slice(0, maxBytes) : raw);
          source = 'debugger';
        }
      } catch {
        // Chromium evicts bodies once the buffer rolls over. Fall through to
        // the preview so the caller still gets what was captured at the time.
      }
    }

    if (!text) {
      if (!entry.responseBodyPreview) {
        throw statusError(
          `Response body for ${requestId} is no longer available. Re-run the request and read it before the buffer rolls over.`,
          409,
        );
      }
      text = entry.responseBodyPreview;
      truncated = true;
    }

    return {
      requestId: entry.requestId,
      url: entry.url,
      method: entry.method,
      status: entry.status,
      resourceType: entry.resourceType,
      pageId: entry.pageId,
      source,
      truncated,
      length: text.length,
      body: text,
    };
  }

  function networkBodyLimit(value) {
    const requested = Number(value);
    if (!Number.isFinite(requested)) return DEFAULT_NETWORK_BODY_BYTES;
    return Math.max(1_000, Math.min(MAX_NETWORK_BODY_BYTES, Math.round(requested)));
  }

  // Response bodies are returned close to verbatim because the caller needs to
  // parse them. Credential-shaped values are still masked, and the newline
  // collapsing that sanitizeDiagnosticText applies is deliberately skipped so
  // the payload stays parseable.
  function sanitizeNetworkBody(value) {
    const text = typeof value === 'string' ? value : String(value ?? '');
    return text.replace(new RegExp(SENSITIVE_VALUE_RE.source, 'gi'), REDACTED);
  }

  function getConsoleLog(options = {}) {
    const entries = filterConsoleEvents(currentWorkspaceDiagnosticEvents(state.consoleEvents), options);
    const returned = entries.slice(-diagnosticLimit(options.limit));
    return {
      total: entries.length,
      returned: returned.length,
      entries: returned,
      text: formatConsoleLog(returned, entries.length),
    };
  }

  function getHistoryLog(options = {}) {
    if (typeof options.query === 'string' && options.query.trim()) {
      const entries = historySearch(options.query.trim(), diagnosticLimit(options.limit));
      return { total: entries.length, returned: entries.length, entries };
    }
    const entries = state.historyEntries.slice().reverse();
    const returned = entries.slice(0, diagnosticLimit(options.limit));
    return { total: entries.length, returned: returned.length, entries: returned };
  }

  function historyTopSites(limit = 8) {
    const byOrigin = new Map();
    for (const entry of state.historyEntries) {
      let origin;
      try {
        origin = new URL(entry.url).origin;
      } catch {
        continue;
      }
      const existing = byOrigin.get(origin);
      if (existing) {
        existing.visitCount += 1;
        if (entry.visitedAt > existing.lastVisitedAt) {
          existing.lastVisitedAt = entry.visitedAt;
          existing.url = entry.url;
          existing.title = entry.title || existing.title;
        }
      } else {
        byOrigin.set(origin, {
          origin,
          // The tile shows this visit's title, so it must open this visit's
          // page rather than the site root.
          url: entry.url,
          title: entry.title || origin,
          visitCount: 1,
          lastVisitedAt: entry.visitedAt,
        });
      }
    }
    return Array.from(byOrigin.values())
      .sort((a, b) => (b.visitCount - a.visitCount) || (b.lastVisitedAt < a.lastVisitedAt ? -1 : 1))
      .slice(0, limit);
  }

  function historySearch(query, limit = 8) {
    const needle = query.toLowerCase();
    const byUrl = new Map();
    for (const entry of state.historyEntries) {
      if (!entry.url.toLowerCase().includes(needle) && !String(entry.title || '').toLowerCase().includes(needle)) continue;
      const existing = byUrl.get(entry.url);
      if (existing) {
        existing.visitCount += 1;
        if (entry.visitedAt > existing.lastVisitedAt) {
          existing.lastVisitedAt = entry.visitedAt;
          existing.title = entry.title || existing.title;
        }
      } else {
        byUrl.set(entry.url, {
          url: entry.url,
          title: entry.title || entry.url,
          visitCount: 1,
          lastVisitedAt: entry.visitedAt,
        });
      }
    }
    return Array.from(byUrl.values())
      .sort((a, b) => (b.visitCount - a.visitCount) || (b.lastVisitedAt < a.lastVisitedAt ? -1 : 1))
      .slice(0, limit)
      .map(({ url, title }) => ({ url, title }));
  }

  function clearHistory() {
    state.historyEntries = [];
    persistHistoryToStorage();
    return { ok: true };
  }

  function getDiagnostics(options = {}) {
    const network = getNetworkLog(options);
    const console = getConsoleLog(options);
    return {
      network,
      console,
      text: [
        'Native webview diagnostics summary:',
        network.text,
        console.text,
      ].join('\n\n'),
    };
  }

  function diagnosticsSummary() {
    const networkEvents = currentWorkspaceDiagnosticEvents(state.networkEvents);
    const consoleEvents = currentWorkspaceDiagnosticEvents(state.consoleEvents);
    return {
      networkEvents: networkEvents.length,
      consoleEvents: consoleEvents.length,
    };
  }

  function diagnosticEventMatchesWorkspaceOwner(entry) {
    const owner = currentWorkspaceOwner();
    return !owner || entry?.workspaceOwner === owner;
  }

  function currentWorkspaceDiagnosticEvents(entries) {
    return entries.filter(diagnosticEventMatchesWorkspaceOwner);
  }

  function clearCurrentWorkspaceDiagnostics(entries) {
    const owner = currentWorkspaceOwner();
    return owner ? entries.filter((entry) => entry?.workspaceOwner !== owner) : [];
  }

  function markChanged() {
    state.version += 1;
  }

  function nextDiagnosticsSequence() {
    state.diagnosticsSequence += 1;
    return state.diagnosticsSequence;
  }

  function pushNetworkEvent(entry) {
    state.networkEvents.push(compactObject(entry));
    if (state.networkEvents.length > MAX_NETWORK_EVENTS) {
      state.networkEvents.splice(0, state.networkEvents.length - MAX_NETWORK_EVENTS);
    }
  }

  function pushConsoleEvent(entry) {
    if (!entry.text) return;
    const duplicate = state.consoleEvents.slice(-12).some((existing) => (
      existing.pageId === entry.pageId &&
      existing.type === entry.type &&
      existing.text === entry.text &&
      Math.abs(Date.parse(existing.timestamp) - Date.parse(entry.timestamp)) < 500
    ));
    if (duplicate) return;
    state.consoleEvents.push(compactObject(entry));
    if (state.consoleEvents.length > MAX_CONSOLE_EVENTS) {
      state.consoleEvents.splice(0, state.consoleEvents.length - MAX_CONSOLE_EVENTS);
    }
  }

  function recordConsole(page, type, text, location) {
    pushConsoleEvent({
      id: randomUUID(),
      sequence: nextDiagnosticsSequence(),
      timestamp: new Date().toISOString(),
      pageId: page.id,
      workspaceOwner: page.workspaceOwner || undefined,
      pageUrl: redactUrl(page.webContents.getURL()),
      type: normalizeConsoleType(type),
      text: sanitizeDiagnosticText(text),
      location: location?.url ? {
        url: redactUrl(location.url),
        lineNumber: numberOrUndefined(location.lineNumber),
        columnNumber: numberOrUndefined(location.columnNumber),
      } : undefined,
    });
  }

  return {
    startBridge,
    stopBridge,
    setBounds,
    setMode,
    navigate,
    extensionPartition: () => BROWSER_PARTITION,
    registerLoopbackAppRuntime,
    unregisterLoopbackAppRuntime,
    loopbackAppRuntimeUrl,
    getMetaMaskExtensionStatus,
    installMetaMaskExtension,
    enableMetaMaskExtension,
    reloadMetaMaskExtension,
    openMetaMaskInstallPage,
    openMetaMaskExtensionPopup,
    getChromeWebStoreExtensionStatus,
    installChromeWebStoreExtension,
    enableChromeWebStoreExtension,
    reloadChromeWebStoreExtension,
    openChromeWebStoreExtensionInstallPage,
    openChromeWebStoreExtensionPopup,
    // Opens `url` in the given session's browser dock (its active page, or a
    // new page owned by that session).
    navigateForWorkspace(workspaceOwner, url, settle) {
      return workspaceOwnerScope.run(normalizeWorkspaceOwner(workspaceOwner), () => navigate(url, settle));
    },
    // The page shown in that session's dock, and how CSS pixels scale to its view.
    activeViewForWorkspace(workspaceOwner) {
      return workspaceOwnerScope.run(normalizeWorkspaceOwner(workspaceOwner), () => {
        const page = activePage();
        return page ? { contents: page.webContents, scale: page.viewportOverride?.scale || 1 } : null;
      });
    },
    establishAiTraderMonitorSession,
    getAppPluginStatus,
    installBundledAppPlugin,
    openBundledAppPlugin,
    removeBundledAppPlugin,
    isAppPluginWebContents(id, webContentsId) {
      const pluginWindow = appPluginWindows.get(String(id || ''));
      return !!pluginWindow && !pluginWindow.isDestroyed() && pluginWindow.webContents.id === webContentsId;
    },
    setGoogleSetupHandler(handler) {
      googleSetupHandler = handler;
    },
    // A visible tab the Google setup drives, shaped like the BrowserWindow it
    // otherwise uses. "Hiding" is a no-op: the tab stays where the user left it.
    openGoogleSetupPage(owner) {
      return workspaceOwnerScope.run(normalizeWorkspaceOwner(owner), () => {
        const page = createPage(undefined, { workspaceOwner: currentWorkspaceOwner() });
        const contents = page.webContents;
        contents.setBackgroundThrottling?.(false);
        const tab = new EventEmitter();
        contents.once('destroyed', () => tab.emit('closed'));
        return Object.assign(tab, {
          webContents: contents,
          isDestroyed: () => contents.isDestroyed(),
          loadURL: (url) => contents.loadURL(url),
          getContentSize: () => {
            const { width, height } = page.view.getBounds();
            return [width, height];
          },
          show() {
            if (contents.isDestroyed()) return;
            state.activePageId = page.id;
            applyActiveViewBounds();
            markChanged();
            const win = getMainWindow();
            if (!win || win.isDestroyed()) return;
            if (win.isMinimized?.()) win.restore();
            win.show();
            win.focus();
            win.webContents.send('internal-browser:reveal');
            win.webContents.send('internal-browser:opened', { url: contents.getURL(), activePageId: page.id, loading: false });
          },
          hide() {},
          focus() {},
          destroy() {
            if (contents.isDestroyed()) return;
            detachPage(page);
            closePageObject(page);
            removePage(page);
            applyActiveViewBounds();
            markChanged();
          },
        });
      });
    },
    setMiniAppAgentHandler(handler) {
      miniAppAgentHandler = handler;
    },
    setAiTraderNativeHandlers(handlers) {
      const readOnly = new Set(['appStoreLifecycleFromHost', 'lifecycleBusyFromHost', 'productStatusFromHost', 'statusFromMcp', 'getConfigFromMcp']);
      aiTraderNativeHandlers = handlers && typeof handlers === 'object' ? Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [name,
        typeof handler === 'function' && !readOnly.has(name) ? (...args) => {
          if (handlers.lifecycleBusyFromHost?.()) throw statusError('AI Trader runtime is being changed.', 409);
          return handler(...args);
        } : handler,
      ])) : null;
    },
    bridgeUrl: () => state.bridgeUrl,
    webConversationToken: () => webConversationBridgeToken,
    aiTraderToken: () => aiTraderBridgeToken,
    aiTraderLegacyInferenceToken: () => aiTraderLegacyInferenceToken,
    sessionWorkspaceOwnerForWebContents(webContentsId) {
      if (!Number.isInteger(webContentsId) || webContentsId <= 0) return null;
      const page = state.pages.find((candidate) => (
        candidate.workspaceOwner
        && candidate.webContents?.id === webContentsId
        && !candidate.webContents.isDestroyed()
      ));
      return page?.workspaceOwner || null;
    },
  };
}

function readJsonBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (Buffer.byteLength(raw) > maxBytes) {
        reject(statusError('Request body too large', 413));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(statusError('Invalid JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

function writeJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(text);
}

function writeHtml(res, status, body) {
  const text = String(body || '');
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

function normalizeLoopbackAppId(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(normalized)) {
    throw statusError('Invalid loopback app id', 400);
  }
  return normalized;
}

function normalizeLoopbackAppAssetPath(value) {
  const normalized = String(value || '').replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (
    !normalized
    || normalized.length > 512
    || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.startsWith('.'))
  ) {
    throw statusError('Invalid loopback app asset path', 400);
  }
  return segments.join('/');
}

function writeLoopbackAppError(res, status, message) {
  const body = JSON.stringify({ error: String(message || 'Loopback app request failed') });
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function isWalletHarnessRequestPath(pathname) {
  return normalizeWalletHarnessPath(pathname) === WALLET_HARNESS_PATH;
}

function normalizeWalletHarnessPath(pathname) {
  const value = String(pathname || '/');
  const normalized = value.replace(/\/+$/, '');
  return normalized || '/';
}

function walletHarnessHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Cortex Wallet Harness</title>
  <style>
    :root { color-scheme: light dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f7f9; color: #15171a; }
    main { width: min(560px, calc(100vw - 32px)); border: 1px solid #d9dee7; border-radius: 8px; padding: 24px; background: #fff; box-shadow: 0 18px 50px rgba(15, 23, 42, 0.08); }
    h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.2; }
    p { margin: 0 0 18px; color: #555f6f; line-height: 1.5; }
    dl { display: grid; grid-template-columns: 120px 1fr; gap: 8px 12px; margin: 18px 0; }
    dt { color: #667085; }
    dd { margin: 0; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    button { appearance: none; border: 0; border-radius: 6px; padding: 10px 14px; background: #15171a; color: #fff; font-weight: 600; cursor: pointer; }
    button:disabled { cursor: default; opacity: 0.55; }
    .error { color: #b42318; }
    @media (prefers-color-scheme: dark) {
      body { background: #101214; color: #f3f4f6; }
      main { background: #191c20; border-color: #30363d; box-shadow: none; }
      p, dt { color: #aeb6c2; }
      button { background: #f3f4f6; color: #15171a; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Cortex Wallet Harness</h1>
    <p>This stable local page lets Cortex request MetaMask connection and signatures for this origin. MetaMask still requires approval for connection, signing, chain changes, and transactions unless a bounded Cortex prepared-transfer auto policy applies.</p>
    <button id="connect" type="button">Connect MetaMask</button>
    <dl>
      <dt>Provider</dt><dd id="provider">checking</dd>
      <dt>Accounts</dt><dd id="accounts">none</dd>
      <dt>Chain</dt><dd id="chain">unknown</dd>
      <dt>Status</dt><dd id="status">idle</dd>
    </dl>
  </main>
  <script>
    (() => {
      const connect = document.getElementById('connect');
      const provider = document.getElementById('provider');
      const accounts = document.getElementById('accounts');
      const chain = document.getElementById('chain');
      const status = document.getElementById('status');
      const setStatus = (text, error) => {
        status.textContent = text;
        status.className = error ? 'error' : '';
      };
      const ethereum = () => window.ethereum && typeof window.ethereum.request === 'function' ? window.ethereum : null;
      async function refresh() {
        const eth = ethereum();
        provider.textContent = eth ? (eth.isMetaMask ? 'MetaMask' : 'Injected wallet') : 'not found';
        connect.disabled = !eth;
        if (!eth) {
          accounts.textContent = 'none';
          chain.textContent = 'unknown';
          setStatus('Install or enable MetaMask in the internal browser.', true);
          return;
        }
        try {
          const nextAccounts = await eth.request({ method: 'eth_accounts', params: [] });
          const nextChain = await eth.request({ method: 'eth_chainId', params: [] });
          accounts.textContent = Array.isArray(nextAccounts) && nextAccounts.length ? nextAccounts.join(', ') : 'not connected';
          chain.textContent = nextChain || 'unknown';
          setStatus('ready', false);
        } catch (err) {
          setStatus((err && err.message) || String(err), true);
        }
      }
      connect.addEventListener('click', async () => {
        const eth = ethereum();
        if (!eth) return refresh();
        connect.disabled = true;
        setStatus('waiting for MetaMask approval', false);
        try {
          await eth.request({ method: 'eth_requestAccounts', params: [] });
          await refresh();
        } catch (err) {
          setStatus((err && err.message) || String(err), true);
        } finally {
          connect.disabled = !ethereum();
        }
      });
      window.addEventListener('ethereum#initialized', refresh, { once: true });
      setTimeout(refresh, 250);
      setTimeout(refresh, 1000);
      refresh();
    })();
  </script>
</body>
</html>`;
}

function buildWalletChainAliases(chains) {
  const aliases = new Map();
  for (const chain of Object.values(chains || {})) {
    aliases.set(normalizeWalletChainAlias(chain.chainId), chain.chainId);
    aliases.set(normalizeWalletChainAlias(chain.name), chain.chainId);
    const nativeAlias = normalizeWalletChainAlias(chain.nativeSymbol);
    if (nativeAlias && !aliases.has(nativeAlias)) aliases.set(nativeAlias, chain.chainId);
    for (const alias of chain.aliases || []) {
      aliases.set(normalizeWalletChainAlias(alias), chain.chainId);
    }
  }
  return aliases;
}

function normalizeWalletChainAlias(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function normalizeWalletChain(value) {
  const chainId = normalizeChainIdMaybeAlias(value);
  if (!chainId) throw statusError('Wallet chain is required', 400);
  const known = WALLET_CHAINS[chainId];
  return {
    chainId,
    name: known?.name || `Chain ${chainId}`,
    nativeSymbol: known?.nativeSymbol || 'ETH',
    explorerUrl: known?.explorerUrl,
    rpcUrls: known?.rpcUrls,
    known: !!known,
  };
}

function normalizeChainIdMaybeAlias(value) {
  if (value && typeof value === 'object' && typeof value.chainId !== 'undefined') {
    return normalizeChainIdMaybeAlias(value.chainId);
  }
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^0x[0-9a-f]+$/i.test(raw)) return normalizeChainIdHex(raw);
  if (/^\d+$/.test(raw)) return `0x${BigInt(raw).toString(16)}`;
  const alias = WALLET_CHAIN_ALIASES.get(normalizeWalletChainAlias(raw));
  return alias ? normalizeChainIdHex(alias) : null;
}

function normalizeChainIdHex(value) {
  const raw = String(value || '').trim();
  if (!/^0x[0-9a-f]+$/i.test(raw)) throw statusError(`Invalid chain id: ${raw}`, 400);
  return `0x${BigInt(raw).toString(16)}`;
}

function walletChainName(chainId) {
  if (!chainId) return undefined;
  return WALLET_CHAINS[normalizeChainIdHex(chainId)]?.name;
}

function walletChainResponse(chain) {
  return {
    chainId: chain.chainId,
    chainName: chain.name,
    nativeSymbol: chain.nativeSymbol,
    known: chain.known,
    explorerUrl: chain.explorerUrl,
  };
}

function parseWalletAssetInput(value) {
  if (value && typeof value === 'object') {
    const address = typeof value.address === 'string' ? value.address : '';
    const symbol = typeof value.symbol === 'string'
      ? value.symbol
      : (typeof value.asset === 'string' ? value.asset : '');
    return {
      address: address || (isEthereumAddressLike(symbol) ? symbol : ''),
      symbol: isEthereumAddressLike(symbol) ? '' : sanitizeTokenSymbol(symbol),
      symbolKey: sanitizeTokenSymbol(isEthereumAddressLike(symbol) ? '' : symbol).toUpperCase(),
    };
  }
  const text = String(value || '').trim();
  return {
    address: isEthereumAddressLike(text) ? text : '',
    symbol: isEthereumAddressLike(text) ? '' : sanitizeTokenSymbol(text),
    symbolKey: sanitizeTokenSymbol(isEthereumAddressLike(text) ? '' : text).toUpperCase(),
  };
}

function resolveCuratedToken(chainId, parsed) {
  const tokens = WALLET_CURATED_TOKENS[chainId] || {};
  if (parsed.address) {
    return Object.values(tokens).find((token) => sameEthereumAddress(token.address, parsed.address)) || null;
  }
  return tokens[parsed.symbolKey] || null;
}

function sanitizeTokenSymbol(value) {
  return String(value || '').trim().replace(/\s+/g, '').slice(0, 24) || 'ERC20';
}

function normalizeAmountText(value) {
  const text = String(value ?? '').trim();
  if (!text || /e/i.test(text) || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
    throw statusError('Amount must be a positive decimal string without exponent notation', 400);
  }
  if (/^0+(?:\.0+)?$/.test(text)) throw statusError('Amount must be greater than zero', 400);
  return text;
}

function parseTokenUnits(value, decimals) {
  const text = normalizeAmountText(value);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw statusError('Invalid token decimals', 400);
  }
  const [wholeRaw, fractionRaw = ''] = text.split('.');
  if (fractionRaw.length > decimals) {
    throw statusError(`Amount has more precision than the token supports (${decimals} decimals)`, 400);
  }
  const whole = wholeRaw.replace(/^0+(?=\d)/, '') || '0';
  const fraction = fractionRaw.padEnd(decimals, '0');
  const units = BigInt(`${whole}${fraction}`.replace(/^0+(?=\d)/, '') || '0');
  if (units <= 0n) throw statusError('Amount must be greater than zero', 400);
  return units;
}

function formatTokenUnits(units, decimals) {
  const value = BigInt(units);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = String(value % scale).padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function isEthereumAddressLike(value) {
  return /^0x[0-9a-fA-F]{40}$/.test(String(value || '').trim());
}

function normalizeEthereumAddress(value, options = {}) {
  const address = String(value || '').trim();
  if (!isEthereumAddressLike(address)) throw statusError(`Invalid Ethereum address: ${address || '(empty)'}`, 400);
  const body = address.slice(2);
  const allLower = body === body.toLowerCase();
  const allUpper = body === body.toUpperCase();
  const checksum = toChecksumAddress(address);
  if (!options.allowLowerOrUpper && (allLower || allUpper)) return checksum;
  if (!allLower && !allUpper && checksum !== address) {
    throw statusError(`Invalid EIP-55 checksum for address: ${address}`, 400);
  }
  return checksum;
}

function sameEthereumAddress(a, b) {
  if (!isEthereumAddressLike(a) || !isEthereumAddressLike(b)) return false;
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function isZeroEthereumAddress(address) {
  return sameEthereumAddress(address, ZERO_ADDRESS);
}

function toChecksumAddress(value) {
  const lower = String(value || '').trim().toLowerCase().replace(/^0x/, '');
  const hash = keccakHex(lower);
  let out = '0x';
  for (let i = 0; i < lower.length; i++) {
    out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

function keccakHex(text) {
  return Buffer.from(keccak_256(utf8ToBytes(String(text)))).toString('hex');
}

function keccakBytes(bytes) {
  return Buffer.from(keccak_256(bytes));
}

function encodeErc20Transfer(to, amount) {
  return ERC20_TRANSFER_SELECTOR
    + encodeAbiAddress(to)
    + encodeAbiUint(amount);
}

function encodeErc20BalanceOf(address) {
  return ERC20_BALANCE_OF_SELECTOR + encodeAbiAddress(address);
}

function encodeAbiAddress(address) {
  const normalized = normalizeEthereumAddress(address, { allowLowerOrUpper: true }).slice(2).toLowerCase();
  return normalized.padStart(64, '0');
}

function encodeAbiUint(value) {
  const bigint = BigInt(value);
  if (bigint < 0n) throw statusError('Cannot ABI-encode a negative integer', 400);
  const hex = bigint.toString(16);
  if (hex.length > 64) throw statusError('Integer is too large to ABI-encode', 400);
  return hex.padStart(64, '0');
}

function decodeAbiUint(value) {
  const hex = normalizeHexData(value).slice(2);
  if (!hex) return 0n;
  return BigInt(`0x${hex.slice(0, 64).padStart(1, '0')}`);
}

function decodeAbiString(value) {
  const hex = normalizeHexData(value).slice(2);
  if (!hex) return '';
  try {
    if (hex.length >= 128) {
      const offset = Number(BigInt(`0x${hex.slice(0, 64)}`));
      const lengthStart = offset * 2;
      const length = Number(BigInt(`0x${hex.slice(lengthStart, lengthStart + 64)}`));
      const dataStart = lengthStart + 64;
      return Buffer.from(hex.slice(dataStart, dataStart + length * 2), 'hex').toString('utf8').replace(/\0+$/, '');
    }
    return Buffer.from(hex.slice(0, 64).replace(/(?:00)+$/, ''), 'hex').toString('utf8').replace(/\0+$/, '');
  } catch {
    return '';
  }
}

function addressFromAbiWord(value) {
  const hex = normalizeHexData(value).slice(2).padStart(64, '0');
  if (hex.length < 40) return null;
  const address = `0x${hex.slice(-40)}`;
  if (isZeroEthereumAddress(address)) return null;
  return normalizeEthereumAddress(address, { allowLowerOrUpper: true });
}

function ensNamehash(name) {
  const normalized = String(name || '').trim().toLowerCase();
  if (!normalized) throw statusError('ENS name is required', 400);
  let node = Buffer.alloc(32);
  const labels = normalized.split('.').filter(Boolean);
  for (let i = labels.length - 1; i >= 0; i--) {
    node = keccakBytes(Buffer.concat([node, keccakBytes(utf8ToBytes(labels[i]))]));
  }
  return `0x${node.toString('hex')}`;
}

function normalizeHexData(value) {
  const hex = String(value || '0x').trim();
  if (!/^0x[0-9a-fA-F]*$/.test(hex)) throw statusError('Invalid hex data', 400);
  return hex.length % 2 === 0 ? hex.toLowerCase() : `0x0${hex.slice(2).toLowerCase()}`;
}

function hexToBigInt(value) {
  const hex = normalizeHexData(value);
  return BigInt(hex === '0x' ? '0x0' : hex);
}

function bigIntToHexQuantity(value) {
  const bigint = BigInt(value);
  if (bigint < 0n) throw statusError('Negative quantities are not supported', 400);
  return `0x${bigint.toString(16)}`;
}

function normalizeTransactionHash(value) {
  const hash = String(value || '').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw statusError('Invalid transaction hash', 400);
  return hash.toLowerCase();
}

function walletPreparedDigestPayload(prepared) {
  return {
    id: prepared.id,
    kind: prepared.kind,
    createdAt: prepared.createdAt,
    expiresAt: prepared.expiresAt,
    chainId: prepared.chainId,
    from: prepared.from,
    recipient: prepared.recipient,
    asset: prepared.asset,
    amount: prepared.amount,
    amountBaseUnits: prepared.amountBaseUnits,
    tx: prepared.tx,
    blockSubmitReason: prepared.blockSubmitReason,
  };
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(typeof value === 'bigint' ? value.toString() : value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter(Boolean).map(String))];
}

function shortAddress(address) {
  const value = String(address || '');
  return value.length > 12 ? `${value.slice(0, 6)}...${value.slice(-4)}` : value;
}

function normalizeUrl(raw) {
  const value = String(raw || DEFAULT_URL).trim();
  if (!value) return DEFAULT_URL;
  if (value.startsWith('chrome-extension://')) return value;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(value)) return `https://${value}`;
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}

function normalizePageUrl(raw) {
  const value = String(raw || 'about:blank').trim();
  if (value.startsWith('chrome-extension://')) return value;
  return normalizeUrl(value);
}

function safeUrl(raw) {
  try {
    return new URL(String(raw || ''));
  } catch {
    return null;
  }
}

function shouldKeepElevenLabsVoiceKeyLoginInTab(flow, page) {
  return flow?.provider === 'elevenlabs'
    && String(flow.pageId || '') === String(page?.id || '')
    && page?.popup !== true;
}

function shouldOpenElevenLabsVoiceKeyLoginInPopup(flow, page, rawUrl) {
  return shouldKeepElevenLabsVoiceKeyLoginInTab(flow, page)
    && isElevenLabsVoiceKeyLoginNavigationUrl(rawUrl);
}

function shouldKeepElevenLabsLoginHandlerInTab(flow, page, rawUrl) {
  if (!page || page.popup === true || shouldKeepElevenLabsVoiceKeyLoginInTab(flow, page)) return false;
  const opener = safeUrl(page.url || page.pendingUrl || '');
  const target = safeUrl(rawUrl);
  const openerHost = opener?.hostname.toLowerCase() || '';
  return opener?.protocol === 'https:'
    && target?.protocol === 'https:'
    && opener.origin === target.origin
    && (openerHost === 'elevenlabs.io' || openerHost.endsWith('.elevenlabs.io'))
    && target?.pathname.toLowerCase() === '/__/auth/handler';
}

function isElevenLabsVoiceKeyLoginNavigationUrl(raw) {
  if (String(raw || '').trim() === 'about:blank') return true;
  const url = safeUrl(raw);
  if (!url || !/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  return host === 'elevenlabs.io'
    || host.endsWith('.elevenlabs.io')
    || host === 'accounts.google.com'
    || host.endsWith('.accounts.google.com')
    || host.endsWith('.firebaseapp.com')
    || host.endsWith('.web.app');
}

// Federated "Sign in with Google / Apple / Facebook / GitHub" popups (incl. Google
// Identity Services, e.g. X uses accounts.google.com/gsi/select?ux_mode=popup) deliver the
// auth result back to the opener window via postMessage. They MUST be opened as real popup
// windows so window.opener is preserved — opening them as a detached tab breaks the flow
// (the page renders blank and the sign-in never completes). isOAuthNavigationUrl is too
// strict for this (it requires redirect_uri/response_type/etc.), so use a host allowlist.
function isFederatedSignInPopupUrl(raw) {
  const url = safeUrl(raw);
  if (!url || !/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host === 'accounts.google.com' || host.endsWith('.accounts.google.com')) return true;
  if (host === 'appleid.apple.com') return true;
  if (host === 'auth.openai.com') return true;
  if ((host === 'www.facebook.com' || host === 'facebook.com' || host === 'm.facebook.com')
    && (path.includes('/dialog/oauth') || path.includes('/login'))) return true;
  if (host === 'github.com' && path.includes('/login/oauth')) return true;
  if (host === 'login.microsoftonline.com' || host === 'login.live.com') return true;
  return false;
}

function federatedAuthResponseHeaderOverride(details) {
  if (details?.resourceType !== 'mainFrame') return null;
  const url = safeUrl(details?.url);
  if (!url || url.hostname.toLowerCase() !== 'accounts.google.com') return null;

  const responseHeaders = { ...(details.responseHeaders || {}) };
  let changed = false;
  for (const name of Object.keys(responseHeaders)) {
    const normalized = name.toLowerCase();
    if (
      normalized === 'cross-origin-opener-policy'
      || normalized === 'cross-origin-opener-policy-report-only'
    ) {
      delete responseHeaders[name];
      changed = true;
    }
  }
  return changed ? { responseHeaders } : null;
}

function isOAuthNavigationUrl(raw) {
  const url = safeUrl(raw);
  if (!url || !/^https?:$/.test(url.protocol)) return false;

  const hostname = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();
  const params = url.searchParams;
  const knownAuthHost = (
    hostname === 'auth.openai.com' ||
    hostname === 'accounts.google.com' ||
    hostname.endsWith('.accounts.google.com')
  );
  if (!knownAuthHost) return false;

  const hasOAuthParams = (
    params.has('client_id') &&
    (
      params.has('redirect_uri') ||
      params.has('response_type') ||
      params.has('scope') ||
      params.has('state')
    )
  );
  const knownOAuthPath = (
    pathname.includes('/api/accounts/authorize') ||
    pathname.includes('/o/oauth2/') ||
    pathname.includes('/signin/oauth') ||
    pathname.includes('/signin/identifier') ||
    pathname.includes('/v3/signin/identifier') ||
    pathname.endsWith('/authorize')
  );

  return hasOAuthParams || knownOAuthPath;
}

function isAgentsMarketcapPurchasedCallbackUrl(rawUrl) {
  const url = safeUrl(rawUrl);
  if (!url) return false;
  if (url.hostname !== 'www.agentsmarketcap.com' && url.hostname !== 'agentsmarketcap.com') return false;
  return PURCHASED_CALLBACK_PATHS.has(normalizeCheckoutPath(url.pathname));
}

function isGooglePasskeyChallengeUrl(raw) {
  const url = safeUrl(raw);
  return !!url && url.hostname === 'accounts.google.com' && /\/signin\/challenge\/pk\b/i.test(url.pathname);
}

function normalizeCheckoutPath(pathname = '') {
  const value = String(pathname || '').trim().toLowerCase();
  if (!value) return '/';
  return value.length > 1 ? value.replace(/\/+$/g, '') : value;
}

function isGoogleSignInUrl(raw) {
  const url = safeUrl(raw);
  return !!url && url.hostname === 'accounts.google.com' && /\/signin\//i.test(url.pathname);
}

function googleIdentifierFallbackUrl(raw) {
  const url = safeUrl(raw);
  if (!url || url.hostname !== 'accounts.google.com') return 'https://accounts.google.com/v3/signin/identifier';
  url.pathname = '/v3/signin/identifier';
  url.searchParams.delete('TL');
  url.searchParams.delete('checkConnection');
  url.searchParams.delete('checkedDomains');
  url.searchParams.delete('pstMsg');
  return url.toString();
}

function isProtectedOAuthPopupUrl(raw) {
  const url = safeUrl(raw);
  if (!url) return false;
  const hostname = url.hostname.toLowerCase();
  return (
    isOAuthNavigationUrl(raw) ||
    isGoogleSignInUrl(raw) ||
    isGooglePasskeyChallengeUrl(raw) ||
    hostname === 'auth.openai.com' ||
    hostname === 'accounts.google.com' ||
    hostname.endsWith('.accounts.google.com')
  );
}

// Callback/intermediate hops must finish in the popup: replaying them in the
// docked tab would reuse a one-time code.
function isOAuthCallbackUrl(url) {
  const pathname = url.pathname.toLowerCase();
  if (/(?:^|\/)(?:callback|oauth2?|sso|auth|signin|sign-in|login)(?:\/|$|[-_.])/.test(pathname)) return true;
  if (pathname.includes('callback')) return true;
  const params = url.searchParams;
  if (['code', 'state', 'id_token', 'oauth_token', 'oauth_verifier', 'error'].some((key) => params.has(key))) return true;
  return /(?:^|[#&])(?:access_token|id_token|code|state)=/.test(url.hash);
}

function isChatGptOAuthTerminalUrl(raw) {
  const url = safeUrl(raw);
  if (!url || url.hostname !== 'chatgpt.com') return false;
  const pathname = url.pathname.toLowerCase();
  if (pathname.startsWith('/api/auth/callback')) return false;
  if (pathname.startsWith('/auth/')) return false;
  return true;
}

function normalizeRecordingDevice(value) {
  if (!value || typeof value !== 'object') return undefined;
  const width = numberOrUndefined(value.width);
  const height = numberOrUndefined(value.height);
  return compactObject({
    key: sanitizeDiagnosticText(value.key || '', 80),
    label: sanitizeDiagnosticText(value.label || '', 120),
    width,
    height,
    rotated: value.rotated === true,
    responsive: value.responsive === true,
  });
}

function normalizeRecordedElement(value) {
  if (!value || typeof value !== 'object') return undefined;
  return compactObject({
    selector: sanitizeDiagnosticText(value.selector || '', 500),
    tagName: sanitizeDiagnosticText(value.tagName || 'element', 80),
    text: sanitizeDiagnosticText(value.text || '', 1200),
    attributes: sanitizeAttributes(value.attributes),
    rect: normalizeRect(value.rect),
    snippet: sanitizeDiagnosticText(value.snippet || '', 2200),
  });
}

function normalizeScrollPosition(value) {
  if (!value || typeof value !== 'object') return undefined;
  return {
    x: numberOrUndefined(value.x) ?? 0,
    y: numberOrUndefined(value.y) ?? 0,
  };
}

function timestampOrNow(value) {
  const timestamp = Date.parse(String(value || ''));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : new Date().toISOString();
}

function contextItemKey(item) {
  if (item?.kind === 'action-recording') return `recording:${item.id}`;
  return `${item?.url || ''}:${item?.selector || ''}:${item?.text || ''}`;
}

function formatContextItemForPrompt(item, index) {
  if (item?.kind === 'action-recording') return formatActionRecordingForPrompt(item, index);
  return [
    `${index + 1}. ${item.tagName}${item.selector ? ` (${item.selector})` : ''}`,
    `   URL: ${item.url}`,
    `   Text: ${item.text || '(no visible text)'}`,
    `   Bounds: x=${Math.round(item.rect?.x || 0)}, y=${Math.round(item.rect?.y || 0)}, width=${Math.round(item.rect?.width || 0)}, height=${Math.round(item.rect?.height || 0)}`,
    `   Attributes: ${JSON.stringify(item.attributes || {})}`,
    `   HTML: ${item.snippet || ''}`,
  ].join('\n');
}

function formatActionRecordingForPrompt(item, index) {
  const device = item.device
    ? `${item.device.label || item.device.key || 'device'}${item.device.width && item.device.height ? ` ${item.device.width}x${item.device.height}` : ''}${item.device.responsive ? ' responsive' : ''}`
    : 'unknown device';
  const actions = Array.isArray(item.actions) ? item.actions : [];
  return [
    `${index + 1}. Browser action recording (${item.summary || `${actions.length} actions`})`,
    `   Started: ${item.startedAt || item.createdAt || '(unknown)'}`,
    `   Stopped: ${item.stoppedAt || '(unknown)'}`,
    `   Start URL: ${item.start?.url || '(unknown)'}`,
    `   End URL: ${item.end?.url || '(unknown)'}`,
    `   Device/viewport: ${device}`,
    '   Actions:',
    ...actions.slice(-80).map((action, actionIndex) => `   ${actionIndex + 1}. ${formatRecordedActionForPrompt(action)}`),
  ].join('\n');
}

function formatRecordedActionForPrompt(action) {
  if (action.type === 'click') {
    const element = action.element || {};
    return [
      `click at ${pointText(action.point)} on ${element.tagName || 'element'}${element.selector ? ` (${element.selector})` : ''}`,
      element.text ? `text="${element.text}"` : '',
      `url=${action.page?.url || '(unknown)'}`,
      `viewport=${viewportText(action.viewport)}`,
    ].filter(Boolean).join('; ');
  }
  if (action.type === 'scroll') {
    return [
      `scroll deltaX=${Math.round(action.deltaX || 0)} deltaY=${Math.round(action.deltaY || 0)}`,
      action.scroll ? `scroll=${Math.round(action.scroll.x || 0)},${Math.round(action.scroll.y || 0)}` : '',
      `url=${action.page?.url || '(unknown)'}`,
      `viewport=${viewportText(action.viewport)}`,
    ].filter(Boolean).join('; ');
  }
  if (action.type === 'viewport') {
    return [
      `viewport ${action.reason || 'snapshot'} ${viewportText(action.viewport)}`,
      `url=${action.page?.url || '(unknown)'}`,
    ].join('; ');
  }
  if (action.type === 'navigation') {
    return [
      `navigation ${action.reason || 'page-changed'}`,
      `url=${action.page?.url || '(unknown)'}`,
      `title=${action.page?.title || ''}`,
      `viewport=${viewportText(action.viewport)}`,
    ].filter(Boolean).join('; ');
  }
  return `${action.type || 'action'} at ${action.timestamp || '(unknown time)'}`;
}

function pointText(point) {
  return `${Math.round(point?.x || 0)},${Math.round(point?.y || 0)}`;
}

function viewportText(viewport) {
  return `${Math.round(viewport?.width || 0)}x${Math.round(viewport?.height || 0)}`;
}

function statusError(message, status) {
  return Object.assign(new Error(message), { status });
}

function requiredFiniteActionNumber(body, key) {
  const raw = body?.[key];
  if ((typeof raw !== 'number' && typeof raw !== 'string') || (typeof raw === 'string' && !raw.trim())) {
    throw statusError(`${key} is required and must be finite`, 400);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) throw statusError(`${key} is required and must be finite`, 400);
  return value;
}

function optionalFiniteActionNumber(body, key, fallback) {
  if (body?.[key] === undefined) return fallback;
  return requiredFiniteActionNumber(body, key);
}

function findAvailablePort(startPort, host) {
  return new Promise((resolve, reject) => {
    let port = startPort;
    const tryPort = () => {
      if (port >= startPort + 100) {
        reject(new Error(`No free local port found from ${startPort} to ${startPort + 99}`));
        return;
      }
      const server = http.createServer()
        .once('error', () => {
          port += 1;
          tryPort();
        })
        .once('listening', () => {
          server.close(() => resolve(port));
        })
        .listen(port, host);
    };
    tryPort();
  });
}

function clampInt(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function clampDelta(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(-3000, Math.min(3000, number));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForWebContentsToStopLoading(webContents, timeoutMs) {
  if (!webContents || webContents.isDestroyed() || !webContents.isLoading()) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    let timer = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      webContents.removeListener('did-stop-loading', finish);
      webContents.removeListener('did-finish-load', finish);
      webContents.removeListener('did-fail-load', finish);
      resolve();
    };

    timer = setTimeout(finish, timeoutMs);
    webContents.once('did-stop-loading', finish);
    webContents.once('did-finish-load', finish);
    webContents.once('did-fail-load', finish);
  });
}

async function optionalSessionCall(fn) {
  try {
    const value = fn();
    if (value && typeof value.then === 'function') await value;
  } catch {}
}

function normalizeKey(key) {
  const allowed = new Set([
    'Backspace',
    'Delete',
    'Enter',
    'Escape',
    'Tab',
    'Shift+Tab',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
  ]);
  return allowed.has(key) ? key : null;
}

function keyEventsFor(key) {
  if (key === 'Shift+Tab') {
    return [
      { type: 'keyDown', keyCode: 'Shift' },
      { type: 'keyDown', keyCode: 'Tab' },
      { type: 'keyUp', keyCode: 'Tab' },
      { type: 'keyUp', keyCode: 'Shift' },
    ];
  }
  return [
    { type: 'keyDown', keyCode: key },
    { type: 'keyUp', keyCode: key },
  ];
}

function wallTime(value) {
  if (Number.isFinite(value) && value > 0) {
    return new Date(value * 1000).toISOString();
  }
  return new Date().toISOString();
}

function numberOrUndefined(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function consoleLevel(level) {
  if (typeof level === 'string') return normalizeConsoleType(level);
  return ['debug', 'info', 'warning', 'error'][Number(level)] || 'log';
}

function normalizeConsoleType(value) {
  const type = String(value || 'log').toLowerCase();
  if (type === 'warn') return 'warning';
  return type;
}

function sanitizeAttributes(value) {
  const attrs = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [key, raw] of Object.entries(attrs)) {
    out[key] = SENSITIVE_NAME_RE.test(key) ? REDACTED : sanitizeDiagnosticText(raw, 500);
  }
  return out;
}

function normalizeRect(value) {
  const rect = value && typeof value === 'object' ? value : {};
  return {
    x: numberOrUndefined(rect.x) ?? 0,
    y: numberOrUndefined(rect.y) ?? 0,
    width: numberOrUndefined(rect.width) ?? 0,
    height: numberOrUndefined(rect.height) ?? 0,
  };
}

function normalizeClick(value) {
  const click = value && typeof value === 'object' ? value : {};
  return {
    x: numberOrUndefined(click.x) ?? 0,
    y: numberOrUndefined(click.y) ?? 0,
  };
}

function sanitizeHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers || {})) {
    out[name] = SENSITIVE_NAME_RE.test(name) ? REDACTED : sanitizeDiagnosticText(String(value), 500);
  }
  return out;
}

function sanitizePayloadPreview(value) {
  if (value === undefined || value === null) return undefined;
  let text = typeof value === 'string' ? value : String(value);
  if (!text) return undefined;
  if (SENSITIVE_VALUE_RE.test(text)) text = text.replace(SENSITIVE_VALUE_RE, REDACTED);
  return sanitizeDiagnosticText(text, MAX_DIAGNOSTIC_TEXT);
}

function sanitizeDiagnosticText(value, max = MAX_DIAGNOSTIC_TEXT) {
  let text = typeof value === 'string' ? value : String(value ?? '');
  text = text.replace(/\s+/g, ' ').trim();
  if (SENSITIVE_VALUE_RE.test(text)) text = text.replace(SENSITIVE_VALUE_RE, REDACTED);
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

function sanitizePageText(value, max = MAX_PAGE_TEXT_CHARS) {
  let text = typeof value === 'string' ? value : String(value ?? '');
  text = text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  text = text.replace(new RegExp(SENSITIVE_VALUE_RE.source, 'gi'), REDACTED);
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function redactUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_NAME_RE.test(key)) url.searchParams.set(key, REDACTED);
    }
    return url.toString();
  } catch {
    return sanitizeDiagnosticText(raw || '');
  }
}

function oauthLogLocation(raw) {
  try {
    const url = new URL(String(raw || ''));
    return `${url.origin}${url.pathname}`;
  } catch {
    return String(raw || '') === 'about:blank' ? 'about:blank' : '(unavailable)';
  }
}

function compactObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== ''));
}

function diagnosticLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_DIAGNOSTIC_LIMIT;
  return Math.min(MAX_DIAGNOSTIC_LIMIT, Math.max(1, Math.round(number)));
}

function diagnosticQuery(body) {
  const status = Number(body.status);
  return {
    limit: Number.isFinite(Number(body.limit)) ? Number(body.limit) : undefined,
    pageId: typeof body.pageId === 'string' ? body.pageId : undefined,
    urlContains: typeof body.urlContains === 'string' ? body.urlContains : undefined,
    resourceType: typeof body.resourceType === 'string' ? body.resourceType : undefined,
    method: typeof body.method === 'string' ? body.method : undefined,
    type: typeof body.type === 'string' ? body.type : undefined,
    status: Number.isFinite(status) ? status : undefined,
    level: typeof body.level === 'string' ? body.level : undefined,
    textContains: typeof body.textContains === 'string' ? body.textContains : undefined,
  };
}

function filterNetworkEvents(events, options) {
  return events.filter((entry) => {
    if (options.pageId && entry.pageId !== options.pageId) return false;
    if (options.urlContains && !String(entry.url || '').includes(options.urlContains)) return false;
    if (options.resourceType && entry.resourceType !== options.resourceType) return false;
    if (options.method && entry.method !== options.method.toUpperCase()) return false;
    if (options.type && entry.type !== options.type) return false;
    if (Number.isFinite(options.status) && entry.status !== options.status) return false;
    return true;
  });
}

function filterConsoleEvents(events, options) {
  return events.filter((entry) => {
    if (options.pageId && entry.pageId !== options.pageId) return false;
    if (options.level && entry.type !== options.level) return false;
    if (options.type && entry.type !== options.type) return false;
    if (options.urlContains && !String(entry.pageUrl || '').includes(options.urlContains)) return false;
    if (options.textContains && !String(entry.text || '').toLowerCase().includes(options.textContains.toLowerCase())) return false;
    return true;
  });
}

function formatNetworkLog(entries, total) {
  return [
    `Native webview network request memory: ${total} matching event(s), showing ${entries.length}. Entries persist across navigations until clear-network or clear-diagnostics.`,
    ...entries.map(formatNetworkEntry),
  ].join('\n');
}

function formatNetworkEntry(entry) {
  const status = entry.status ? ` -> ${entry.status}${entry.statusText ? ` ${entry.statusText}` : ''}` : '';
  const parts = [
    `- #${entry.sequence} [${entry.type}] ${entry.method || ''} ${entry.url || ''}${status} (${entry.resourceType || 'other'})`,
  ];
  if (entry.postDataPreview) parts.push(`  request body: ${entry.postDataPreview}`);
  if (entry.responseBodyPreview) parts.push(`  response body: ${entry.responseBodyPreview}`);
  if (entry.failureText) parts.push(`  failure: ${entry.failureText}`);
  return parts.join('\n');
}

function formatNetworkEntryBrief(entry) {
  const status = entry.status ? ` -> ${entry.status}` : '';
  return `- #${entry.sequence} [${entry.type}] ${entry.method || ''} ${entry.url || ''}${status}`;
}

function formatConsoleLog(entries, total) {
  return [
    `Native webview console memory: ${total} matching event(s), showing ${entries.length}. Entries persist across navigations until clear-console or clear-diagnostics.`,
    ...entries.map((entry) => {
      const location = entry.location?.url ? ` (${entry.location.url}${entry.location.lineNumber !== undefined ? `:${entry.location.lineNumber}` : ''})` : '';
      return `- #${entry.sequence} [${entry.type}] ${entry.text}${location}`;
    }),
  ].join('\n');
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readTextSafe(filePath, fallback = '') {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return typeof fallback === 'string' ? fallback : '';
  }
}

function safeForCdp(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify(String(value));
  }
}

module.exports = {
  createInternalBrowserController,
  __browserTestUtils: {
    clampFocusPoint,
    elementQueryLimit,
    elementRef,
    federatedAuthResponseHeaderOverride,
    isElevenLabsVoiceKeyLoginNavigationUrl,
    parseElementRef,
    patchExtensionWorkerDebuggerSession,
    shouldKeepElevenLabsVoiceKeyLoginInTab,
    shouldKeepElevenLabsLoginHandlerInTab,
    shouldOpenElevenLabsVoiceKeyLoginInPopup,
    waitTimeoutMs,
  },
  __walletTestUtils: {
    normalizeWalletChain,
    normalizeEthereumAddress,
    toChecksumAddress,
    parseTokenUnits,
    formatTokenUnits,
    encodeErc20Transfer,
    encodeErc20BalanceOf,
    decodeAbiString,
    ensNamehash,
    normalizeTransactionHash,
  },
};

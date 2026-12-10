import { aiTraderPayloadSource, requireAiTraderPayloadSource } from './ai-trader-payload-source.mjs';
import { access, chmod, mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { EventEmitter } from 'node:events';
import { normalizeLf } from './lib/verification-platform.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = requireAiTraderPayloadSource();
const require = createRequire(import.meta.url);
const { assertPrivateState } = require('../electron/private-state.js');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function sharedParentMetadata(directory: string): Promise<string> {
  if (process.platform !== 'win32') return String((await stat(directory)).mode & 0o777);
  const result = spawnSync('icacls.exe', [directory], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert(!result.error && result.status === 0, `Could not inspect shared parent ACL: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout.replace(/\r\n/g, '\n').trim();
}

async function read(relativePath: string): Promise<string> {
  return normalizeLf(await readFile(path.join(root, relativePath), 'utf8'));
}

const requiredBundleFiles = [
  'LICENSE',
  'README.md',
  'manifest.json',
  'popup.html',
  'options.html',
  'offscreen.html',
  'icon.png',
  'js/background.js',
  'js/content_script.js',
  'js/offscreen.js',
  'js/options.js',
  'js/popup.js',
  'js/vendor.js',
  'sounds/send.wav',
  'sounds/failed.mp3',
  'sounds/close_position.mp3',
];

await Promise.all(requiredBundleFiles.map((file) => access(path.join(bundle, file))));

const manifest = JSON.parse(await readFile(path.join(bundle, 'manifest.json'), 'utf8')) as {
  manifest_version?: number;
  name?: string;
  description?: string;
  version?: string;
  permissions?: string[];
  host_permissions?: string[];
  background?: { service_worker?: string };
  action?: { default_popup?: string };
};

assert(manifest.manifest_version === 3, 'AI Trader compatibility runtime must remain Manifest V3.');
assert(manifest.name === 'AI Trader', 'AI Trader manifest has unexpected product branding.');
assert(manifest.version === '1.0.148', 'AI Trader bundle version changed; review and update the verifier.');
assert(manifest.background?.service_worker === 'js/background.js', 'AI Trader service worker is missing.');
assert(manifest.action?.default_popup === 'popup.html', 'AI Trader popup is missing.');
for (const permission of ['scripting', 'storage', 'alarms', 'offscreen']) {
  assert(manifest.permissions?.includes(permission), `AI Trader manifest is missing ${permission}.`);
}
for (const permission of ['tabs', 'activeTab', 'tabCapture', 'notifications']) {
  assert(!manifest.permissions?.includes(permission), `Native AI Trader must not request the ${permission} extension permission.`);
}
assert(manifest.host_permissions?.includes('<all_urls>'), 'AI Trader host-permission review changed.');
assert(!manifest.permissions?.includes('declarativeNetRequest'), 'Unsupported declarativeNetRequest permission returned.');

const background = await readFile(path.join(bundle, 'js', 'background.js'), 'utf8');
const vendorBundle = await readFile(path.join(bundle, 'js', 'vendor.js'), 'utf8');
assert(background.includes('captureTab'), 'Cortex chart-capture compatibility call is missing.');
assert(!/console\.(?:log|debug|info|warn|error)/.test(background), 'Production background console output was not stripped.');
for (const forbidden of [
  'hooks.slack.com',
  'Chrome Extension TypeScript Starter',
  'START_SCRIPT received payload',
  'AI manager payload',
  'Hyperliquid orders raw',
  'User data stream event:',
]) {
  assert(!background.includes(forbidden), `Forbidden bundled content found: ${forbidden}`);
}

const bundleSize = (await stat(path.join(bundle, 'js', 'background.js'))).size;
assert(bundleSize > 100_000, 'AI Trader background bundle looks incomplete.');

const [
  appStore,
  preload,
  electronMain,
  electronDev,
  aiTraderMain,
  aiTraderNativeRuntime,
  aiTraderApiClient,
  aiTraderPreload,
  aiTraderHook,
  aiTraderApp,
  aiTraderPlanRegistry,
  aiTraderWorkerBridge,
  aiTraderEngine,
  aiTraderEngineProcess,
  aiTraderPageBridge,
  aiTraderNativeBootstrap,
  tradingViewMcpClient,
  dopamineInstaller,
  tradingViewMcpPatch,
  browserMain,
  shim,
  sessionsApp,
  optionsHtml,
  mcpServer,
  claudeEngine,
  codexEngine,
  metaEngine,
  codexHarness,
  localEngine,
  antigravityRunner,
  grokRunner,
] = await Promise.all([
  read('lib/appstore.ts'),
  read('electron/preload.js'),
  read('electron/main.js'),
  read('scripts/electron-dev.js'),
  read('electron/ai-trader-main.js'),
  read('electron/ai-trader-native-runtime.js'),
  read('electron/ai-trader-api-client.js'),
  read('electron/ai-trader-preload.js'),
  read('components/ai-trader/useAiTraderBridge.ts'),
  read('components/ai-trader/AiTraderApp.tsx'),
  read('electron/ai-trader-plan-registry.js'),
  read('electron/ai-trader-worker-bridge.js'),
  read('electron/ai-trader-engine.js'),
  read('electron/ai-trader-engine-process.js'),
  read('electron/ai-trader-page-bridge.js'),
  read('electron/ai-trader-native-bootstrap.js'),
  read('electron/tradingview-mcp-client.js'),
  read('lib/dopamine-installer.ts'),
  read('addons/dopamine-trading/scripts/patch-tradingview-mcp.js'),
  read('electron/internal-browser-main.js'),
  read('electron/extension-shims/mv3-service-worker-shim.js'),
  read('components/SessionsApp.tsx'),
  readFile(path.join(bundle, 'options.html'), 'utf8'),
  read('scripts/ai-trader-mcp/server.mjs'),
  read('lib/engines/claude.ts'),
  read('lib/engines/codex.ts'),
  read('lib/engines/meta.ts'),
  read('lib/codex-harness-capabilities.ts'),
  read('lib/engines/local.ts'),
  read('lib/antigravity-cli-runner.ts'),
  read('lib/grok-cli-runner.ts'),
]);
const [monitorPage, monitorComponent, monitorAuth, monitorSnapshotRoute, monitorSnapshotTypes] = await Promise.all([
  read('app/ai-trader-monitor/page.tsx'),
  read('components/ai-trader/AiTraderMonitorPage.tsx'),
  read('lib/ai-trader-monitor-auth.ts'),
  read('app/api/ai-trader/monitor/snapshot/route.ts'),
  read('lib/ai-trader-monitor.ts'),
]);
assert(appStore.includes("AI_TRADER_PRODUCT_ID = 'ai-trader'"), 'App Store product registration is missing.');
assert(appStore.includes("kind: 'app'"), 'AI Trader must be presented as an App Store app.');
assert(appStore.includes("installer: 'native-app'"), 'AI Trader is not routed through the native app installer.');
assert(preload.includes('aiTrader: {'), 'Product-scoped AI Trader preload namespace is missing.');
for (const operation of ['status', 'install', 'open', 'monitor-open', 'uninstall']) {
  assert(preload.includes(`ai-trader-${operation}`), `AI Trader preload is missing ${operation}.`);
}
assert(!preload.includes('installBundledExtension'), 'AI Trader must not use the public browser-extension installer.');
assert(electronMain.includes("require('./ai-trader-main')"), 'Electron does not create the native AI Trader controller.');
assert(aiTraderMain.includes('createAiTraderPackage(packageRoot)'), 'AI Trader must resolve its installed package.');
assert(aiTraderMain.includes("loadFile(path.join(uiDir, 'options.html'))"), 'AI Trader does not open the reviewed UI as a native file page.');
assert(aiTraderMain.includes('prepareNativeAiTraderUi(storageDir, payloadPackage.verify())'), 'AI Trader does not prepare its reviewed native page.');
assert(aiTraderMain.includes("title: 'Cortex AI Trader'"), 'AI Trader native window title is missing.');
assert(aiTraderMain.includes("surface: 'native-legacy-window'"), 'AI Trader Open does not identify the separate native UI surface.');
assert(!aiTraderMain.includes("new URL('/ai-trader', getAppUrl())"), 'App Store Open still targets the replacement React dashboard.');
assert(aiTraderMain.includes('event.sender.id === aiTraderWindow.webContents.id'), 'AI Trader IPC is not sender-bound to its native product window.');
assert(aiTraderMain.includes('createAiTraderApiClient') && aiTraderMain.includes('createAiTraderPlanRegistry'), 'AI Trader native inference/plan orchestration is missing.');
assert(aiTraderPreload.includes("exposeInMainWorld('cortexAiTrader'"), 'Dedicated AI Trader preload namespace is missing.');
assert(aiTraderPreload.includes("exposeInMainWorld('cortexAiTraderLegacy'"), 'Reviewed native page compatibility namespace is missing.');
assert(!aiTraderPreload.includes('ELECTRON_AI_TRADER_UI_TOKEN') && !aiTraderPreload.includes('ELECTRON_AI_TRADER_TOKEN'), 'Dedicated preload exposes an internal token.');
assert(aiTraderHook.includes('if (sequence.current === 0) void reload()'), 'React development replay can duplicate AI Trader bootstrap IPC.');
assert(aiTraderHook.includes('BOOTSTRAP_TIMEOUT_MS'), 'AI Trader renderer bootstrap can spin forever.');
assert(aiTraderMain.includes('providers: []'), 'Slow provider readiness still blocks native AI Trader bootstrap.');
assert(aiTraderApp.includes('void refreshProviders(false)'), 'AI Trader does not refresh provider readiness after bootstrap.');
assert(aiTraderPlanRegistry.includes("plan.state = 'consumed'"), 'Native prepared plans are not consumed before submission.');
assert(browserMain.includes("APP_PLUGIN_FOLDER_IDS = new Set(['ai-trader'])"), 'Private app-plugin runtime allowlist is missing.');
assert(browserMain.includes('installBundledAppPlugin'), 'Private app-plugin installer adapter is missing.');
assert(browserMain.includes('openBundledAppPlugin'), 'Native app-window adapter is missing.');
assert(browserMain.includes('isAppPluginWebContents(id, webContentsId)'), 'Private app-window sender ownership check is missing.');
assert(browserMain.includes('assertPublicExtensionIdentifier(extensionId)'), 'Generic extension actions do not guard the private app runtime.');
assert(browserMain.includes("throw statusError('That id is reserved for a native app plugin'"), 'Generic extension install can overwrite the native app runtime.');
assert(!browserMain.includes("ipcMain.handle('internal-browser-install-bundled-extension'"), 'AI Trader is still exposed through the browser-extension installer.');
assert(browserMain.includes("{ urls: ['https://api.binance.com/*'] }"), 'Scoped Binance request compatibility handler is missing.');
assert((await read('components/appstore/AppStorePanel.tsx')).includes('performNativeAiTraderLifecycle') && (await read('components/appstore/nativeAiTraderLifecycle.ts')).includes('window.claudeSessions?.aiTrader'), 'App Store must use its extracted native lifecycle helper.');
assert(!sessionsApp.includes('AI_TRADER_EXTENSION_ID'), 'App Store still models AI Trader as a browser extension.');
assert((await read('components/appstore/AppStorePanel.tsx')).includes('openAiTraderMonitor') && !(await read('components/appstore/AppStorePanel.tsx')).includes('openDopamineMonitor(AI_TRADER_PRODUCT_ID)'), 'AI Trader account monitoring still depends on Dopamine Trading.');
assert(aiTraderMain.includes("AI_TRADER_MONITOR_SNAPSHOT_FILE = 'ai-trader-monitor-snapshot.json'") && aiTraderMain.includes("ipcMain.handle('ai-trader-monitor-open'") && aiTraderMain.includes('writePrivateFileInSharedDir(file, serialized'), 'AI Trader does not own an independent private monitor snapshot and launcher.');
assert(aiTraderMain.includes('internalBrowser.establishAiTraderMonitorSession') && aiTraderMain.includes("new URL('/ai-trader-monitor', getAppUrl())"), 'AI Trader monitor does not use the authenticated internal-browser handoff.');
assert(aiTraderMain.includes('await migrateLegacyUiStorage();') && aiTraderMain.includes("invokeWorker('extensionStorage', { area: 'local', operation: 'get', value: keys })"), 'AI Trader monitor does not import an existing reviewed-UI Hyperliquid connection before reading its account state.');
assert(aiTraderNativeRuntime.includes('function accountSnapshot()') && aiTraderNativeRuntime.includes('maskAddress(String(keys.api))') && aiTraderNativeRuntime.includes('snapshotMonitorPosition') && aiTraderNativeRuntime.includes('snapshotMonitorFill') && aiTraderNativeRuntime.includes('summarizeMonitorCoinStats'), 'AI Trader native runtime does not emit a masked, account-complete monitor snapshot.');
assert(monitorPage.includes('AiTraderMonitorPage') && monitorComponent.includes("'/api/ai-trader/monitor/snapshot'"), 'AI Trader monitor web page is missing its snapshot read path.');
assert(monitorAuth.includes('ELECTRON_AI_TRADER_MONITOR_TOKEN') && monitorAuth.includes('cortex_ai_trader_monitor'), 'AI Trader monitor session is not scoped to the native internal browser.');
assert(browserMain.includes('establishAiTraderMonitorSession') && browserMain.includes("path: '/api/ai-trader/monitor'") && monitorSnapshotRoute.includes('requireAiTraderMonitorSession'), 'AI Trader monitor routes are missing native-browser session guards.');
assert(monitorSnapshotTypes.includes('normalizeAiTraderMonitorSnapshot') && monitorSnapshotTypes.includes('whitelist') && monitorSnapshotTypes.includes('recentClosedFills') && monitorSnapshotTypes.includes('equityHistory'), 'AI Trader monitor route does not re-whitelist the Electron snapshot.');
assert(optionsHtml.includes('<title>AI Trader</title>'), 'Native AI Trader page title is not branded.');
assert(browserMain.includes('if (isAppPluginFolderId(extensionId)) continue;'), 'Native AI Trader assets can still be loaded as a Chromium extension.');
assert(browserMain.includes('if (!nativeAppPlugin)') && browserMain.includes('loadBrowserExtension(destination)'), 'Native app-plugin install does not bypass Chromium extension loading.');
assert(!aiTraderMain.includes('invokeAiTraderBridge'), 'AI Trader still invokes its engine through the browser-extension controller.');
assert(aiTraderMain.includes('createAiTraderEngine') && electronMain.includes('utilityProcess,'), 'Electron does not own the AI Trader utility engine.');
assert((await read('electron/ai-trader-install-state.js')).includes("AI_TRADER_NATIVE_INSTALL_FILE = 'ai-trader-native-install.json'") && !aiTraderMain.includes('internalBrowser.installBundledAppPlugin({'), 'AI Trader install ownership still depends on an extension copy.');
assert(aiTraderEngine.includes("utilityProcess.fork(engineEntry") && aiTraderEngine.includes('INVOKE_TIMEOUTS'), 'AI Trader utility-engine startup/invocation is not bounded.');
assert(aiTraderEngineProcess.includes("manifest?.version !== '1.0.148'") && aiTraderEngineProcess.includes("const anchor = 'let Nd=null;const Bd={'"), 'Electron utility engine is not pinned to the reviewed bundle and bridge anchor.');
assert(aiTraderMain.includes('nativeRuntime.status()') && aiTraderMain.includes('nativeRuntime.connectionStatus()'), 'AI Trader bootstrap is not owned by the native runtime.');
assert(browserMain.includes("startsWith('ai-trader-')"), 'AI Trader HTTP actions are not behind their product authentication boundary.');
for (const action of ['ai-trader-status', 'ai-trader-set-coins', 'ai-trader-capture-charts', 'ai-trader-prepare-trades', 'ai-trader-execute-prepared-trade', 'ai-trader-execute-trades', 'ai-trader-stop']) {
  assert(browserMain.includes(`case '${action}'`), `Native AI Trader bridge is missing ${action}.`);
}
assert(browserMain.includes('Direct AI Trader execution is disabled'), 'Legacy direct execution does not fail closed.');
assert(browserMain.includes('x-cortex-ai-trader-token'), 'Native AI Trader bridge token check is missing.');
assert(browserMain.includes("'/api/ai-trader/legacy-infer'") && browserMain.includes('x-cortex-ai-trader-legacy-token'), 'Private legacy CLI inference bridge is missing.');
assert(browserMain.includes('aiTraderLegacyInferenceToken = randomUUID()'), 'Legacy CLI inference does not use a distinct launch token.');
assert(aiTraderApiClient.includes('maxTimeoutMs: 420_000') && aiTraderApiClient.includes('timeoutMs: 370_000'), 'Legacy CLI inference cannot fit first-run capability fixture plus decision.');
assert(!browserMain.includes("'/api/ai-trader/legacy-settings'") && !browserMain.includes('x-cortex-ai-trader-settings-token'), 'Restored-page LLM settings still use the extension loopback bridge.');
assert(electronMain.includes('ELECTRON_AI_TRADER_TOKEN'), 'Packaged Next server does not inherit the AI Trader bridge token.');
assert(electronMain.includes('ELECTRON_AI_TRADER_UI_TOKEN'), 'Packaged Next server does not inherit the private UI route token.');
assert(electronMain.includes('ELECTRON_AI_TRADER_MONITOR_TOKEN'), 'Packaged Next server does not inherit the AI Trader monitor token.');
assert(electronDev.includes('ELECTRON_AI_TRADER_TOKEN: randomUUID()'), 'Development does not create a per-launch AI Trader bridge token.');
assert(electronDev.includes('ELECTRON_AI_TRADER_UI_TOKEN: randomUUID()'), 'Development does not create a distinct per-launch AI Trader UI token.');
assert(electronDev.includes('ELECTRON_AI_TRADER_MONITOR_TOKEN: randomUUID()'), 'Development does not create a distinct AI Trader monitor token.');
assert(electronDev.includes('CORTEX_PROJECT_DIR: SHARED_PROJECT_DIR') && electronDev.includes('resolveSharedProjectDir'), 'Development Next and Electron processes can resolve different AI Trader monitor state directories.');
assert(!electronDev.includes("path.join(os.homedir(), '.cortex-ai-sessions.env')"), 'Development launcher must not read packaged-app global configuration.');
assert(
  electronMain.includes("const files = isDev\n    ? [path.join(__dirname, '..', '.env')]\n    : [CONFIG_FILE];"),
  'Electron config loading does not isolate repository .env in development from packaged-app global configuration.',
);
// A renamed build (Cortex Development) is a separate app: it must resolve its
// own config file and data dir instead of the released app's.
assert(
  electronMain.includes('productStateDirectory')
    && electronMain.includes('const DATA_DIR = process.env.CORTEX_DATA_DIR || productStateDirectory(ACTIVE_PRODUCT_PROFILE);')
    && electronMain.includes('const CONFIG_FILE = `${DATA_DIR}.env`;'),
  'Electron does not derive its config file and data dir from the app identity.',
);
assert(
  electronMain.includes('CORTEX_DATA_DIR: DATA_DIR,'),
  'The packaged Next server does not inherit this app\'s data dir.',
);
for (const method of ['executeTradePlan(payload)', 'stop()', 'legacyUiMessage(input)', 'engineReady()']) assert(aiTraderWorkerBridge.includes(method), `AI Trader Electron engine bridge is missing ${method}.`);
assert(aiTraderWorkerBridge.includes('credentialsReady(keys)'), 'Partial exchange credentials can be reported as configured.');
assert(aiTraderWorkerBridge.includes('initializeExchange()'), 'Exchange initialization has no bounded Cortex adapter.');
assert(aiTraderWorkerBridge.includes('initializeLogin()') && aiTraderWorkerBridge.includes('Login saved, but initial exchange data is not ready yet'), 'Recoverable initial exchange reads still block the restored login UI.');
assert(aiTraderWorkerBridge.includes('class CortexCliCompatibilityAgent'), 'Legacy options UI has no Cortex CLI compatibility adapter.');
assert(aiTraderWorkerBridge.includes('ensureLegacyInferenceAgentGuard()') && aiTraderWorkerBridge.includes('Object.defineProperty(manager, \'AI\'') && aiTraderWorkerBridge.includes('_legacyBlockedAgentOverrideCount'), 'Cortex CLI mode can still be overwritten by the upstream token-based AI agent.');
assert(aiTraderWorkerBridge.includes('cortexUsesCliInference(settings)') && aiTraderWorkerBridge.includes('return originalLoadAgent(...args)'), 'AI Trader loadAgent is not guarded by the Cortex CLI/API-key source selector.');
assert(aiTraderWorkerBridge.includes("'takeProfitPrice', 'stopLossPrice', 'closedPercentage', 'reason'") && aiTraderWorkerBridge.includes("'shouldOpen', 'side', 'leverage', 'confidence', 'entryPrice', 'actualPrice'"), 'Codex strict trade-decision schema does not require every retained downstream field.');
assert(aiTraderWorkerBridge.includes('function cortexNormalizeTradeDecision') && aiTraderWorkerBridge.includes('Math.round(confidence * 10_000) / 100') && aiTraderWorkerBridge.includes('62 not 0.62'), 'Cortex CLI confidence is not normalized to the reviewed scheduler percentage scale.');
assert(aiTraderWorkerBridge.includes('function cortexLegacySideSchema') && aiTraderWorkerBridge.includes("enum: ['buy', 'sell']"), 'Cortex CLI trade side can still bypass the reviewed buy/sell contract.');
assert(
  aiTraderWorkerBridge.includes('never return hold')
    && aiTraderWorkerBridge.includes('Use shouldOpen=false as the only no-trade/HOLD signal')
    && aiTraderWorkerBridge.includes('Do not set confidence to 0 just because shouldOpen=false')
    && aiTraderWorkerBridge.includes('confidence: normalized')
    && !aiTraderWorkerBridge.includes('confidence: value.shouldOpen === false ? 0 : normalized'),
  'Cortex CLI no-open decisions still wipe confidence or bypass the reviewed no-trade signal.',
);
assert(aiTraderWorkerBridge.includes('async recoverInterruptedScheduler()') && aiTraderWorkerBridge.includes('await Yn.loadState()') && aiTraderWorkerBridge.includes('await Yn.startGlobalCronjobPublic()'), 'Electron restart does not reconcile interrupted scheduler state and re-arm the reviewed alarm.');
assert(aiTraderWorkerBridge.includes("job?.status !== 'PROCESSING'") && aiTraderWorkerBridge.includes('status: fallbackStatus'), 'Interrupted jobs are not restored to the reviewed pre-cycle status.');
assert(aiTraderEngineProcess.includes('schedulerProcessingAnchor') && aiTraderEngineProcess.includes('return await Yn.updateGlobalNextRunAt(t)'), 'Scheduler alarms can still leave a stale next-run timestamp while a round is processing.');
assert(aiTraderPageBridge.includes('normalizeOverdueSchedulerCountdown') && aiTraderPageBridge.includes('Next round is due') && aiTraderPageBridge.includes('characterData: true'), 'The reviewed countdown UI can still render negative next-round durations.');
assert(aiTraderWorkerBridge.includes("this.infer('trade_decision'") && aiTraderWorkerBridge.includes("this.infer('quality_check'"), 'Cortex CLI mode does not preserve the legacy decision and quality-check stages.');
assert(aiTraderWorkerBridge.includes('deterministic AI Trader engine will apply every existing confidence, leverage, minimum-notional'), 'CLI trade decisions do not retain the deterministic legacy-rule boundary.');
assert(aiTraderWorkerBridge.includes('25_000'), 'Exchange initialization timeout is missing.');
assert(aiTraderWorkerBridge.includes("exchange === 'hyperliquid'"), 'Hyperliquid credentials are not validated by the worker bridge.');
assert(aiTraderWorkerBridge.includes('Use the master account address, not the API wallet address.'), 'Hyperliquid account/API-wallet roles are not enforced.');
assert(
  aiTraderMain.includes('walletAddress: api')
    && aiTraderMain.includes('...(vaultAddress ? { vaultAddress } : {})')
    && aiTraderNativeRuntime.includes('walletAddress: candidate.accountAddress')
    && aiTraderNativeRuntime.includes('...(candidate.vaultAddress ? { vaultAddress: candidate.vaultAddress } : {})')
    && aiTraderWorkerBridge.includes('walletAddress: accountAddress')
    && aiTraderWorkerBridge.includes('vaultAddress: vaultAddress || undefined'),
  'Hyperliquid login/connect paths can still persist an empty wallet/vault credential.',
);
assert(
  aiTraderWorkerBridge.includes('normalizeHyperliquidCredentialStorage')
    && aiTraderWorkerBridge.includes('delete next.vaultAddress')
    && aiTraderWorkerBridge.includes('c.H._exchange = null')
    && aiTraderWorkerBridge.includes('cortexRepairHyperliquidWalletCredential(adapter)')
    && aiTraderWorkerBridge.includes('delete shared.vaultAddress')
    && aiTraderWorkerBridge.includes('shared.walletAddress = walletAddress'),
  'Reviewed Hyperliquid adapter can still miss walletAddress when vaultAddress is empty.',
);
assert(aiTraderWorkerBridge.includes("cortexElectronRequest('writeScreenshot'") && aiTraderWorkerBridge.includes('Yn.saveScreenshot = async'), 'The reviewed scheduler still writes screenshots through a browser directory handle.');
assert(aiTraderWorkerBridge.includes('Xn.saveImageToLocal = async') && aiTraderWorkerBridge.includes("cortexElectronRequest('cleanupScreenshots'"), 'Pick-top/history screenshot lifecycle is not Electron-owned.');
assert(aiTraderWorkerBridge.includes('pr.getSavedTabs = async () => cortexEnsureTradingViewMappings()'), 'The reviewed scheduler cannot resolve selected symbols without synthetic Chrome tabs.');
assert(aiTraderWorkerBridge.includes('nd.healthCheckOpenChartTab = async (tabId)') && aiTraderWorkerBridge.includes("? td.GOOD : td.MISSING_TAB"), 'The scheduler still runs the obsolete TradingView page-DOM health probe.');
assert(aiTraderWorkerBridge.includes('cortexLastChartCapture') && aiTraderWorkerBridge.includes('cortexLastInference'), 'Capture and Cortex-CLI inference failures remain invisible after the reviewed scheduler catches them.');
assert(aiTraderWorkerBridge.includes("attachmentCount: filteredAttachments.length"), 'Cortex CLI inference diagnostics cannot prove chart attachments reached the adapter.');
assert(
  aiTraderWorkerBridge.includes('function cortexIsBtcSymbol')
    && aiTraderWorkerBridge.includes('async function cortexEnsureBtcScreenshotInput(input)')
    && aiTraderWorkerBridge.includes('const preparedInput = await cortexEnsureBtcScreenshotInput(input)')
    && aiTraderWorkerBridge.includes("if (!currentIsBtc) addAttachment('btc', btcImage, btcMetadata)")
    && aiTraderWorkerBridge.includes('if (Yn.state) Yn.state.isUseBtcUrl = true'),
  'Reviewed scheduler decisions do not enforce current-symbol plus BTC screenshots while avoiding duplicate BTC jobs.',
);
assert(
  aiTraderWorkerBridge.includes('const tabs = await cortexEnsureTradingViewMappings(targets)')
    && aiTraderWorkerBridge.includes('const wantsBtcContext = symbols.some((symbol) => !cortexIsBtcSymbol(symbol))'),
  'TradingView MCP mappings/open-chart setup can still omit required BTC context.',
);
assert(
  aiTraderMain.includes('function withRequiredBtcContext')
    && aiTraderMain.includes("case 'openCharts':")
    && aiTraderMain.includes('tradingView.openCharts(withRequiredBtcContext(payload))'),
  'Direct AI Trader chart opening can still bypass required BTC context.',
);
assert(aiTraderWorkerBridge.includes("type: 'cortex_structured_output'") && aiTraderWorkerBridge.includes('result: args'), 'Successful Cortex CLI history does not retain its structured tool result.');
assert(aiTraderWorkerBridge.includes('_reviewedCliFailureHistoryInstalled') && aiTraderWorkerBridge.includes('await Yn.addGPTResponse(input.job.id'), 'Failed Cortex CLI attempts do not retain prompt/chart history for the reviewed popup.');
assert(aiTraderWorkerBridge.includes('async recordSchedulerFailure(job, error)') && aiTraderWorkerBridge.includes('cortexScreenshotRefs'), 'Pre-inference scheduler failures cannot retain their prompt/chart history.');
assert(aiTraderEngineProcess.includes("hostRequest('writeScreenshot'") && aiTraderEngineProcess.includes("hostRequest('deleteScreenshots'"), 'The Electron utility process does not expose its bounded screenshot host transport.');
assert(
  aiTraderEngineProcess.includes('USE_MAIN_CONTEXT_DEFAULT_LOADER')
    && aiTraderEngineProcess.includes('function runExtensionScript(source, filename)')
    && aiTraderEngineProcess.includes('importModuleDynamically: vmDynamicImportLoader')
    && !aiTraderEngineProcess.includes("vm.runInThisContext(patched, { filename: backgroundPath })"),
  'The AI Trader utility VM cannot run reviewed bundle paths that use dynamic import during order placement.',
);
assert(
  aiTraderWorkerBridge.includes("reason: 'adapter_create_order'")
    && aiTraderWorkerBridge.includes('cortexAssertExecutableAccountState(state)')
    && aiTraderWorkerBridge.includes('cortexVerifySchedulerOrderReadback')
    && aiTraderWorkerBridge.includes('cortexLastOrderReadback')
    && aiTraderWorkerBridge.includes('hyperliquidOrderReadback')
    && aiTraderWorkerBridge.includes('cortexLastOrderFailure'),
  'Reviewed scheduler order placement is not guarded by unified-account execution state, native readback, or durable failure storage.',
);
assert(
  aiTraderMain.includes("AI_TRADER_ORDER_FAILURE_LOG_FILE = 'ai-trader-order-failures.ndjson'")
    && aiTraderMain.includes('createNativeAiTraderOrderFailureLog(storageDir)')
    && aiTraderMain.includes("method === 'appendOrderFailureLog'")
    && aiTraderMain.includes('normalizeOrderFailureLogRecord')
    && aiTraderEngineProcess.includes('appendOrderFailureLog')
    && aiTraderWorkerBridge.includes("cortexElectronRequest('appendOrderFailureLog'")
    && aiTraderMain.includes("phase: 'execute_prepared_trade'"),
  'AI Trader trading failures are not written to a native UI-independent diagnostic log.',
);
assert(
  aiTraderNativeRuntime.includes('async function clearNativeConnectionError()')
    && aiTraderNativeRuntime.includes('/^(Order failed|Failed to close position)/i')
    && !aiTraderNativeRuntime.includes("symbolPricesLastUpdated: refreshedAt,\n      tradingError: '',"),
  'Native account refresh can still erase live order failures before the UI can inspect them.',
);
assert(
  aiTraderMain.includes('CONTROL_AUDIT_LOG_KEY')
    && aiTraderMain.includes('appendControlAuditLog')
    && aiTraderMain.includes('getConfigFromMcp')
    && aiTraderMain.includes('updateConfigFromMcp')
    && aiTraderMain.includes('updatePromptsFromMcp')
    && aiTraderMain.includes('selectProviderFromMcp')
    && aiTraderMain.includes('assertRealTradeAcknowledgement')
    && aiTraderMain.includes("SAVE_START_PAGE_FORM_DATA")
    && aiTraderMain.includes("UPDATE_GLOBAL_PROMPTS"),
  'AI Trader native control-plane writes are missing the audit log or reviewed prompt/form message path.',
);
assert(aiTraderPageBridge.includes('validateLogin()'), 'Native exchange form validation is missing.');
assert(aiTraderPageBridge.includes('LOGIN_TIMEOUT_MS = 30_000'), 'Native exchange form timeout is missing.');
assert(aiTraderPageBridge.includes("if (vaultAddress && !EVM_ADDRESS_RE.test(vaultAddress))"), 'Optional Hyperliquid vault validation rejects an empty vault.');
assert(aiTraderPageBridge.includes('API wallet / signer address'), 'Aster credential roles are not explained in the native form.');
assert(aiTraderPageBridge.includes('Account / public address'), 'Hyperliquid account address role is not explained in the native form.');
assert(aiTraderPageBridge.includes('__cortexAiTraderLoginError'), 'Native login errors have no visible page hook.');
assert(aiTraderPageBridge.includes("fieldLabel('LLM source')") && aiTraderPageBridge.includes("'Cortex LLM CLI'"), 'Restored settings page is missing the API-key/CLI source selector.');
assert(aiTraderPageBridge.includes('Include raw OHLCV bars') && aiTraderPageBridge.includes('Use TradingView MCP for raw OHLCV bars') && aiTraderPageBridge.includes('includeOhlcvCheckbox.checked') && aiTraderPageBridge.includes("ohlcvSourceCheckbox.checked ? 'tradingview_mcp' : 'hyperliquid'"), 'Restored settings page is missing the optional raw OHLCV controls.');
assert(aiTraderPageBridge.includes('function llmSettingsAnchor') && aiTraderPageBridge.includes("field('Tradingview Symbol URL')"), 'Native LLM settings are not anchored near the visible TradingView inputs.');
assert(aiTraderPageBridge.includes("bridge.updateConfig({ inferenceSource: 'cortex_cli' })"), 'CLI selection is not persisted through Cortex settings.');
assert(aiTraderPageBridge.includes("save({ acceptDisclosure: requested })") && aiTraderPageBridge.includes('renderDisclosureState()'), 'CLI disclosure acceptance/revocation is not visibly persisted.');
assert(aiTraderPageBridge.includes('configured; checking live state') && aiTraderPageBridge.includes('configured; checking live catalog'), 'Configured CLI state disappears while slow live probes run.');
assert(aiTraderPageBridge.includes("new URL('../options.html', scriptUrl)") && aiTraderPageBridge.includes('location.replace(nativeOptionsUrl)'), 'Native settings reload can resolve a BrowserRouter file path instead of options.html.');
assert(aiTraderPageBridge.includes('if (llmMounted && !document.getElementById(llmSettingsId))') && !aiTraderPageBridge.includes("&& !document.querySelector('input[name=\"aiAuthMode\"]')"), 'Native LLM settings cannot remount after the reviewed page re-renders.');
assert(!aiTraderPageBridge.includes("button.dataset.cortexAiTraderAction = 'analyze'") && !aiTraderPageBridge.includes("button.textContent = '🔎 Analyze Charts'"), 'The reviewed Start Trading action is still replaced by an analysis-only action.');
assert(aiTraderPageBridge.includes('scheduler, Ask AI, quality checks, and trade-decision flow'), 'CLI settings do not disclose the restored legacy trading flow.');
assert(aiTraderPageBridge.includes('__cortexAiTraderFilesystem') && aiTraderPageBridge.includes("callLlmUi('readScreenshots'"), 'The reviewed page cannot read its Electron-owned screenshot history.');
assert(aiTraderPageBridge.includes("callLlmUi('startCodexLogin'") && aiTraderPageBridge.includes("callLlmUi('getCodexLogin'"), 'AI Trader settings cannot recover a rejected Codex CLI login.');
assert(aiTraderPageBridge.includes('permission: async () => true'), 'The native page still depends on a user-selected screenshot folder.');
assert(aiTraderPageBridge.includes("method === 'listProviders' || method === 'listModels'") && aiTraderPageBridge.includes('90_000'), 'Provider/model readiness still times out before its internal probe budget.');
assert(!aiTraderPageBridge.includes('launchRuntimeHashPrefix') && !aiTraderPageBridge.includes("new URL('/api/ai-trader/legacy-storage'"), 'Native AI Trader page still bootstraps through the extension loopback transport.');
assert(aiTraderNativeBootstrap.includes('globalThis.cortexAiTraderLegacy'), 'Native reviewed page does not use its Electron preload bridge.');
assert(aiTraderNativeBootstrap.includes('bridge.storage(area, operation') && aiTraderNativeBootstrap.includes('bridge.message(message)'), 'Native reviewed page does not route storage/messages through Electron IPC.');
assert(aiTraderNativeBootstrap.includes("typeof args.at(-1) === 'function'") && aiTraderNativeBootstrap.includes('callback(result)'), 'Reviewed callback-style storage calls are not preserved by the native adapter.');
assert(aiTraderNativeBootstrap.includes("bridge.storage('local', 'changes'"), 'Native storage change events are not bridged back to the reviewed page.');
assert(!aiTraderPageBridge.includes('chrome.runtime.connect'), 'The restored page still depends on Electron extension-page runtime IPC.');
assert(aiTraderMain.includes('createNativeAiTraderStorage(storageDir)') && aiTraderMain.includes("AI_TRADER_NATIVE_STORAGE_FILE = 'ai-trader-native-storage.json'"), 'Reviewed UI state is not owned by native Electron storage.');
assert(aiTraderMain.includes('currentBalance: { free: 0, total: 0, used: 0 }'), 'Native page can start without the reviewed balance shape.');
assert(
  aiTraderMain.includes("LEGACY_UI_MESSAGE_POLICIES[message.type] !== 'electron_engine'")
  && aiTraderMain.includes("await invokeWorker('legacyUiMessage', message)")
  && aiTraderMain.includes("message.type === 'LOGIN'")
  && aiTraderMain.includes('.then(() => nativeRuntime.refreshAll())')
  && aiTraderMain.includes('.then(() => nativeRuntime.reloadSocket())'),
  'Reviewed UI actions are not delegated intact to the Electron utility engine with native login refresh.',
);
assert(
  aiTraderMain.includes("require('./private-state')") && aiTraderMain.includes('writePrivateFile(file, serialized') && aiTraderMain.includes('writePrivateFileInSharedDir(file, serialized'),
  'Native AI Trader storage is not written atomically with restrictive cross-platform permissions.',
);
assert(
  aiTraderMain.includes('let monitorSnapshotWriteFailed = false')
    && aiTraderMain.includes("console.warn('AI Trader monitor snapshot could not be updated; it will retry on the next account update.')"),
  'AI Trader monitor snapshot failures do not have a bounded retry warning.',
);
assert(aiTraderWorkerBridge.includes('async extensionStorage(input)') && aiTraderMain.includes('utility engine and UI both use the same Electron-owned storage file'), 'The Electron engine and reviewed UI do not share native storage.');
assert(aiTraderWorkerBridge.includes('CORTEX_LEGACY_MESSAGE_TYPES') && aiTraderWorkerBridge.includes('typeof Bd?.[type]'), 'Electron engine messages are not constrained to the exact reviewed handler table.');
assert(!browserMain.includes("'/api/ai-trader/legacy-storage'"), 'The obsolete extension-page storage loopback route is still reachable.');
assert(aiTraderWorkerBridge.includes("operation !== 'get'") && aiTraderWorkerBridge.includes('await area[operation]()'), 'Zero-argument extension storage reads are not preserved.');
assert(aiTraderNativeBootstrap.includes("Object.defineProperty(chromeObject, 'storage'") && aiTraderNativeBootstrap.includes("Object.defineProperty(chromeObject, 'runtime'"), 'Reviewed UI compatibility APIs are not installed by the native bootstrap.');
assert(aiTraderNativeBootstrap.includes("Object.defineProperty(chromeObject, 'tabs'") && aiTraderPreload.includes('openExternal:'), 'Reviewed external-link actions are not adapted to the native shell.');
assert(aiTraderMain.includes("START_SCRIPT: 'electron_engine'") && aiTraderMain.includes("ANALYZE_TRADES: 'electron_engine'") && aiTraderMain.includes("CANCEL_ORDER: 'electron_engine'"), 'Electron still removes or substitutes a reviewed AI Trader capability.');
assert(aiTraderMain.includes('createAiTraderNativeRuntime') && aiTraderMain.includes('nativeRuntime.createAnalysisSnapshot'), 'AI Trader snapshot construction is not Electron-owned.');
assert(aiTraderMain.includes('config.includeOhlcv === true') && aiTraderMain.includes("config.ohlcvSource === 'tradingview_mcp'") && aiTraderMain.includes('includeImage: includeCharts') && aiTraderMain.includes('includeOhlcv: includeTradingViewOhlcv') && aiTraderMain.includes('includeOhlcv: includeHyperliquidOhlcv'), 'AI Trader one-shot analysis does not route optional OHLCV context by source.');
assert(aiTraderNativeRuntime.includes("websocket: 'wss://api.hyperliquid.xyz/ws'") && aiTraderNativeRuntime.includes("websocket: 'wss://api.hyperliquid-testnet.xyz/ws'") && aiTraderNativeRuntime.includes("type: 'candleSnapshot'") && aiTraderNativeRuntime.includes('fetchHyperliquidOhlcvContexts'), 'Native Hyperliquid WebSocket and OHLCV endpoints are missing.');
assert(aiTraderNativeRuntime.includes("type: 'userAbstraction'") && aiTraderNativeRuntime.includes("type: 'spotClearinghouseState'"), 'Native Hyperliquid account reads are not account-abstraction aware.');
assert(aiTraderNativeRuntime.includes('fetchOrderReadback') && aiTraderNativeRuntime.includes("type: 'orderStatus'") && aiTraderNativeRuntime.includes("type: 'userFillsByTime'"), 'Native Hyperliquid order readback is missing.');
assert(aiTraderNativeRuntime.includes('controlAuditLog: Array.isArray(stored.cortexControlAuditLog)') && aiTraderNativeRuntime.includes('cortexControlAuditLog'), 'Native runtime status does not expose the control audit log.');
assert(aiTraderMain.includes("method === 'hyperliquidExecutionState'") && aiTraderMain.includes("method === 'hyperliquidOrderReadback'"), 'AI Trader utility engine cannot request native Hyperliquid execution/readback state.');
assert(aiTraderEngineProcess.includes('hyperliquidExecutionState') && aiTraderEngineProcess.includes('hyperliquidOrderReadback'), 'AI Trader utility process host transport is missing Hyperliquid execution/readback methods.');
assert(aiTraderWorkerBridge.includes('cortexPatchHyperliquidAdapter') && aiTraderWorkerBridge.includes('cortexAssertExecutableAccountState') && aiTraderWorkerBridge.includes('hyperliquidOrderReadback'), 'Reviewed order submission is not unified-account aware or readback verified.');
assert(
  aiTraderWorkerBridge.includes('function cortexDisableLegacyExchangeSocket(socketClass)')
  && aiTraderWorkerBridge.includes('cortexDisabledRenewSocket')
  && aiTraderWorkerBridge.includes('cortexDisabledHandleSocketError')
  && aiTraderWorkerBridge.includes('cortexDisableLegacyExchangeSocket(Id)'),
  'The reviewed bundle socket manager is not disabled, so it can reopen a competing Hyperliquid feed.',
);
// The prototype patch only binds before the first instance exists, and the
// reviewed constructor binds these methods per instance. The bridge is injected
// at `let Nd=null;`, so the class declaration must precede that anchor.
assert(
  background.indexOf('class Id extends') >= 0
  && background.indexOf('class Id extends') < background.indexOf('let Nd=null;const Bd={'),
  'The reviewed socket class no longer precedes the Cortex bridge anchor, so disabling its prototype would silently no-op.',
);
assert(
  aiTraderEngineProcess.includes("HOST_OWNED_STORAGE_KEYS = new Set(['socketState'])")
  && aiTraderEngineProcess.includes('withoutHostOwnedKeys'),
  'The reviewed engine can still publish the Electron-owned socketState flag.',
);
assert(
  aiTraderNativeRuntime.includes('...(connected ? { socketState: true } : {})'),
  'The native runtime does not re-assert socketState, so a stray write would leave the status indicator stuck.',
);
for (const subscription of ["type: 'allMids'", "type: 'clearinghouseState'", "type: 'openOrders'", "type: 'userFills'"]) {
  assert(aiTraderNativeRuntime.includes(subscription), `Native Hyperliquid socket is missing ${subscription}.`);
}
assert(aiTraderNativeRuntime.includes("socketSend({ method: 'ping' }") && aiTraderNativeRuntime.includes('RECONNECT_DELAYS_MS'), 'Native Hyperliquid heartbeat/reconnect policy is missing.');
assert(aiTraderPageBridge.includes("message?.type === 'OPEN_CHART_TABS'") && aiTraderPageBridge.includes("callLlmUi('openCharts'"), 'Restored Open charts action does not delegate to TradingView MCP.');
assert(aiTraderPageBridge.includes("textContent || '').trim() !== 'Open charts'") && aiTraderPageBridge.includes('event.stopImmediatePropagation()'), 'Cortex CLI cannot open charts when the reviewed legacy socket disables its button.');
assert(aiTraderPageBridge.includes('selectedSymbolsFromPage()'), 'Restored Open charts cannot recover the visible React-only symbol selection.');
assert(aiTraderPageBridge.includes("method === 'openCharts' || method === 'installTradingView'") && aiTraderPageBridge.includes('45_000') && aiTraderPageBridge.includes('25_000'), 'TradingView MCP and installer page requests have no bounded UI timeout.');
assert(aiTraderPageBridge.includes("button.textContent = 'Opening charts…'") && aiTraderPageBridge.includes("showNotice('Opening the selected symbols through TradingView MCP…', 'info')"), 'Restored Open charts provides no immediate visible progress.');
assert(aiTraderPageBridge.includes("'success'") && aiTraderPageBridge.includes('position: \'fixed\''), 'TradingView MCP results are not rendered as a self-contained visible notice.');
assert(aiTraderPageBridge.includes("label: 'Install TradingView'") && aiTraderPageBridge.includes("callLlmUi('installTradingView')"), 'Missing TradingView Desktop does not offer the managed installer action.');
assert(aiTraderPageBridge.includes('TradingView installer opened.') && aiTraderMain.includes("case 'installTradingView'"), 'Restored AI Trader UI does not reconcile the TradingView installer result.');
assert(aiTraderMain.includes('api.installTradingView(signal)') && aiTraderApiClient.includes("body: { action: 'download-tradingview' }") && aiTraderApiClient.includes("body: { action: 'open-tradingview-installer' }"), 'AI Trader does not reuse the bounded Dopamine TradingView installer flow.');
assert(aiTraderMain.includes("case 'startCodexLogin'") && aiTraderApiClient.includes('startCodexLogin:') && aiTraderApiClient.includes('getCodexLogin:'), 'AI Trader settings do not reuse the bounded Cortex Codex device-login flow.');
assert(aiTraderMain.includes("AI_TRADER_NATIVE_SCREENSHOT_FOLDER = 'ai-trader-screenshots'") && aiTraderMain.includes('createNativeAiTraderScreenshotStore(storageDir)'), 'AI Trader screenshot persistence is not owned by Electron.');
assert(aiTraderMain.includes('filePermissionAnchor') && aiTraderMain.includes("split(screenshotReadAnchor).join(' globalThis.__cortexAiTraderFilesystem.read('"), 'The prepared reviewed UI still reaches the browser File System Access path.');
new Script(aiTraderPageBridge, { filename: 'ai-trader-page-bridge.js' });
new Script(aiTraderNativeBootstrap, { filename: 'ai-trader-native-bootstrap.js' });
const aiTraderModule = require(path.join(root, 'electron', 'ai-trader-main.js')) as {
  createAiTraderController(input: Record<string, unknown>): { dispose(): void };
  __testUtils: {
    legacyUiMessagePolicies: Record<string, string>;
    createNativeAiTraderInstallState(storageDir: string, readLegacyStatus?: () => unknown): { status(): { installed: boolean }; install(): void; remove(): void };
    createNativeAiTraderScreenshotStore(storageDir: string): {
      write(input: { id: string; data: string }): { saved: boolean; id: string };
      read(ids: string[]): Record<string, string>;
      remove(ids: string[]): { removed: number };
      cleanup(input: { all?: boolean; before?: number }): { removed?: number; removedAll?: boolean };
      erase(): void;
    };
    createNativeAiTraderStorage(storageDir: string): {
      run(input: { area: 'local' | 'session'; operation: 'get' | 'set' | 'remove' | 'changes'; value?: unknown }): unknown;
    };
    createAiTraderMonitorSnapshotStore(snapshotDir: string): {
      write(snapshot: Record<string, unknown> | null): void;
      erase(): void;
    };
    normalizeNativeLoginPayload(input: Record<string, unknown>): Record<string, string>;
    prepareNativeAiTraderUi(storageDir: string, runtimePath: string): string;
  };
};
const aiTraderTestUtils = aiTraderModule.__testUtils as {
  legacyUiMessagePolicies: Record<string, string>;
  createNativeAiTraderInstallState(storageDir: string, readLegacyStatus?: () => unknown): { status(): { installed: boolean }; install(): void; remove(): void };
  createNativeAiTraderScreenshotStore(storageDir: string): {
    write(input: { id: string; data: string }): { saved: boolean; id: string };
    read(ids: string[]): Record<string, string>;
    remove(ids: string[]): { removed: number };
    cleanup(input: { all?: boolean; before?: number }): { removed?: number; removedAll?: boolean };
    erase(): void;
  };
  createNativeAiTraderStorage(storageDir: string): {
    run(input: { area: 'local' | 'session'; operation: 'get' | 'set' | 'remove' | 'changes'; value?: unknown }): unknown;
  };
  createAiTraderMonitorSnapshotStore(snapshotDir: string): {
    write(snapshot: Record<string, unknown> | null): void;
    erase(): void;
  };
  normalizeNativeLoginPayload(input: Record<string, unknown>): Record<string, string>;
  prepareNativeAiTraderUi(storageDir: string, runtimePath: string): string;
};
assert(Object.values(aiTraderTestUtils.legacyUiMessagePolicies).every((value) => value === 'electron_engine'), 'Electron message policy does not preserve every reviewed handler.');
const upstreamMessageTableStart = background.indexOf('const Bd={');
const upstreamMessageTableEnd = background.indexOf('RELOAD_WEBSOCKET:async', upstreamMessageTableStart);
const upstreamMessageTable = background.slice(upstreamMessageTableStart, upstreamMessageTableEnd + 2_000);
const upstreamMessageTypes = [...upstreamMessageTable.matchAll(/\b([A-Z][A-Z0-9_]+):async\b/g)].map((match) => match[1]);
assert(upstreamMessageTypes.length === 49, `Reviewed AI Trader message inventory changed (${upstreamMessageTypes.length}); audit the native policy.`);
assert(
  JSON.stringify([...new Set(upstreamMessageTypes)].sort()) === JSON.stringify(Object.keys(aiTraderTestUtils.legacyUiMessagePolicies).sort()),
  'Electron native message policy does not exactly cover the reviewed upstream UI-message table.',
);
const nativeStorageTestDir = await mkdtemp(path.join(tmpdir(), 'cortex-ai-trader-native-'));
try {
  const nativeInstall = aiTraderTestUtils.createNativeAiTraderInstallState(nativeStorageTestDir);
  assert(!nativeInstall.status().installed, 'Fresh native AI Trader install state is not empty.');
  nativeInstall.install();
  assert(nativeInstall.status().installed, 'Native AI Trader install marker was not persisted.');
  assertPrivateState(path.join(nativeStorageTestDir, 'ai-trader-native-install.json'), 'file');
  const firstStore = aiTraderTestUtils.createNativeAiTraderStorage(nativeStorageTestDir);
  assert(JSON.stringify(firstStore.run({ area: 'local', operation: 'get' })) === '{}', 'Fresh native AI Trader storage is not empty.');
  firstStore.run({ area: 'local', operation: 'set', value: { settings: { aiAuthMode: 'cortex_cli' } } });
  const stored = firstStore.run({ area: 'local', operation: 'get', value: ['settings'] }) as { settings?: { aiAuthMode?: string } };
  assert(stored.settings?.aiAuthMode === 'cortex_cli', 'Native AI Trader storage did not return a written value.');
  const storageChanges = firstStore.run({ area: 'local', operation: 'changes' }) as Array<{ areaName?: string; changes?: Record<string, unknown> }>;
  assert(storageChanges.length === 1 && storageChanges[0]?.areaName === 'local' && !!storageChanges[0]?.changes?.settings, 'Native AI Trader storage did not publish its change.');
  const secondStore = aiTraderTestUtils.createNativeAiTraderStorage(nativeStorageTestDir);
  const persisted = secondStore.run({ area: 'local', operation: 'get', value: 'settings' }) as { settings?: { aiAuthMode?: string } };
  assert(persisted.settings?.aiAuthMode === 'cortex_cli', 'Native AI Trader storage did not persist across controller instances.');
  assertPrivateState(path.join(nativeStorageTestDir, 'ai-trader-native-storage.json'), 'file');
  const normalizedLogin = aiTraderTestUtils.normalizeNativeLoginPayload({
    exChangeType: 'hyperliquid',
    api: '0x1111111111111111111111111111111111111111',
    secret: '2'.repeat(64),
    vaultAddress: '',
  });
  assert(normalizedLogin.walletAddress === normalizedLogin.api, 'Hyperliquid LOGIN did not mirror account address into walletAddress.');
  assert(!Object.prototype.hasOwnProperty.call(normalizedLogin, 'vaultAddress'), 'Hyperliquid LOGIN still persists an empty vaultAddress.');

  const screenshotStore = aiTraderTestUtils.createNativeAiTraderScreenshotStore(nativeStorageTestDir);
  const screenshotId = 'screenshot_verifier_1';
  screenshotStore.write({
    id: screenshotId,
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  });
  const storedScreenshot = screenshotStore.read([screenshotId]);
  assert(storedScreenshot[screenshotId]?.startsWith('data:image/png;base64,'), 'Native screenshot store did not return the saved chart image.');
  assertPrivateState(path.join(nativeStorageTestDir, 'ai-trader-screenshots', `${screenshotId}.image`), 'file');
  assertPrivateState(path.join(nativeStorageTestDir, 'ai-trader-screenshots'), 'directory');
  assert(screenshotStore.remove([screenshotId]).removed === 1, 'Native screenshot deletion did not remove the saved image.');

  const preparedUiDir = aiTraderTestUtils.prepareNativeAiTraderUi(nativeStorageTestDir, bundle);
  const preparedVendor = await readFile(path.join(preparedUiDir, 'js', 'vendor.js'), 'utf8');
  assert(!preparedVendor.includes('if(!await(0,F.mj)())return alert("You need provide File permission");'), 'Prepared native Start Trading still opens the browser folder picker.');
  assert(preparedVendor.includes('globalThis.__cortexAiTraderFilesystem.permission()'), 'Prepared native Start Trading does not use Electron screenshot storage readiness.');
  assert((preparedVendor.match(/globalThis\.__cortexAiTraderFilesystem\.read\(/g) || []).length === 2, 'Prepared native screenshot-history reads did not replace both browser filesystem call sites.');
  assert(!preparedVendor.includes('awaitglobalThis.__cortexAiTraderFilesystem') && (preparedVendor.match(/await globalThis\.__cortexAiTraderFilesystem\.read\(/g) || []).length === 2, 'Prepared native screenshot-history reads are not valid awaited calls.');
  assert(preparedVendor.includes('globalThis.__cortexAiTraderFilesystem.remove('), 'Prepared native screenshot cleanup still uses the browser filesystem.');
} finally {
  await rm(nativeStorageTestDir, { recursive: true, force: true });
}

const monitorSnapshotTestDir = await mkdtemp(path.join(tmpdir(), 'cortex-ai-trader-monitor-snapshot-'));
try {
  const sharedParent = path.join(monitorSnapshotTestDir, 'shared-state');
  await mkdir(sharedParent);
  if (process.platform !== 'win32') await chmod(sharedParent, 0o755);
  const sharedParentBefore = await sharedParentMetadata(sharedParent);
  const monitorStore = aiTraderTestUtils.createAiTraderMonitorSnapshotStore(sharedParent);
  monitorStore.write({ configured: true, address: '0x1111…1111' });
  const snapshotFile = path.join(sharedParent, 'ai-trader-monitor-snapshot.json');
  assert(await sharedParentMetadata(sharedParent) === sharedParentBefore, 'Writing the monitor snapshot changed the existing shared parent mode or ACL.');
  assertPrivateState(snapshotFile, 'file');
  const firstSnapshot = JSON.parse(await readFile(snapshotFile, 'utf8')) as { version?: number; snapshot?: { address?: string } };
  assert(firstSnapshot.version === 1 && firstSnapshot.snapshot?.address === '0x1111…1111', 'Monitor snapshot did not persist its expected wrapper.');

  const symlinkTarget = path.join(monitorSnapshotTestDir, 'state-root-target');
  await mkdir(symlinkTarget);
  if (process.platform !== 'win32') await chmod(symlinkTarget, 0o755);
  const symlinkTargetBefore = await sharedParentMetadata(symlinkTarget);
  const symlinkRoot = path.join(monitorSnapshotTestDir, 'state-root-link');
  try {
    await symlink(symlinkTarget, symlinkRoot, process.platform === 'win32' ? 'junction' : 'dir');
    const symlinkStore = aiTraderTestUtils.createAiTraderMonitorSnapshotStore(symlinkRoot);
    symlinkStore.write({ configured: true, address: '0x2222…2222' });
    const targetSnapshotFile = path.join(symlinkTarget, 'ai-trader-monitor-snapshot.json');
    assert(await sharedParentMetadata(symlinkTarget) === symlinkTargetBefore, 'Writing through a state-root symlink changed the target parent mode or ACL.');
    assertPrivateState(targetSnapshotFile, 'file');
    const linkedSnapshot = JSON.parse(await readFile(targetSnapshotFile, 'utf8')) as { snapshot?: { address?: string } };
    assert(linkedSnapshot.snapshot?.address === '0x2222…2222', 'Monitor snapshot did not write through the state-root symlink target.');
    symlinkStore.erase();
    let targetSnapshotExists = true;
    try { await access(targetSnapshotFile); } catch { targetSnapshotExists = false; }
    assert(!targetSnapshotExists, 'Monitor snapshot erase did not remove the symlink target file.');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) throw error;
  }

  await rm(snapshotFile, { force: true });
  const protectedFile = path.join(monitorSnapshotTestDir, 'must-not-replace.json');
  await writeFile(protectedFile, 'unchanged');
  try {
    await symlink(protectedFile, snapshotFile, 'file');
    let symlinkRejected = false;
    try { monitorStore.write({ configured: true }); } catch (error) { symlinkRejected = /symbolic link/.test(error instanceof Error ? error.message : String(error)); }
    assert(symlinkRejected, 'Monitor snapshot did not reject a target-file symlink.');
    assert(await readFile(protectedFile, 'utf8') === 'unchanged', 'Monitor snapshot followed a target-file symlink.');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) throw error;
  } finally {
    await rm(snapshotFile, { force: true });
  }

  const newPrivateParent = path.join(monitorSnapshotTestDir, 'new-private-parent');
  const newParentStore = aiTraderTestUtils.createAiTraderMonitorSnapshotStore(newPrivateParent);
  newParentStore.write({ configured: false });
  assertPrivateState(newPrivateParent, 'directory');
  assertPrivateState(path.join(newPrivateParent, 'ai-trader-monitor-snapshot.json'), 'file');
} finally {
  await rm(monitorSnapshotTestDir, { recursive: true, force: true });
}

const nativeRuntimeTestDir = await mkdtemp(path.join(tmpdir(), 'cortex-ai-trader-runtime-'));
try {
  const runtimeStore = aiTraderTestUtils.createNativeAiTraderStorage(nativeRuntimeTestDir);
  runtimeStore.run({
    area: 'local',
    operation: 'set',
    value: {
      keys: {
        exChangeType: 'hyperliquid',
        api: '0x1111111111111111111111111111111111111111',
        secret: '2'.repeat(64),
        vaultAddress: '',
      },
      cortexHyperliquidNetwork: 'testnet',
    },
  });
  const infoRequests: Array<Record<string, unknown>> = [];
  let abstractionResponse: unknown = 'default';
  let spotBalances: Array<Record<string, unknown>> = [];
  let closedFills: Array<Record<string, unknown>> = [];
  const responseFor = (body: Record<string, unknown>) => {
    if (body.type === 'userAbstraction') return abstractionResponse;
    if (body.type === 'spotClearinghouseState') return { balances: spotBalances };
    if (body.type === 'clearinghouseState') return {
      marginSummary: { accountValue: '110', totalMarginUsed: '10' },
      withdrawable: '100',
      assetPositions: [{ position: { coin: 'ETH', szi: '2', entryPx: '2000', positionValue: '4200', unrealizedPnl: '200', marginUsed: '400', leverage: { type: 'cross', value: 5 } } }],
    };
    if (body.type === 'frontendOpenOrders') return [{ coin: 'ETH', oid: 7, side: 'B', limitPx: '2050', sz: '1', timestamp: 1 }];
    if (body.type === 'allMids') return { ETH: '2100' };
    if (body.type === 'meta') return { universe: [{ name: 'ETH' }, { name: 'BTC' }] };
    if (body.type === 'userFills') return closedFills;
    if (body.type === 'userFillsByTime') return [];
    if (body.type === 'orderStatus') return { status: 'order', order: { status: 'open', order: { coin: 'ETH', oid: 7, side: 'B', limitPx: '2050', sz: '1' } } };
    if (body.type === 'candleSnapshot') {
      const req = body.req && typeof body.req === 'object' && !Array.isArray(body.req) ? body.req as Record<string, unknown> : {};
      const endTime = Number(req.endTime || Date.now());
      const interval = String(req.interval || '15m');
      const amount = Number(interval.replace(/[^0-9]/g, '')) || 15;
      const unit = interval.endsWith('h') ? 3_600_000 : interval.endsWith('d') ? 86_400_000 : 60_000;
      const intervalMs = amount * unit;
      return [
        { t: endTime - intervalMs * 2, T: endTime - intervalMs, s: 'ETH', i: interval, o: '2090.5', c: '2100.25', h: '2110.5', l: '2080.25', v: '123.456', n: 12 },
        { t: endTime - intervalMs, T: endTime + 1, s: 'ETH', i: interval, o: '2100.25', c: '2115.75', h: '2120.25', l: '2095.25', v: '456.789', n: 18 },
      ];
    }
    if (body.type === 'metaAndAssetCtxs') return [
      { universe: [{ name: 'ETH' }, { name: 'BTC' }] },
      [
        { markPx: '2100', oraclePx: '2099', funding: '0.0001', openInterest: '200', dayNtlVlm: '500000', prevDayPx: '2000' },
        { markPx: '60000', oraclePx: '60010', funding: '0.00005', openInterest: '100', dayNtlVlm: '900000', prevDayPx: '59000' },
      ],
    ];
    if (body.type === 'l2Book') return { levels: [[{ px: '2099' }], [{ px: '2101' }]] };
    throw new Error(`Unexpected Hyperliquid info request: ${String(body.type)}`);
  };
  const fetchImpl = async (url: string, input: { body?: string }) => {
    assert(url === 'https://api.hyperliquid-testnet.xyz/info', 'Native runtime used the wrong Hyperliquid info endpoint.');
    const body = JSON.parse(String(input.body || '{}')) as Record<string, unknown>;
    infoRequests.push(body);
    const data = responseFor(body);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(data),
    };
  };
  class MockWebSocket {
    static instances: MockWebSocket[] = [];
    readyState = 0;
    sent: Array<Record<string, unknown>> = [];
    listeners = new Map<string, Array<(event?: unknown) => void>>();
    constructor(public url: string, public options?: Record<string, unknown>) { MockWebSocket.instances.push(this); }
    addEventListener(event: string, listener: (value?: unknown) => void) {
      this.listeners.set(event, [...(this.listeners.get(event) || []), listener]);
    }
    emit(event: string, value?: unknown) {
      if (event === 'open') this.readyState = 1;
      for (const listener of this.listeners.get(event) || []) listener(value);
    }
    send(value: string) { this.sent.push(JSON.parse(value) as Record<string, unknown>); }
    close() { this.readyState = 3; this.emit('close', { code: 1000, reason: 'test close' }); }
  }
  const nativeRuntimeModule = require(path.join(root, 'electron', 'ai-trader-native-runtime.js')) as {
    createAiTraderNativeRuntime(input: Record<string, unknown>): {
      createAnalysisSnapshot(input: Record<string, unknown>): Promise<Record<string, any>>;
      accountSnapshot(): Record<string, unknown>;
      fetchMyTrades(input?: Record<string, unknown>): Promise<unknown[]>;
      fetchOrderReadback(input: Record<string, unknown>): Promise<Record<string, any>>;
      reloadSocket(): Promise<unknown>;
      destroySocket(): Promise<Record<string, unknown>>;
      setRiskPolicy(input: Record<string, unknown>): Promise<Record<string, unknown>>;
      status(): Promise<Record<string, any>>;
      dispose(): Promise<void>;
    };
  };
  const nativeRuntime = nativeRuntimeModule.createAiTraderNativeRuntime({
    storage: runtimeStore,
    fetchImpl,
    WebSocketImpl: MockWebSocket,
    setTimeoutImpl: () => ({ unref() {} }),
    clearTimeoutImpl: () => {},
    setIntervalImpl: () => ({ unref() {} }),
    clearIntervalImpl: () => {},
  });
  await nativeRuntime.setRiskPolicy({
    minimumConfidence: 60,
    maxLeverage: 5,
    maxNotionalUsdPerSymbol: 100,
    maxTotalNotionalUsd: 250,
    maxPositionPctOfFreeBalance: 5,
    maxSlippageBps: 50,
    orderType: 'market',
  });
  const snapshot = await nativeRuntime.createAnalysisSnapshot({ symbols: ['ETH/USDC:USDC'], executionMode: 'analysis_only' });
  closedFills = [
    { coin: 'ETH', time: 1_700_000_000_000, px: '2200', sz: '1', side: 'A', closedPnl: '40', fee: '1.25', feeToken: 'USDC', dir: 'Close Long', oid: 18, tid: 20 },
    { coin: 'ETH', time: 1_700_000_060_000, px: '2180', sz: '1', side: 'A', closedPnl: '-10', fee: '0.75', feeToken: 'USDC', dir: 'Close Long', oid: 19, tid: 21 },
  ];
  await nativeRuntime.fetchMyTrades();
  const monitorSnapshot = nativeRuntime.accountSnapshot() as Record<string, any>;
  assert(monitorSnapshot.address === '0x1111…1111' && !JSON.stringify(monitorSnapshot).includes('"secret"') && !JSON.stringify(monitorSnapshot).includes('2'.repeat(64)), 'AI Trader monitor snapshot exposes an unmasked or private credential.');
  assert(monitorSnapshot.readOnly === true && Array.isArray(monitorSnapshot.positions), 'AI Trader monitor snapshot is missing read-only account data.');
  assert(monitorSnapshot.monitorStatus === 'live' && monitorSnapshot.equityHistory?.length === 1, 'AI Trader monitor snapshot is missing live-state or bounded equity history.');
  assert(monitorSnapshot.recentClosedFills?.length === 2 && monitorSnapshot.coinStats?.[0]?.netPnl === 28 && monitorSnapshot.coinStats?.[0]?.wins === 1 && monitorSnapshot.coinStats?.[0]?.losses === 1, 'AI Trader monitor fill statistics are not net of fees.');
  assert(snapshot.snapshot?.markets?.[0]?.markPrice === 2100, 'Native snapshot did not normalize the Hyperliquid mark price.');
  assert(snapshot.snapshot?.markets?.[0]?.bid === 2099 && snapshot.snapshot?.markets?.[0]?.ask === 2101, 'Native snapshot did not bind the live order book.');
  assert(snapshot.snapshot?.account?.balance?.free === 100 && snapshot.snapshot?.account?.positions?.length === 1, 'Native snapshot did not bind account state.');
  assert(snapshot.snapshot?.account?.accountMode === 'standard' && snapshot.snapshot?.account?.balanceSource === 'clearinghouseState', 'Native snapshot did not record standard account mode/source.');
  assert(typeof snapshot.snapshot?.account?.accountStateRevision === 'string' && snapshot.snapshot.account.accountStateRevision.length === 24, 'Native snapshot did not record an account-state revision.');
  assert(snapshot.snapshot?.ohlcvContexts?.length === 0, 'Native snapshot did not initialize empty OHLCV contexts.');
  assert(!infoRequests.some((request) => request.type === 'candleSnapshot'), 'Native snapshot unexpectedly requested OHLCV bars when disabled.');
  assert(infoRequests.some((request) => request.type === 'userAbstraction') && infoRequests.some((request) => request.type === 'metaAndAssetCtxs') && infoRequests.some((request) => request.type === 'l2Book'), 'Native snapshot is missing account/market-context reconciliation.');
  const ohlcvSnapshot = await nativeRuntime.createAnalysisSnapshot({ symbols: ['ETH/USDC:USDC'], executionMode: 'analysis_only', includeOhlcv: true, timeframe: '15' });
  const candleSnapshotRequest = infoRequests.find((request) => request.type === 'candleSnapshot') as Record<string, any> | undefined;
  assert(candleSnapshotRequest?.req?.interval === '15m', 'Native OHLCV snapshot did not normalize the TradingView timeframe to Hyperliquid intervals.');
  assert(ohlcvSnapshot.snapshot?.ohlcvContexts?.length === 1 && ohlcvSnapshot.snapshot?.ohlcvContexts?.[0]?.source === 'hyperliquid', 'Native snapshot did not attach Hyperliquid OHLCV context.');
  assert(ohlcvSnapshot.snapshot?.ohlcvContexts?.[0]?.barCount === 1 && ohlcvSnapshot.snapshot?.ohlcvContexts?.[0]?.bars?.[0]?.close === 2100.25, 'Native Hyperliquid OHLCV bars were not normalized correctly.');
  const readback = await nativeRuntime.fetchOrderReadback({ symbol: 'ETH/USDC:USDC', orderId: 7, submittedAt: 1 });
  assert(readback.verified === true && readback.status === 'open', 'Native order readback did not verify the submitted order.');
  abstractionResponse = 'unifiedAccount';
  spotBalances = [{ coin: 'USDC', token: 0, total: '500', hold: '25' }];
  const unifiedSnapshot = await nativeRuntime.createAnalysisSnapshot({ symbols: ['ETH/USDC:USDC'], executionMode: 'analysis_only' });
  assert(unifiedSnapshot.snapshot?.account?.accountMode === 'unified', 'Native snapshot did not detect Hyperliquid unified account mode.');
  assert(unifiedSnapshot.snapshot?.account?.balanceSource === 'spotClearinghouseState', 'Unified account balance did not come from spotClearinghouseState.');
  assert(unifiedSnapshot.snapshot?.account?.balance?.free === 475 && unifiedSnapshot.snapshot?.account?.collateral?.hold === 25, 'Unified account collateral was not normalized from spot holds.');
  assert(unifiedSnapshot.snapshot?.ohlcvContexts?.length === 0, 'Unified snapshot did not initialize empty OHLCV contexts.');
  await nativeRuntime.reloadSocket();
  const socket = MockWebSocket.instances.at(-1);
  assert(socket?.url === 'wss://api.hyperliquid-testnet.xyz/ws', 'Native runtime used the wrong Hyperliquid WebSocket endpoint.');
  socket?.emit('open');
  await Promise.resolve();
  const subscriptions = socket?.sent.filter((message) => message.method === 'subscribe').map((message) => (message.subscription as { type?: string })?.type);
  assert(subscriptions?.join(',') === 'allMids,clearinghouseState,openOrders,userFills', 'Native socket subscriptions changed without review.');
  const stopped = await nativeRuntime.destroySocket();
  assert(stopped.success === true, 'Native socket did not stop deterministically.');
  const runtimeStatus = await nativeRuntime.status();
  assert(runtimeStatus.socket?.phase === 'stopped', 'Native socket state was not persisted after stop.');
  await nativeRuntime.dispose();
} finally {
  await rm(nativeRuntimeTestDir, { recursive: true, force: true });
}

const nativeLogoutTestDir = await mkdtemp(path.join(tmpdir(), 'cortex-ai-trader-logout-'));
const uiHandlers = new Map<string, (event: { sender: { id: number } }, input?: unknown) => Promise<unknown>>();
let mockWindow: {
  webContents: { id: number; send(): void; setWindowOpenHandler(): void };
  isDestroyed(): boolean; setMenu(): void; on(): void; once(event: string, listener: () => void): void;
  close(): void; destroy(): void; setTitle(): void; show(): void; focus(): void; loadFile(): Promise<void>;
} | null = null;
class MockAiTraderWindow {
  webContents = { id: 73, send() {}, setWindowOpenHandler() {} };
  destroyed = false;
  constructor() { mockWindow = this; }
  isDestroyed() { return this.destroyed; }
  setMenu() {}
  on() {}
  once(event: string, listener: () => void) { if (event === 'ready-to-show') listener(); }
  close() { this.destroyed = true; }
  destroy() { this.destroyed = true; }
  setTitle() {}
  show() {}
  focus() {}
  async loadFile() {}
}
class MockAiTraderUtilityChild extends EventEmitter {
  private hostInvocations = new Map<string, string>();
  constructor() {
    super();
    queueMicrotask(() => this.emit('message', { type: 'engine-ready', ready: { ready: true, version: '1.0.148' } }));
  }
  postMessage(message: { type?: string; id?: string; method?: string; payload?: Record<string, unknown>; ok?: boolean; result?: unknown; error?: string }) {
    if (message.type === 'invoke' && message.method === 'extensionStorage') {
      const hostId = `host_${message.id}`;
      this.hostInvocations.set(hostId, String(message.id));
      queueMicrotask(() => this.emit('message', { type: 'host-request', id: hostId, method: 'storage', payload: message.payload }));
      return;
    }
    if (message.type === 'invoke') {
      const result = message.method === 'legacyUiMessage' ? { success: true } : message.method === 'stop' ? { stopped: true } : { ready: true };
      queueMicrotask(() => this.emit('message', { type: 'invoke-result', id: message.id, ok: true, result }));
      return;
    }
    if (message.type === 'host-result') {
      const invokeId = this.hostInvocations.get(String(message.id));
      if (!invokeId) return;
      this.hostInvocations.delete(String(message.id));
      queueMicrotask(() => this.emit('message', { type: 'invoke-result', id: invokeId, ok: message.ok, result: message.result, error: message.error }));
    }
  }
  kill() { queueMicrotask(() => this.emit('exit', 0)); return true; }
}
const monitorFailureRoot = path.join(nativeLogoutTestDir, 'monitor-snapshot-failure');
await writeFile(monitorFailureRoot, 'not a directory');
const monitorWarnings: unknown[][] = [];
const originalConsoleWarn = console.warn;
const monitorCallbacks: { onAccountChange: ((snapshot: unknown) => void) | null } = { onAccountChange: null };
let logoutController: { dispose(): void } | null = null;
try {
  console.warn = (...values: unknown[]) => { monitorWarnings.push(values); };
  const logoutPackageRoot = path.join(nativeLogoutTestDir, 'package');
  await mkdir(path.join(logoutPackageRoot, 'current'), { recursive: true });
  const fixtureFs = require('node:fs');
  for (const entry of ['runtime', 'cortex-app.json', 'ai-trader-runtime.json']) fixtureFs.cpSync(path.join(aiTraderPayloadSource, entry), path.join(logoutPackageRoot, 'current', entry), { recursive: true });
  fixtureFs.writeFileSync(path.join(logoutPackageRoot, 'install-state.json'), JSON.stringify({ status: 'installed', version: '0.1.0', packageTrust: 'local-checkout' }));
  logoutController = aiTraderModule.createAiTraderController({
    packageRoot: logoutPackageRoot,
    BrowserWindow: MockAiTraderWindow,
    utilityProcess: { fork: () => new MockAiTraderUtilityChild() },
    ipcMain: {
      handle(channel: string, handler: (event: { sender: { id: number } }, input?: unknown) => Promise<unknown>) { uiHandlers.set(channel, handler); },
      removeHandler(channel: string) { uiHandlers.delete(channel); },
    },
    dialog: { async showMessageBox() { return { response: 0 }; } },
    shell: { async openExternal() {} },
    getMainWindow: () => null,
    getAppUrl: () => 'http://127.0.0.1:3100',
    internalBrowser: {
      getAppPluginStatus: () => ({ installed: true, loaded: false, open: false }),
      setAiTraderNativeHandlers() {},
    },
    storageDir: nativeLogoutTestDir,
    monitorSnapshotDir: monitorFailureRoot,
    uiToken: 'temporary-verifier-token',
    requireAppStoreSubscription: async () => ({ subscribed: true }),
    nativeRuntimeFactory: ({ onAccountChange }: { onAccountChange: (snapshot: unknown) => void }) => {
      monitorCallbacks.onAccountChange = onAccountChange;
      return {
        async refreshAll() { return { account: null, supportedPairs: [], trades: [] }; },
        async reloadSocket() { return { success: true, native: true }; },
        async destroySocket() { return { success: true, native: true }; },
        async dispose() {},
        async status() { return { socket: { phase: 'stopped', native: true } }; },
        connectionStatus() { return { phase: 'disconnected', socket: { phase: 'stopped', native: true } }; },
      };
    },
  });
  const monitorWarning = 'AI Trader monitor snapshot could not be updated; it will retry on the next account update.';
  const warningCount = () => monitorWarnings.length;
  const syncMonitorAccount = (snapshot: unknown) => {
    const onAccountChange = monitorCallbacks.onAccountChange;
    assert(typeof onAccountChange === 'function', 'AI Trader monitor callback was not connected.');
    onAccountChange(snapshot);
  };
  assert(warningCount() === 1 && monitorWarnings[0]?.join(' ') === monitorWarning, 'Initial monitor snapshot failure did not emit one generic warning.');
  syncMonitorAccount({ accountAddress: 'must-not-appear-in-logs' });
  syncMonitorAccount({ accountAddress: 'must-not-appear-in-logs' });
  assert(warningCount() === 1, 'Repeated monitor snapshot failures emitted more than one warning for one streak.');
  assert(!monitorWarnings.flat().join(' ').includes('must-not-appear-in-logs'), 'Monitor snapshot warning exposed account data.');
  await rm(monitorFailureRoot, { force: true });
  await mkdir(monitorFailureRoot);
  syncMonitorAccount({ configured: true });
  assertPrivateState(path.join(monitorFailureRoot, 'ai-trader-monitor-snapshot.json'), 'file');
  await rm(monitorFailureRoot, { recursive: true, force: true });
  await writeFile(monitorFailureRoot, 'not a directory again');
  syncMonitorAccount({ configured: true });
  assert(warningCount() === 2 && monitorWarnings[1]?.join(' ') === monitorWarning, 'A successful monitor snapshot did not reset the next failure warning streak.');
  await rm(monitorFailureRoot, { force: true });
  await mkdir(monitorFailureRoot);

  await uiHandlers.get('ai-trader-open')?.({ sender: { id: 0 } });
  const openedMockWindow = mockWindow as InstanceType<typeof MockAiTraderWindow> | null;
  assert(openedMockWindow?.webContents.id === 73, 'Native logout verifier did not open its dedicated window.');
  const event = { sender: { id: 73 } };
  const message = uiHandlers.get('ai-trader-ui:legacy-message');
  const storage = uiHandlers.get('ai-trader-ui:legacy-storage');
  assert(message && storage, 'Native logout IPC handlers are missing.');
  await message(event, { type: 'LOGIN', payload: { api: '0x1111111111111111111111111111111111111111', secret: '2'.repeat(64), exChangeType: 'hyperliquid' } });
  for (const type of ['CLEAR_JOBS_ONLY', 'CLEANUP_ALL_SCREENSHOTS', 'DESTROY_SOCKET']) {
    const result = await message(event, { type });
    assert((result as { success?: boolean })?.success === true, `${type} still waits for the unavailable worker.`);
  }
  await storage(event, { area: 'local', operation: 'remove', value: ['keys', 'currentPositions', 'openOrders', 'pnlHistories', 'currentPnLHistory'] });
  const afterLogout = await storage(event, { area: 'local', operation: 'get', value: 'keys' }) as { keys?: unknown };
  assert(!afterLogout.keys, 'Native logout did not remove the saved credential tuple.');
} finally {
  console.warn = originalConsoleWarn;
  logoutController?.dispose();
  await rm(nativeLogoutTestDir, { recursive: true, force: true });
}
for (const tool of ['tv_health_check', 'pane_set_layout', 'pane_list', 'pane_set_symbol', 'pane_focus', 'layout_list', 'tab_list', 'tab_new', 'tab_switch', 'chart_set_symbol', 'chart_set_timeframe', 'capture_screenshot']) {
  assert(tradingViewMcpClient.includes(`'${tool}'`), `TradingView MCP chart opener is missing ${tool}.`);
}
assert(aiTraderMain.includes('createTradingViewMcpClient') && aiTraderMain.includes('nativeRuntime.setCoinList') && !aiTraderMain.includes("invokeWorker('setCoinList'"), 'AI Trader coin selection still uses legacy worker chart tabs.');
assert(aiTraderMain.includes('captureChartsFromMcp') && browserMain.includes('aiTraderNativeHandlers.captureChartsFromMcp'), 'AI Trader MCP chart capture does not use TradingView Desktop.');
assert(aiTraderMain.includes('attachTradingViewCaptures(baseRequest, captures.captures, {') && aiTraderMain.includes("case 'analyze'"), 'Restored one-shot analysis does not bind TradingView MCP captures to a fresh snapshot.');
assert(dopamineInstaller.includes('https://github.com/tradesdontlie/tradingview-mcp.git'), 'Dopamine installer does not use the reviewed TradingView MCP upstream.');
assert(dopamineInstaller.includes('55534aab8c11f24655b7d8d4de82e6bece14c8b4'), 'TradingView MCP upstream revision is not pinned.');
assert(dopamineInstaller.includes("patch-tradingview-mcp.js'), root"), 'Dopamine install/repair does not apply the reviewed usable-chart-target integration patch.');
assert(tradingViewMcpPatch.includes('CORTEX_PATCH_USABLE_CHART_TARGET') && tradingViewMcpPatch.includes('Page.captureScreenshot'), 'TradingView MCP integration cannot distinguish a real chart target from a collapsed inactive surface.');
assert(tradingViewMcpPatch.includes('CORTEX_PATCH_CAPTURE_INDICATOR_LABELS') && tradingViewMcpPatch.includes('showStudyTitles') && tradingViewMcpPatch.includes('preserve_indicator_labels'), 'TradingView MCP integration cannot preserve indicator labels before screenshot capture.');
const tradingViewTestUtils = require(path.join(root, 'electron', 'tradingview-mcp-client.js')).__testUtils as {
  captureFilename(index: number, timestamp?: number, id?: string): string;
  layoutForCount(count: number): string;
  normalizeTimeframe(value: unknown): string | null;
  timeframeFromTradingViewUrl(value: unknown): string | null;
  normalizeCaptureChartsInput(input: Record<string, unknown>): {
    targets: Array<{ symbol: string; tradingViewSymbol: string; timeframe: string | null }>;
    timeframes: string[];
  };
  normalizeOpenChartsInput(input: Record<string, unknown>): {
    tradingViewSymbols: string[];
    primaryTradingViewSymbols: string[];
    primaryTradingViewTargets: Array<{ symbol: string; tradingViewSymbol: string; timeframe: string | null }>;
    layout: string;
    includedBtcContext: boolean;
    timeframes: string[];
  };
  openSymbolsInTabs(client: { callTool(request: { name: string; arguments: Record<string, unknown> }): Promise<unknown> }, symbols: Array<string | Record<string, unknown>>): Promise<{
    opened: string[];
    createdCount: number;
    reusedCount: number;
    error: string | null;
  }>;
  collapseTargetsBySymbol(targets: Array<{ symbol?: string; tradingViewSymbol?: string; timeframe?: string | null }>): Array<{ symbol?: string; tradingViewSymbol?: string; timeframe?: string | null }>;
  tabTargetKey(row: { symbol?: string; tradingViewSymbol?: string; timeframe?: string | null }): string;
  tabSymbolKey(row: { symbol?: string; tradingViewSymbol?: string; timeframe?: string | null }): string;
};
assert(tradingViewTestUtils.layoutForCount(1) === 's' && tradingViewTestUtils.layoutForCount(8) === '8', 'TradingView MCP pane layout mapping is invalid.');
assert(
  tradingViewTestUtils.captureFilename(0, 123, 'capture-a') !== tradingViewTestUtils.captureFilename(0, 123, 'capture-b'),
  'Concurrent TradingView captures can still overwrite one shared screenshot file.',
);
assert(tradingViewMcpClient.includes("callChecked(client, 'data_get_ohlcv'") && tradingViewMcpClient.includes('normalizeOhlcvBars'), 'AI Trader TradingView capture does not fetch raw OHLCV bars.');
assert(tradingViewMcpClient.includes('wait_for_render: true'), 'AI Trader can capture a TradingView chart before its symbol finishes rendering.');
assert(tradingViewMcpClient.includes('preserve_indicator_labels: true'), 'AI Trader TradingView capture does not request indicator label preservation.');
assert(tradingViewMcpClient.includes("region: 'full'") && tradingViewMcpClient.includes('size.height < 180'), 'AI Trader still accepts the pinned MCP helper canvas instead of a usable TradingView chart surface.');
assert(tradingViewMcpClient.includes('captureQueue.then(() => captureChartsNow(input))'), 'Parallel reviewed jobs can race TradingView symbol changes and capture the wrong chart.');
assert(tradingViewMcpClient.includes("callChecked(session.client, 'chart_set_timeframe'"), 'TradingView captures still inherit the Desktop chart timeframe.');
assert(tradingViewMcpClient.includes('captureChartsFromOpenTabs') && tradingViewMcpClient.includes("callChecked(client, 'tab_switch'") && tradingViewMcpClient.includes("captureMode: 'tabs'"), 'AI Trader chart capture does not prefer already-open TradingView tabs.');
assert(
  tradingViewMcpClient.includes("if (request.targets.length > 1)")
    && tradingViewMcpClient.includes('collapseTargetsBySymbol(request.targets)')
    && tradingViewMcpClient.includes('openSymbolsInTabs(session.client, tabTargets, { tabTargetsByKey })')
    && tradingViewMcpClient.includes("captureMode: 'tabs'"),
  'AI Trader multi-symbol chart capture still rotates one chart instead of opening dedicated tabs first.',
);
assert(
  tradingViewMcpClient.includes('await applyChartTarget(client, row);')
    && tradingViewMcpClient.includes('captures.push(await captureCurrentChart(client, mcpRoot, index, row, { includeImage, includeOhlcv }));'),
  'AI Trader matched-tab capture does not refresh the selected symbol/timeframe before screenshotting.',
);
assert(tradingViewMcpClient.includes("layout: 'tabs'") && tradingViewMcpClient.includes('usedTabMode: true'), 'AI Trader multi-symbol chart opening still uses one active chart instead of dedicated tabs.');
assert(aiTraderWorkerBridge.includes('`data:${attachment.mimeType};base64,${attachment.data}`'), 'Cortex CLI chart input discards the captured JPEG/PNG MIME type.');
assert(aiTraderWorkerBridge.includes("raw.startsWith('/9j/')") && aiTraderWorkerBridge.includes("raw.startsWith('iVBORw0KGgo')"), 'Raw reviewed chart captures are not classified by their actual image format.');
assert(aiTraderWorkerBridge.includes('ohlcvContexts') && aiTraderWorkerBridge.includes('normalizeTradingViewOhlcvContext'), 'Cortex CLI analysis snapshots do not carry raw OHLCV context.');
assert(aiTraderWorkerBridge.includes('cortexRequestedChartTimeframes') && aiTraderWorkerBridge.includes("timeframes: requestedTimeframes"), 'Cortex CLI inference does not request prompt-specific chart timeframes.');
const chartRequest = tradingViewTestUtils.normalizeOpenChartsInput({
  symbols: ['ETH/USDC:USDC'],
  isUseBtcUrl: true,
  symbolPrefix: 'HYPERLIQUID',
  url: 'https://www.tradingview.com/chart/?interval=15',
});
assert(chartRequest.layout === '2h' && chartRequest.includedBtcContext, 'TradingView MCP BTC context is not assigned a pane.');
assert(chartRequest.tradingViewSymbols.join(',') === 'HYPERLIQUID:BTCUSDC,HYPERLIQUID:ETHUSDC', 'TradingView MCP symbol mapping is invalid.');
assert(chartRequest.primaryTradingViewSymbols.join(',') === 'HYPERLIQUID:ETHUSDC', 'TradingView MCP limited-layout fallback does not prioritize the selected symbol.');
assert(chartRequest.primaryTradingViewTargets[0]?.timeframe === '15' && chartRequest.timeframes.join(',') === '15', 'TradingView MCP openCharts does not preserve the configured timeframe.');
assert(tradingViewTestUtils.normalizeTimeframe('4-hour') === '240' && tradingViewTestUtils.timeframeFromTradingViewUrl('https://www.tradingview.com/chart/?interval=5') === '5', 'TradingView MCP timeframe normalization is invalid.');
const multiTimeframeCapture = tradingViewTestUtils.normalizeCaptureChartsInput({
  symbols: ['BTC/USDC:USDC'],
  includeBtc: false,
  timeframes: ['5m', '15-minute'],
});
assert(
  multiTimeframeCapture.targets.map((row) => `${row.tradingViewSymbol}:${row.timeframe}`).join(',') === 'HYPERLIQUID:BTCUSDC:5,HYPERLIQUID:BTCUSDC:15',
  'TradingView MCP capture does not expand one symbol into requested multi-timeframe screenshots.',
);
const tabCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
const tabFallback = await tradingViewTestUtils.openSymbolsInTabs({
  async callTool(request) {
    tabCalls.push(request);
    const body = request.name === 'layout_list'
      ? { success: true, layouts: [{ name: 'Main layout' }] }
      : request.name === 'tab_list'
        ? { success: true, tabs: [] }
        : request.name === 'tab_new'
          ? { success: true, chart_id: `chart_${tabCalls.filter((call) => call.name === 'tab_new').length}` }
          : { success: true };
    return { isError: false, content: [{ type: 'text', text: JSON.stringify(body) }] };
  },
}, ['HYPERLIQUID:ETHUSDC', { symbol: 'SOL/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:SOLUSDC', timeframe: '15' }]);
assert(tabFallback.opened.length === 2 && tabFallback.error === null, 'TradingView one-pane fallback did not open every selected symbol.');
assert(tabCalls.some((call) => call.name === 'tab_list'), 'TradingView tab fallback does not inspect reusable chart tabs.');
assert(tabCalls.filter((call) => call.name === 'pane_set_layout').length === 2, 'TradingView tab fallback does not force each chart tab to a single pane before capture.');
assert(tabCalls.filter((call) => call.name === 'chart_set_symbol').length === 2 && tabCalls.filter((call) => call.name === 'chart_set_timeframe').length === 1, 'TradingView one-pane fallback did not use managed MCP tabs and timeframes.');
assert(tabCalls.filter((call) => call.name === 'tab_new').every((call) => call.arguments.layout === 'Main layout'), 'TradingView tab fallback did not reuse a saved layout.');
const reusedTabCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
const reusedTab = await tradingViewTestUtils.openSymbolsInTabs({
  async callTool(request) {
    reusedTabCalls.push(request);
    const body = request.name === 'tab_list'
      ? { success: true, tabs: [{ index: 3, id: 'tab-eth', title: 'ETHUSDC', url: 'https://www.tradingview.com/chart/example/?symbol=HYPERLIQUID:ETHUSDC', is_chart: true }] }
      : { success: true };
    return { isError: false, content: [{ type: 'text', text: JSON.stringify(body) }] };
  },
}, [{ symbol: 'ETH/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:ETHUSDC', timeframe: '5' }]);
assert(reusedTab.reusedCount === 1 && reusedTabCalls.every((call) => call.name !== 'tab_new'), 'TradingView tab reuse still opens a duplicate chart.');
assert(reusedTabCalls.some((call) => call.name === 'chart_set_symbol' && call.arguments.symbol === 'HYPERLIQUID:ETHUSDC'), 'TradingView tab reuse does not refresh the requested symbol before capture.');
assert(
  tradingViewTestUtils.tabTargetKey({ symbol: 'ETH/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:ETHUSDC', timeframe: '5' })
    === tradingViewTestUtils.tabTargetKey({ symbol: 'ETH/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:ETHUSDC', timeframe: '15' })
  && tradingViewTestUtils.collapseTargetsBySymbol([
    { symbol: 'ETH/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:ETHUSDC', timeframe: '5' },
    { symbol: 'ETH/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:ETHUSDC', timeframe: '15' },
    { symbol: 'BTC/USDC:USDC', tradingViewSymbol: 'HYPERLIQUID:BTCUSDC', timeframe: '5' },
  ]).length === 2,
  'TradingView tab reuse still treats one symbol as multiple independent tabs.',
);
assert(aiTraderPageBridge.includes('additional chart') && aiTraderPageBridge.includes('opened in separate tab'), 'TradingView pane limits have no visible restored-UI tab-fallback explanation.');
assert(aiTraderWorkerBridge.includes('Exchange did not acknowledge an order'), 'Trade execution does not require exchange acknowledgement.');
assert(aiTraderWorkerBridge.includes("adapter.fetchTicker((0, n.$l)('hyperliquid'"), 'Snapshot does not fetch a fresh pinned Hyperliquid ticker.');
assert(aiTraderWorkerBridge.includes(".replace(/\\b(?:0x)?[0-9a-fA-F]{64}\\b/g, '[redacted-private-key]')"), 'Worker error sanitizer does not redact bare private keys.');
const cortexBridgeAnchor = 'let Nd=null;const Bd={';
assert(background.includes(cortexBridgeAnchor), 'Reviewed AI Trader worker bridge anchor changed.');
const schedulerFailureAnchor = '}catch(e){(0,sd.E)(`background:utils:processSingleJob:${t.symbol}`,String(e)),mr.w.playSoundFailed().then().catch(),f&&(await Yn.updateJobStatus(f,u),await Yn.markJobAsDone(f))}}';
assert(background.split(schedulerFailureAnchor).length - 1 === 1, 'Reviewed scheduler failure-history anchor changed.');
assert(aiTraderEngineProcess.includes('recordSchedulerFailure(t,e)') && aiTraderEngineProcess.includes('schedulerFailurePatch'), 'Electron engine does not retain pre-inference scheduler failures.');
const loginSuccess = 'return await yd(),await wd(),{success:!0}';
const loginFailure = 'return(0,sd.E)("LOGIN_ERROR",String(t)),{success:!0,warning:"Login successful but failed to fetch initial data"}';
assert(background.includes(loginSuccess) && background.includes(loginFailure), 'Reviewed AI Trader login anchors changed.');
const patchedBackground = background.replace(
  cortexBridgeAnchor,
  `let Nd=null;${aiTraderWorkerBridge}\nconst Bd={`,
).replace(schedulerFailureAnchor, schedulerFailureAnchor.replace('}catch(e){', '}catch(e){await globalThis.__cortexAiTrader.recordSchedulerFailure(t,e),'));
assert(patchedBackground.includes(loginSuccess) && patchedBackground.includes(loginFailure), 'Electron engine changed the reviewed login handler semantics.');
new Script(patchedBackground, { filename: 'ai-trader-patched-background.js' });
const uiTimeout = 'async sendMessage(e,t=6e4){return new Promise((i,s)=>{';
const uiTimeoutPatched = 'async sendMessage(e,t="LOGIN"===e?.type?3e4:6e4){return new Promise((i,s)=>{';
const uiFailure = '}catch(e){}finally{S(!1)}}},b?"Logging in...":"Login"';
const uiFailurePatched = '}catch(e){globalThis.__cortexAiTraderLoginError?.(e)}finally{S(!1)}}},b?"Logging in...":"Login"';
assert(vendorBundle.includes(uiTimeout), 'Reviewed AI Trader login client timeout anchor changed.');
assert(vendorBundle.includes(uiFailure), 'Reviewed AI Trader login UI error anchor changed.');
const patchedVendor = vendorBundle
  .replace(uiTimeout, uiTimeoutPatched)
  .replace(uiFailure, uiFailurePatched);
assert(patchedVendor.includes('__cortexAiTraderLoginError?.(e)'), 'Installed login failures remain invisible.');
new Script(patchedVendor, { filename: 'ai-trader-patched-vendor.js' });
for (const tool of ['status', 'get_config', 'list_providers', 'list_provider_models', 'update_config', 'update_prompts', 'select_provider', 'test_provider', 'search_pairs', 'configure_coin_list', 'capture_charts', 'prepare_trade', 'execute_prepared_trade', 'cancel_order', 'close_position', 'update_tp_sl', 'stop']) {
  assert(mcpServer.includes(`name: '${tool}'`), `AI Trader MCP is missing ${tool}.`);
}
assert(mcpServer.includes("timeframes: args?.timeframes") && mcpServer.includes("capture.timeframe"), 'AI Trader MCP cannot request or label multi-timeframe chart captures.');
assert(mcpServer.includes("acknowledgement: { type: 'string', enum: ['EXECUTE_REAL_TRADES'] }"), 'Real-order acknowledgement gate is missing.');
assert(mcpServer.includes("Use get_config, list_providers, list_provider_models, update_config, update_prompts, select_provider, and test_provider"), 'AI Trader MCP instructions do not describe the new control-plane tools.');
assert(mcpServer.includes("bridge('ai-trader-prepare-trades'"), 'MCP prepare does not use the native plan registry.');
assert(mcpServer.includes("bridge('ai-trader-execute-prepared-trade'"), 'MCP execution does not use the native plan registry.');
assert(mcpServer.includes("bridge('ai-trader-get-config'") && mcpServer.includes("bridge('ai-trader-update-prompts'") && mcpServer.includes("bridge('ai-trader-cancel-order'"), 'MCP does not forward the new control-plane bridge actions.');
assert(browserMain.includes("case 'ai-trader-get-config'") && browserMain.includes("case 'ai-trader-update-config'") && browserMain.includes("case 'ai-trader-cancel-order'"), 'Internal browser is missing the new AI Trader control-plane bridge cases.');
assert(!mcpServer.includes('preparedPlans') && !mcpServer.includes("bridge('ai-trader-execute-trades'"), 'MCP retains a bypassable local plan registry or direct execution call.');
for (const providerSource of [claudeEngine, localEngine, antigravityRunner, grokRunner]) {
  assert(providerSource.includes('aiTraderMcpSpawnSpec'), 'A local provider does not receive the installed AI Trader capability.');
}
assert(codexHarness.includes('aiTrader:') && codexHarness.includes('aiTraderMcpSpawnSpec(input.prompt)'), 'The shared Codex/Meta harness lost the installed AI Trader capability.');
assert(codexEngine.includes("provider: 'codex'") && codexEngine.includes('codexHarnessCapabilities'), 'Codex no longer uses the shared capability harness.');
assert(metaEngine.includes("provider: 'meta'") && metaEngine.includes('codexHarnessCapabilities'), 'Meta no longer uses the shared capability harness.');
for (const api of ['tabs.captureTab', 'alarms.create', 'notifications.create', 'offscreen.createDocument']) {
  assert(browserMain.includes(`api === '${api}'`), `Native compatibility bridge is missing ${api}.`);
}
for (const api of ['tabs.captureTab', 'alarms.create', 'notifications.create', 'offscreen.createDocument']) {
  assert(shim.includes(`invokeBridge('${api}'`), `Worker compatibility shim is missing ${api}.`);
}
assert(shim.includes('__cortexEarlyAlarmListeners'), 'Alarm listeners registered before debugger attach are discarded.');
assert(shim.includes('__cortexEarlyNotificationClicked'), 'Notification listeners registered before debugger attach are discarded.');
assert(!shim.includes('const interval = setInterval'), 'The service-worker shim still depends on unavailable interval timers.');
assert(shim.includes("typeof globalThis.setTimeout !== 'function'") && shim.includes('globalThis.scheduler?.postTask'), 'Electron MV3 workers have no bounded timer compatibility layer.');

// Exercise the MCP contract against a fake authenticated native bridge. This
// proves the capability is advertised, prepare has no side effect, execution
// delegates prepare and execute to Electron's authenticated native registry.
const bridgeActions: string[] = [];
const bridgeToken = 'verification-token';
const fakeBridge = createServer((req, res) => {
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const body = JSON.parse(raw || '{}') as { action?: string };
    assert(req.headers['x-cortex-ai-trader-token'] === bridgeToken, 'MCP omitted its native bridge token.');
    bridgeActions.push(String(body.action || ''));
    res.setHeader('content-type', 'application/json');
    if (body.action === 'ai-trader-prepare-trades') {
      res.end(JSON.stringify({
        planToken: 'native-one-use-token', planDigest: 'native-digest',
        decisions: [{ symbol: 'BTC/USDC:USDC', side: 'buy', normalizedNotionalUsd: 25 }],
        executeRequirement: 'EXECUTE_REAL_TRADES',
      }));
      return;
    }
    if (body.action === 'ai-trader-execute-prepared-trade') {
      res.end(JSON.stringify({
        state: 'acknowledged', planDigest: 'native-digest',
        submission: { results: [{ symbol: 'BTC/USDC:USDC', acknowledged: true, orderId: 'order-1' }] },
        readback: { positions: [], openOrders: [] },
      }));
      return;
    }
    res.statusCode = 400;
    res.end(JSON.stringify({ error: `Unexpected test action: ${body.action}` }));
  });
});
await new Promise<void>((resolve) => fakeBridge.listen(0, '127.0.0.1', resolve));
const fakeAddress = fakeBridge.address() as AddressInfo;
const mcpTransport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'scripts', 'ai-trader-mcp', 'server.mjs')],
  env: {
    ...process.env,
    AI_TRADER_BRIDGE_URL: `http://127.0.0.1:${fakeAddress.port}/api/internal-browser`,
    AI_TRADER_BRIDGE_TOKEN: bridgeToken,
  } as Record<string, string>,
});
const mcpClient = new Client({ name: 'ai-trader-verifier', version: '1.0.0' });
try {
  await mcpClient.connect(mcpTransport);
  const listedTools = await mcpClient.listTools();
  for (const name of ['status', 'get_config', 'list_providers', 'list_provider_models', 'update_config', 'update_prompts', 'select_provider', 'test_provider', 'search_pairs', 'configure_coin_list', 'capture_charts', 'prepare_trade', 'execute_prepared_trade', 'cancel_order', 'close_position', 'update_tp_sl', 'stop']) {
    assert(listedTools.tools.some((tool) => tool.name === name), `Live AI Trader MCP omitted ${name}.`);
  }
  const prepared = await mcpClient.callTool({
    name: 'prepare_trade',
    arguments: {
      decisions: [{
        symbol: 'BTC/USDC:USDC',
        side: 'buy',
        entryPrice: 100,
        takeProfitPrice: 110,
        stopLossPrice: 95,
        confidence: 80,
        rationale: 'Verifier decision',
      }],
    },
  });
  assert(bridgeActions.length === 1 && bridgeActions[0] === 'ai-trader-prepare-trades', 'Preparing a trade bypassed the native registry.');
  const preparedText = (prepared.content as Array<{ type: string; text?: string }>).find((item) => item.type === 'text')?.text || '{}';
  const preparedBody = JSON.parse(preparedText) as { planToken?: string };
  assert(typeof preparedBody.planToken === 'string' && preparedBody.planToken, 'Prepared trade returned no token.');
  const executed = await mcpClient.callTool({
    name: 'execute_prepared_trade',
    arguments: { planToken: preparedBody.planToken, acknowledgement: 'EXECUTE_REAL_TRADES' },
  });
  assert(executed.isError !== true, 'Prepared trade execution failed in the MCP verifier.');
  assert(bridgeActions.filter((action) => action === 'ai-trader-execute-prepared-trade').length === 1, 'Prepared token was not submitted to the native registry exactly once.');
  assert(!bridgeActions.includes('ai-trader-execute-trades'), 'MCP used the disabled direct-execution action.');
} finally {
  await mcpClient.close().catch(() => {});
  await new Promise<void>((resolve) => fakeBridge.close(() => resolve()));
}

console.log('AI Trader native app and Electron utility trading-engine checks passed.');

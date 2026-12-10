const { createNativeAiTraderInstallState } = require('./ai-trader-install-state');
const { createAiTraderPackage } = require('./ai-trader-package');
const fs = require('fs');
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const { createAiTraderApiClient } = require('./ai-trader-api-client');
const { createAiTraderEngine } = require('./ai-trader-engine');
const { createAiTraderLifecycle } = require('./ai-trader-lifecycle');
const { createAiTraderNativeRuntime } = require('./ai-trader-native-runtime');
const { createAiTraderPlanRegistry } = require('./ai-trader-plan-registry');
const { ensurePrivateDir, securePrivateState, writePrivateFile, writePrivateFileInSharedDir } = require('./private-state');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');
const tradingViewMcpModule = require('./tradingview-mcp-client');
const { createTradingViewMcpClient } = tradingViewMcpModule;
const tradingViewTestUtils = tradingViewMcpModule.__testUtils || {};

const AI_TRADER_PRODUCT_ID = 'ai-trader';
const AI_TRADER_NATIVE_BOOTSTRAP_PATH = path.join(__dirname, 'ai-trader-native-bootstrap.js');
const AI_TRADER_PAGE_BRIDGE_PATH = path.join(__dirname, 'ai-trader-page-bridge.js');
const AI_TRADER_NATIVE_STORAGE_FILE = 'ai-trader-native-storage.json';
const AI_TRADER_MONITOR_SNAPSHOT_FILE = 'ai-trader-monitor-snapshot.json';
const AI_TRADER_NATIVE_SCREENSHOT_FOLDER = 'ai-trader-screenshots';
const AI_TRADER_ORDER_FAILURE_LOG_FILE = 'ai-trader-order-failures.ndjson';
const AI_TRADER_ORDER_FAILURE_LOG_MAX_BYTES = 5 * 1024 * 1024;
const AI_TRADER_INSTALL_NOTICE =
  'AI Trader can send bounded Hyperliquid account and market snapshots, plus optional chart images and optional raw OHLCV bars, to the selected authenticated provider CLI. It can place real cryptocurrency orders only after an explicit native confirmation. Install only if you accept those data and financial risks.';
const UI_CHANNELS = [
  'ai-trader-ui:get-llm-settings',
  'ai-trader-ui:bootstrap',
  'ai-trader-ui:list-providers',
  'ai-trader-ui:list-models',
  'ai-trader-ui:test-provider',
  'ai-trader-ui:update-config',
  'ai-trader-ui:hyperliquid-status',
  'ai-trader-ui:hyperliquid-connect',
  'ai-trader-ui:hyperliquid-disconnect',
  'ai-trader-ui:set-coins',
  'ai-trader-ui:update-risk',
  'ai-trader-ui:analyze',
  'ai-trader-ui:prepare',
  'ai-trader-ui:execute',
  'ai-trader-ui:stop',
  'ai-trader-ui:legacy',
  'ai-trader-ui:legacy-storage',
  'ai-trader-ui:legacy-message',
  'ai-trader-ui:open-external',
];
const PROVIDERS = new Set(['claude', 'codex', 'antigravity', 'grok']);
const SYMBOL = /^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/;
const BTC_SYMBOL = /^(?:BTCUSDC|BTCUSDT|BTC\/(?:USDT|USDC)(?::(?:USDT|USDC))?)$/;
const AI_TRADER_INFERENCE_ENABLED = process.env.AI_TRADER_CORTEX_INFERENCE !== '0';
const AI_TRADER_EXECUTION_ENABLED = process.env.AI_TRADER_CORTEX_EXECUTION !== '0';
const AI_TRADER_MAINNET_ENABLED = process.env.AI_TRADER_CORTEX_MAINNET === '1';
const LEGACY_UI_MESSAGE_POLICIES = Object.freeze({
  CREATE_WALLET: 'electron_engine', IMPORT_WALLET: 'electron_engine', UNLOCK_WALLET: 'electron_engine',
  LOCK_WALLET: 'electron_engine', DESTROY_SOCKET: 'electron_engine', GET_WALLET_STATE: 'electron_engine',
  START_SCRIPT: 'electron_engine', FETCH_BALANCES: 'electron_engine', LOGIN: 'electron_engine',
  GET_JOBS: 'electron_engine', REMOVE_JOB: 'electron_engine', CLEAR_ALL_JOBS: 'electron_engine',
  CLEAR_JOBS_ONLY: 'electron_engine', CLEAR_ALL_CACHE: 'electron_engine', CLEAR_JOB_QUEUE_DATA_ONLY: 'electron_engine',
  START_GLOBAL_CRONJOB: 'electron_engine', STOP_GLOBAL_CRONJOB: 'electron_engine', UPDATE_CRON_INTERVAL: 'electron_engine',
  CAPTURE_BTC_SCREENSHOT: 'electron_engine', FETCH_POSITIONS: 'electron_engine', FETCH_ORDER_HISTORY: 'electron_engine',
  SAVE_START_PAGE_FORM_DATA: 'electron_engine', LOAD_START_PAGE_FORM_DATA: 'electron_engine',
  SAVE_START_PAGE_SELECTED_SYMBOLS: 'electron_engine', LOAD_START_PAGE_SELECTED_SYMBOLS: 'electron_engine',
  FETCH_MY_TRADES: 'electron_engine', CLEANUP_SCREENSHOTS_FOR_JOB: 'electron_engine',
  CLEANUP_ALL_SCREENSHOTS: 'electron_engine', CLEANUP_OLD_SCREENSHOTS: 'electron_engine',
  OPEN_CHART_TABS: 'electron_engine', CHECK_PERMISSION: 'electron_engine', OPEN_CHART_TAB_ADJUST: 'electron_engine',
  GET_HEALTH_CHECK_STATUS: 'electron_engine', HEALTH_CHECK_CHART_REPORT: 'electron_engine',
  FS_WRITE_PERMISSION: 'electron_engine', ANALYZE_TRADES: 'electron_engine', LOG: 'electron_engine',
  OFFSCREEN_START_CAPTURE: 'electron_engine', CLOSE_POSITION: 'electron_engine', UPDATE_GLOBAL_PROMPTS: 'electron_engine',
  UPDATE_GLOBAL_AMOUNT: 'electron_engine', FETCH_SUPPORTED_PAIRS: 'electron_engine', UPDATE_TP_SL: 'electron_engine',
  CAPTURE_MULTI_SYMBOLS: 'electron_engine', TEST_AI_MANAGER: 'electron_engine', LOAD_AI_AGENT: 'electron_engine',
  PICK_TOKENS: 'electron_engine', CANCEL_ORDER: 'electron_engine', RELOAD_WEBSOCKET: 'electron_engine',
});

/**
 * Product-scoped Electron owner for AI Trader.
 *
 * The visible surface uses the reviewed upstream options UI in a dedicated
 * product window, preserving the established AI Trader layout. Cortex keeps
 * ownership of the product lifecycle, authenticated chat/MCP control plane,
 * worker hardening, and native one-use plan registry. The Cortex React route
 * remains available as a rollback-safe implementation surface but is not the
 * default App Store Open target.
 */
function createAiTraderController({
  appendInstallLog,
  BrowserWindow,
  Notification,
  utilityProcess,
  ipcMain,
  dialog,
  shell,
  getMainWindow,
  getAppUrl,
  internalBrowser,
  storageDir,
  monitorSnapshotDir = storageDir,
  packageRoot = path.join(storageDir, 'appstore', 'ai-trader'),
  uiToken,
  nativeRuntimeFactory = createAiTraderNativeRuntime,
  requireAppStoreSubscription = requireActiveAppStoreSubscription,
}) {
  if (typeof BrowserWindow !== 'function' || !utilityProcess || !ipcMain || !internalBrowser || typeof shell?.openExternal !== 'function' || typeof getAppUrl !== 'function' || !storageDir || !monitorSnapshotDir || !uiToken) {
    throw new Error('AI Trader requires Electron IPC, utilityProcess, native storage, and an internal UI token');
  }

  const payloadPackage = createAiTraderPackage(packageRoot);
  const AI_TRADER_RUNTIME_PATH = payloadPackage.runtimePath;
  const api = createAiTraderApiClient({ getAppUrl, token: uiToken });
  const plans = createAiTraderPlanRegistry();
  const tradingView = createTradingViewMcpClient();
  const nativeUiStorage = createNativeAiTraderStorage(storageDir);
  const nativeScreenshots = createNativeAiTraderScreenshotStore(storageDir);
  const nativeOrderFailures = createNativeAiTraderOrderFailureLog(storageDir);
  const monitorSnapshots = createAiTraderMonitorSnapshotStore(monitorSnapshotDir);
  const nativeInstall = createNativeAiTraderInstallState(storageDir, () => {
    try { return internalBrowser.getAppPluginStatus(AI_TRADER_PRODUCT_ID); } catch { return null; }
  }, () => payloadPackage.status());
  let monitorSnapshotWriteFailed = false;
  const syncMonitorSnapshot = (snapshot) => {
    try {
      monitorSnapshots.write(snapshot);
      monitorSnapshotWriteFailed = false;
    } catch {
      if (!monitorSnapshotWriteFailed) {
        monitorSnapshotWriteFailed = true;
        console.warn('AI Trader monitor snapshot could not be updated; it will retry on the next account update.');
      }
    }
  };
  const nativeRuntime = nativeRuntimeFactory({ storage: nativeUiStorage, onAccountChange: syncMonitorSnapshot });
  syncMonitorSnapshot(typeof nativeRuntime.accountSnapshot === 'function' ? nativeRuntime.accountSnapshot() : null);
  const analyses = new Map();
  const operations = new Set();
  let aiTraderWindow = null;
  const CONTROL_AUDIT_LOG_KEY = 'cortexControlAuditLog';
  const CONTROL_AUDIT_LOG_LIMIT = 100;
  let mcpMutationActive = false;

  const status = () => {
    const install = nativeInstall.status();
    const engineStatus = engine?.status?.() || { running: false, ready: false };
    return {
      ...install,
      available: true,
      runtimeAvailable: payloadPackage.status().installed,
      needsRepair: install.installed !== payloadPackage.status().installed,
      installed: install.installed && payloadPackage.status().installed,
      version: payloadPackage.status().version || null,
      loaded: engineStatus.ready === true,
      open: !!aiTraderWindow && !aiTraderWindow.isDestroyed(),
      surface: 'native-legacy-window',
      inferenceEnabled: AI_TRADER_INFERENCE_ENABLED,
      executionEnabled: AI_TRADER_EXECUTION_ENABLED,
      mainnetEnabled: AI_TRADER_MAINNET_ENABLED,
      engine: engineStatus,
    };
  };

  const emitStatus = (payload) => {
    if (aiTraderWindow && !aiTraderWindow.isDestroyed()) {
      aiTraderWindow.webContents.send('ai-trader-ui:status', payload);
    }
  };

  const senderWindow = (event) => {
    const dedicated = !!aiTraderWindow && !aiTraderWindow.isDestroyed() && event.sender.id === aiTraderWindow.webContents.id;
    if (!dedicated) {
      throw coded('AI_TRADER_UI_FORBIDDEN', 'AI Trader IPC is available only to its dedicated native window.', 403);
    }
    return aiTraderWindow;
  };

  const handleUi = (channel, handler) => {
    ipcMain.handle(channel, async (event, input) => {
      senderWindow(event);
      if (appStoreLifecycle.busy || engine.status().stopping) throw coded('AI_TRADER_LIFECYCLE_BUSY', 'AI Trader runtime is being changed.', 409);
      return handler(input || {}, event);
    });
  };

  const operation = async (kind, run) => {
    const controller = new AbortController();
    operations.add(controller);
    emitStatus({ kind, phase: 'running' });
    try {
      const result = await run(controller.signal);
      emitStatus({ kind, phase: 'complete' });
      return result;
    } catch (error) {
      emitStatus({ kind, phase: controller.signal.aborted ? 'cancelled' : 'error', message: publicMessage(error) });
      throw error;
    } finally {
      operations.delete(controller);
    }
  };

  const engine = createAiTraderEngine({
    utilityProcess,
    runtimePath: AI_TRADER_RUNTIME_PATH,
    verifyRuntime: () => payloadPackage.verify(),
    bridgePath: path.join(__dirname, 'ai-trader-worker-bridge.js'),
    handleHostRequest: async (method, payload) => {
      if (method === 'storage') {
        if (!['local', 'session'].includes(payload?.area) || !['get', 'set', 'remove'].includes(payload?.operation)) {
          throw coded('AI_TRADER_ENGINE_STORAGE_INVALID', 'Invalid AI Trader engine storage operation.', 400);
        }
        return nativeUiStorage.run({
          area: payload.area,
          operation: payload.operation,
          ...(Object.prototype.hasOwnProperty.call(payload, 'value') ? { value: payload.value } : {}),
        });
      }
      if (method === 'openCharts') return tradingView.openCharts(withRequiredBtcContext(payload));
      if (method === 'captureCharts') return tradingView.captureCharts(payload);
      if (method === 'writeScreenshot') return nativeScreenshots.write(payload);
      if (method === 'deleteScreenshots') return nativeScreenshots.remove(payload?.ids);
      if (method === 'cleanupScreenshots') return nativeScreenshots.cleanup(payload);
      if (method === 'appendOrderFailureLog') return nativeOrderFailures.append(payload);
      if (method === 'legacyInference') return api.legacyInfer(payload, new AbortController().signal);
      if (method === 'hyperliquidExecutionState') return nativeRuntime.fetchAccountState();
      if (method === 'hyperliquidOrderReadback') return nativeRuntime.fetchOrderReadback(payload || {});
      if (method === 'notification') {
        const id = String(payload?.id || '').slice(0, 200);
        const options = payload?.options && typeof payload.options === 'object' ? payload.options : payload;
        if (typeof Notification !== 'function' || Notification.isSupported?.() === false) {
          return { id, delivered: false };
        }
        const notification = new Notification({
          title: String(options?.title || 'AI Trader').slice(0, 160),
          body: String(options?.message || options?.body || '').slice(0, 2_000),
          silent: options?.silent === true,
        });
        notification.show();
        return { id, delivered: true };
      }
      throw coded('AI_TRADER_ENGINE_HOST_INVALID', 'Unknown AI Trader Electron engine host operation.', 400);
    },
  });

  const invokeWorker = (method, input = {}) => engine.invoke(method, input);

  // Resume the exact reviewed socket/scheduler engine independently of the UI.
  // This is a normal Electron utility process, not a loaded browser extension.
  setImmediate(() => {
    try {
      const installed = nativeInstall.status().installed === true;
      if (!installed) return;
      void engine.start().then(async () => {
        const saved = nativeUiStorage.run({ area: 'local', operation: 'get', value: 'keys' }).keys;
        if (saved) await invokeWorker('legacyUiMessage', { type: 'RELOAD_WEBSOCKET', timestamp: Date.now() });
      }).catch(async (error) => {
        await nativeUiStorage.run({ area: 'local', operation: 'set', value: { tradingError: publicMessage(error) } });
      });
    } catch {}
  });

  // The utility engine and UI both use the same Electron-owned storage file,
  // so native confirmation execution needs no extension-style state copy.
  const invokeSigningWorker = (method, input = {}) => invokeWorker(method, input);

  const nativeJobQueueState = () => {
    const stored = nativeUiStorage.run({ area: 'local', operation: 'get', value: 'jobQueueState' });
    return stored.jobQueueState && typeof stored.jobQueueState === 'object' && !Array.isArray(stored.jobQueueState)
      ? stored.jobQueueState
      : {};
  };

  const writeNativeJobQueueState = async (next) => {
    await nativeUiStorage.run({ area: 'local', operation: 'set', value: { jobQueueState: next } });
  };

  const migrateLegacyUiStorage = (() => {
    let migration = null;
    return () => {
      if (migration) return migration;
      migration = (async () => {
      const current = nativeUiStorage.run({ area: 'local', operation: 'get', value: 'keys' });
      if (current.keys) {
        await invokeWorker('legacyUiMessage', { type: 'DESTROY_SOCKET', timestamp: Date.now() });
        await nativeRuntime.reloadSocket();
        return;
      }
      const keys = [
        'keys', 'settings', 'startPageFormData', 'currentBalance', 'currentPositions',
        'openOrders', 'supportedPairs', 'jobQueueState', 'myTrades', 'pnlHistories',
        'currentPnLHistory', 'globalCronSettings', 'latestSocketId',
      ];
      const legacy = await invokeWorker('extensionStorage', { area: 'local', operation: 'get', value: keys });
      nativeUiStorage.importMissing('local', legacy);
      const migrated = nativeUiStorage.run({ area: 'local', operation: 'get', value: 'keys' });
      if (migrated.keys) {
        await invokeWorker('legacyUiMessage', { type: 'DESTROY_SOCKET', timestamp: Date.now() });
        await nativeRuntime.reloadSocket();
      }
    })().catch(() => {});
      return migration;
    };
  })();

  const handleNativeLegacyMessage = async (input) => {
    const message = normalizeLegacyUiMessage(input);
    if (LEGACY_UI_MESSAGE_POLICIES[message.type] !== 'electron_engine') {
      throw coded('AI_TRADER_MESSAGE_POLICY_MISSING', 'AI Trader Electron engine policy is incomplete.', 500);
    }
    const result = await invokeWorker('legacyUiMessage', message);
    if (message.type === 'LOGIN') {
      const exchange = String(message.payload?.exChangeType || '').toLowerCase();
      if (exchange === 'hyperliquid') {
        void invokeWorker('legacyUiMessage', { type: 'DESTROY_SOCKET', timestamp: Date.now() })
          .then(() => nativeRuntime.refreshAll())
          .then(() => nativeRuntime.reloadSocket())
          .catch((error) => {
          void nativeUiStorage.run({ area: 'local', operation: 'set', value: { tradingError: publicMessage(error) } });
        });
      }
    }
    return result;
  };

  const handleNativeLegacyStorage = async (input) => {
    const normalized = normalizeLegacyStorageInput(input);
    // Page storage is Electron-owned. Route mutations through the utility
    // engine so the unchanged chrome.storage.onChanged consumers in the pinned
    // trading logic receive the same event they received in the extension.
    const result = normalized.operation === 'changes'
      ? nativeUiStorage.run(normalized)
      : await invokeWorker('extensionStorage', normalized);
    const removedKeys = normalized.operation === 'remove'
      ? (Array.isArray(normalized.value) ? normalized.value : [normalized.value])
      : [];
    if (removedKeys.includes('keys')) {
      plans.invalidateAll();
      analyses.clear();
      await nativeRuntime.destroySocket();
      void invokeWorker('legacyUiMessage', { type: 'DESTROY_SOCKET', timestamp: Date.now() }).catch(() => {});
    }
    return result;
  };

  const updateInferenceConfig = async (patch) => {
    plans.invalidateAll();
    analyses.clear();
    const config = await api.updateConfig(patch);
    if (Object.prototype.hasOwnProperty.call(patch, 'inferenceSource')) {
      // Native settings are authoritative. The Electron utility engine reads
      // the same store and swaps only its inference adapter; schedulers, risk
      // rules, and trade handlers remain unchanged.
      void invokeWorker('syncLegacyInferenceMode').catch(() => {});
    }
    return config;
  };

  const runOneShotAnalysis = async ({ symbols, config, signal }) => {
    if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
    const tradingViewContext = resolveTradingViewContext();
    const includeCharts = config.includeCharts === true;
    const includeOhlcv = config.includeOhlcv === true;
    const includeTradingViewOhlcv = includeOhlcv && config.ohlcvSource === 'tradingview_mcp';
    const includeHyperliquidOhlcv = includeOhlcv && !includeTradingViewOhlcv;
    const needsTradingView = includeCharts || includeTradingViewOhlcv;
    const captures = needsTradingView
      ? await tradingView.captureCharts({
        symbols,
        includeBtc: false,
        symbolPrefix: tradingViewContext.symbolPrefix,
        btcPrefix: tradingViewContext.btcPrefix,
        url: tradingViewContext.tradingViewUrl,
        btcUrl: tradingViewContext.tradingViewBtcUrl,
        timeframe: tradingViewContext.timeframe || undefined,
        btcTimeframe: tradingViewContext.btcTimeframe || undefined,
        includeImage: includeCharts,
        includeOhlcv: includeTradingViewOhlcv,
      })
      : { captures: [] };
    // Capture TradingView Desktop first, then collect prices/account state so
    // the strict 30-second Hyperliquid snapshot is fresh when inference starts.
    // The worker's legacy browser-tab capture path stays disabled here.
    const baseRequest = await nativeRuntime.createAnalysisSnapshot({
      symbols,
      executionMode: config.executionMode,
      includeOhlcv: includeHyperliquidOhlcv,
      timeframe: tradingViewContext.timeframe || undefined,
      tradingViewUrl: tradingViewContext.tradingViewUrl,
      signal,
    });
    const request = needsTradingView
      ? attachTradingViewCaptures(baseRequest, captures.captures, {
        includeImage: includeCharts,
        includeOhlcv: includeTradingViewOhlcv,
      })
      : baseRequest;
    const result = await api.analyze(request, signal);
    if (result.status === 'decision') {
      if (result.snapshotId !== request.snapshot.snapshotId) throw coded('AI_TRADER_SNAPSHOT_MISMATCH', 'Provider result did not bind to the current snapshot.', 502);
      analyses.set(result.analysisId, { result, snapshot: request.snapshot, createdAt: Date.now() });
      trimAnalyses(analyses);
    }
    return result;
  };

  const handleNativeLlmUi = async (raw) => {
    const { method, payload } = normalizeLlmUiRequest(raw);
    switch (method) {
      case 'getSettings':
        return { config: await api.getConfig(), product: status() };
      case 'listProviders':
        return AI_TRADER_INFERENCE_ENABLED ? api.listProviders(payload.force === true) : [];
      case 'listModels':
        if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
        assertProvider(payload.provider);
        return api.listModels(payload.provider, payload.force === true);
      case 'testProvider':
        if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
        assertProvider(payload.provider);
        assertModel(payload.model);
        return operation('provider_test', (signal) => api.testProvider(payload.provider, payload.model, signal));
      case 'startCodexLogin':
        return api.startCodexLogin();
      case 'getCodexLogin':
        return api.getCodexLogin(payload.id);
      case 'stopCodexLogin':
        return api.stopCodexLogin(payload.id);
      case 'updateConfig':
        return updateInferenceConfig(payload);
      case 'syncMode':
        void invokeWorker('syncLegacyInferenceMode').catch(() => {});
        return { scheduled: true };
      case 'openCharts':
        return operation('open_charts', () => tradingView.openCharts(withRequiredBtcContext(payload)));
      case 'readScreenshots':
        return { images: nativeScreenshots.read(payload.ids) };
      case 'deleteScreenshots':
        return nativeScreenshots.remove(payload.ids);
      case 'analyze': {
        const symbols = normalizeSymbols(payload.symbols);
        await nativeRuntime.setCoinList({ symbols });
        const config = await api.getConfig();
        return operation('analysis', (signal) => runOneShotAnalysis({ symbols, config, signal }));
      }
      case 'installTradingView':
        return operation('install_tradingview', (signal) => api.installTradingView(signal));
      default:
        throw coded('AI_TRADER_LLM_UI_METHOD_INVALID', 'Unknown AI Trader LLM setting operation.', 400);
    }
  };

  const currentExecutionBinding = async () => {
    await nativeRuntime.refreshAll();
    const connection = nativeRuntime.connectionStatus();
    const runtimeStatus = await nativeRuntime.status();
    return {
      accountAddress: connection.accountAddress,
      network: connection.network,
      accountMode: connection.accountMode,
      balanceSource: connection.balanceSource,
      accountStateRevision: connection.accountStateRevision,
      riskRevision: runtimeStatus.riskPolicy?.riskRevision || null,
    };
  };

  const safeNativeReadback = async () => {
    try {
      await nativeRuntime.refreshAll();
      return await nativeRuntime.status();
    } catch (error) {
      try {
        return { ...(await nativeRuntime.status()), refreshUnavailable: true, message: publicMessage(error) };
      } catch {
        return { unavailable: true, message: publicMessage(error) };
      }
    }
  };

  const readNativeValue = (key) => {
    const stored = nativeUiStorage.run({ area: 'local', operation: 'get', value: key });
    return stored && typeof stored === 'object' ? stored[key] : undefined;
  };

  const readStartPageFormData = () => {
    const rawForm = readNativeValue('startPageFormData');
    return rawForm?.data?.data || rawForm?.data || rawForm || {};
  };

  const resolveTradingViewContext = () => {
    const form = readStartPageFormData();
    const tradingViewUrl = typeof form.tradingViewUrl === 'string' && form.tradingViewUrl.trim()
      ? form.tradingViewUrl.trim()
      : 'https://www.tradingview.com/chart/';
    const tradingViewBtcUrl = typeof form.tradingViewBtcUrl === 'string' && form.tradingViewBtcUrl.trim()
      ? form.tradingViewBtcUrl.trim()
      : tradingViewUrl;
    const symbolPrefix = form.tradingViewURLEnablePrefix === true && typeof form.tradingViewPrefix === 'string' && form.tradingViewPrefix.trim()
      ? form.tradingViewPrefix.trim().toUpperCase()
      : 'HYPERLIQUID';
    const btcPrefix = form.tradingViewBTCURLEnablePrefix === true && typeof form.tradingViewBTCPrefix === 'string' && form.tradingViewBTCPrefix.trim()
      ? form.tradingViewBTCPrefix.trim().toUpperCase()
      : undefined;
    const timeframe = tradingViewTestUtils.timeframeFromTradingViewUrl?.(tradingViewUrl) || null;
    const btcTimeframe = tradingViewTestUtils.timeframeFromTradingViewUrl?.(tradingViewBtcUrl) || timeframe;
    return {
      form,
      tradingViewUrl,
      tradingViewBtcUrl,
      symbolPrefix,
      btcPrefix,
      timeframe,
      btcTimeframe,
    };
  };

  const readStartPageSelectedSymbols = () => {
    const rawSelected = readNativeValue('startPageSelectedSymbols');
    return rawSelected?.data?.data || rawSelected?.data || rawSelected || [];
  };

  const readPromptState = () => {
    const form = readStartPageFormData();
    return {
      firstPrompt: typeof form.firstPrompt === 'string' ? form.firstPrompt : '',
      reCheckPrompt: typeof form.reCheckPrompt === 'string' ? form.reCheckPrompt : '',
      reCheckPromptLimit: typeof form.reCheckPromptLimit === 'string' || typeof form.reCheckPromptLimit === 'number'
        ? form.reCheckPromptLimit
        : '',
      qualityCheckPrompt: typeof form.qualityCheckPrompt === 'string' ? form.qualityCheckPrompt : '',
      firstPromptImagesIds: Array.isArray(form.firstPromptImagesIds) ? form.firstPromptImagesIds : [],
      recheckPromptImagesIds: Array.isArray(form.recheckPromptImagesIds) ? form.recheckPromptImagesIds : [],
      isSkipRecheck: form.isSkipRecheck === true,
      isUseQualityCheck: form.isUseQualityCheck === true,
      isUseBtcUrl: form.isUseBtcUrl === true,
    };
  };

  const truncateText = (value, limit = 16_384) => {
    if (typeof value !== 'string') return '';
    return value.length > limit ? value.slice(0, limit) : value;
  };

  const pickObject = (source, keys) => {
    const output = {};
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(source || {}, key)) output[key] = source[key];
    }
    return output;
  };

  const assertControlPlaneIdle = () => {
    const state = nativeJobQueueState();
    if (state.isRunning === true || state.isProcessing === true) {
      throw coded('AI_TRADER_CONTROL_BUSY', 'AI Trader control writes are disabled while execution is in flight.', 409);
    }
  };

  const appendControlAuditLog = async (entry) => {
    const stored = nativeUiStorage.run({ area: 'local', operation: 'get', value: CONTROL_AUDIT_LOG_KEY });
    const current = Array.isArray(stored?.[CONTROL_AUDIT_LOG_KEY]) ? stored[CONTROL_AUDIT_LOG_KEY] : [];
    const next = [...current, { at: new Date().toISOString(), ...entry }].slice(-CONTROL_AUDIT_LOG_LIMIT);
    await nativeUiStorage.run({ area: 'local', operation: 'set', value: { [CONTROL_AUDIT_LOG_KEY]: next } });
    return next;
  };

  const withMcpMutation = async (kind, run) => {
    if (mcpMutationActive) {
      throw coded('AI_TRADER_MCP_BUSY', `AI Trader control plane is already handling ${kind}.`, 409);
    }
    mcpMutationActive = true;
    try {
      return await run();
    } finally {
      mcpMutationActive = false;
    }
  };

  const assertRealTradeAcknowledgement = (acknowledgement) => {
    if (acknowledgement !== 'EXECUTE_REAL_TRADES') {
      throw coded('AI_TRADER_ACK_REQUIRED', 'Exact execution acknowledgement is required.', 400);
    }
  };

  const executePrepared = async ({ planToken, acknowledgement, source }) => {
    if (!AI_TRADER_EXECUTION_ENABLED) throw coded('AI_TRADER_EXECUTION_DISABLED', 'AI Trader execution is disabled by the Cortex rollout gate.', 403);
    const current = await currentExecutionBinding();
    assertExecutionNetwork(current.network);
    const plan = plans.consume({ planToken, acknowledgement, current, source });
    try {
      const submission = await invokeSigningWorker('executeTradePlan', { decisions: plan.decisions });
      const readback = await safeNativeReadback();
      return {
        state: 'acknowledged',
        planDigest: plan.digest,
        submission,
        readback,
      };
    } catch (error) {
      // The worker call can fail after the exchange accepted an order. Never
      // retry and never make the consumed token usable again; return explicit
      // unknown state with best-effort account/order readback.
      const readback = await safeNativeReadback();
      nativeOrderFailures.append({
        source: source || 'unknown',
        phase: 'execute_prepared_trade',
        planDigest: plan.digest,
        decisions: plan.decisions,
        error: {
          name: typeof error?.name === 'string' ? error.name : 'Error',
          message: publicMessage(error),
          stack: typeof error?.stack === 'string' ? error.stack : '',
        },
        readback,
      });
      return {
        state: 'submission_unknown',
        planDigest: plan.digest,
        message: publicMessage(error),
        readback,
      };
    }
  };

  const prepareFromMcp = async (decisions) => {
    if (!AI_TRADER_EXECUTION_ENABLED) throw coded('AI_TRADER_EXECUTION_DISABLED', 'AI Trader execution is disabled by the Cortex rollout gate.', 403);
    const runtimeStatus = await nativeRuntime.status();
    const normalizedDecisions = decisions.map((decision) => ({
      ...decision,
      amount: decision.amount ?? runtimeStatus.config?.defaultAmount,
      leverage: decision.leverage ?? runtimeStatus.config?.defaultLeverage,
    }));
    const symbols = normalizeSymbols(normalizedDecisions.map((decision) => decision?.symbol));
    const config = await api.getConfig();
    const request = await nativeRuntime.createAnalysisSnapshot({
      symbols,
      executionMode: config.executionMode,
    });
    assertExecutionNetwork(request.snapshot.network);
    return plans.prepare({ source: 'cortex_mcp', snapshot: request.snapshot, decisions: normalizedDecisions, legacy: true });
  };

  const stopAll = async () => {
    stopActiveOperations();
    analyses.clear();
    plans.invalidateAll();
    const state = nativeJobQueueState();
    await writeNativeJobQueueState({ ...state, isRunning: false, isProcessing: false, currentProcessingJob: null, globalNextRunAt: null });
    await nativeUiStorage.run({ area: 'local', operation: 'set', value: { isRunning: false } });
    let worker;
    try { worker = await invokeWorker('stop'); } catch (error) { worker = { stopped: false, message: publicMessage(error) }; }
    emitStatus({ kind: 'all', phase: 'cancelled' });
    return { stopped: true, worker };
  };

  const setCoins = async ({ symbols, openCharts }) => {
    plans.invalidateAll();
    analyses.clear();
    const selectedSymbols = normalizeSymbols(symbols);
    const saved = await nativeRuntime.setCoinList({ symbols: selectedSymbols });
    if (openCharts !== true) return saved;
    const tradingViewContext = resolveTradingViewContext();
    const opened = await operation('open_charts', () => tradingView.openCharts({
      symbols: selectedSymbols,
      isUseBtcUrl: selectedSymbols.some((symbol) => !isBtcSymbol(symbol)),
      symbolPrefix: tradingViewContext.symbolPrefix,
      btcPrefix: tradingViewContext.btcPrefix,
      url: tradingViewContext.tradingViewUrl,
      btcUrl: tradingViewContext.tradingViewBtcUrl,
      timeframe: tradingViewContext.timeframe || undefined,
      btcTimeframe: tradingViewContext.btcTimeframe || undefined,
    }));
    return { ...saved, ...opened };
  };

  const captureChartsFromMcp = ({ symbols, includeBtc, timeframe, timeframes }) => operation('capture_charts', () => tradingView.captureCharts({
    symbols: normalizeSymbols(symbols),
    includeBtc: includeBtc !== false,
    symbolPrefix: 'HYPERLIQUID',
    timeframe,
    timeframes,
  }));

  const getProviderReadiness = async (provider) => {
    if (!AI_TRADER_INFERENCE_ENABLED) return null;
    const providers = await api.listProviders(true);
    return providers.find((row) => row.provider === provider) || null;
  };

  const getConfigFromMcp = async () => ({
    runtime: await nativeRuntime.status(),
    connection: nativeRuntime.connectionStatus(),
    inference: await api.getConfig(),
    promptState: readPromptState(),
  });

  const updateConfigFromMcp = async (patch = {}) => withMcpMutation('an AI Trader config update', async () => {
    assertControlPlaneIdle();
    const normalizedPatch = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const configPatch = pickObject(normalizedPatch, [
      'inferenceSource', 'provider', 'model', 'reasoning', 'timeoutMs',
      'includeCharts', 'includeOhlcv', 'ohlcvSource', 'executionMode', 'acceptDisclosure', 'reset',
    ]);
    const formPatch = pickObject(normalizedPatch, [
      'defaultAmount', 'defaultLeverage', 'minimumConfidence', 'isLimitOrder',
      'tradingViewUrl', 'useBtcContext',
    ]);
    const symbolPatch = Array.isArray(normalizedPatch.selectedSymbols)
      ? normalizeSymbols(normalizedPatch.selectedSymbols)
      : null;
    let config = null;
    let formResult = null;
    if (Object.keys(configPatch).length) config = await api.updateConfig(configPatch);
    if (Object.keys(formPatch).length) {
      const nextForm = { ...readStartPageFormData(), ...formPatch };
      formResult = await handleNativeLegacyMessage({ type: 'SAVE_START_PAGE_FORM_DATA', payload: { formData: nextForm } });
    }
    if (symbolPatch) {
      await handleNativeLegacyMessage({ type: 'SAVE_START_PAGE_SELECTED_SYMBOLS', payload: { selectedSymbols: symbolPatch } });
    }
    plans.invalidateAll();
    analyses.clear();
    const nextConfig = config || await api.getConfig();
    const runtime = await nativeRuntime.status();
    await appendControlAuditLog({
      action: 'update_config',
      configKeys: Object.keys(configPatch),
      formKeys: Object.keys(formPatch),
      selectedSymbolsCount: symbolPatch ? symbolPatch.length : null,
      provider: typeof normalizedPatch.provider === 'string' ? normalizedPatch.provider : null,
      changed: true,
    });
    return {
      config: nextConfig,
      runtime,
      form: readStartPageFormData(),
      formResult,
      selectedSymbols: symbolPatch || readStartPageSelectedSymbols(),
    };
  });

  const updatePromptsFromMcp = async (patch = {}) => withMcpMutation('an AI Trader prompt update', async () => {
    assertControlPlaneIdle();
    const normalizedPatch = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const promptPatch = {
      firstPrompt: truncateText(normalizedPatch.firstPrompt),
      reCheckPrompt: truncateText(normalizedPatch.reCheckPrompt),
      reCheckPromptLimit: typeof normalizedPatch.reCheckPromptLimit === 'number' || typeof normalizedPatch.reCheckPromptLimit === 'string'
        ? normalizedPatch.reCheckPromptLimit
        : '',
      qualityCheckPrompt: truncateText(normalizedPatch.qualityCheckPrompt),
      firstPromptImagesIds: Array.isArray(normalizedPatch.firstPromptImagesIds) ? normalizeNativeScreenshotIds(normalizedPatch.firstPromptImagesIds) : [],
      recheckPromptImagesIds: Array.isArray(normalizedPatch.recheckPromptImagesIds) ? normalizeNativeScreenshotIds(normalizedPatch.recheckPromptImagesIds) : [],
      isSkipRecheck: normalizedPatch.isSkipRecheck === true,
      isUseQualityCheck: normalizedPatch.isUseQualityCheck === true,
      isUseBtcUrl: normalizedPatch.isUseBtcUrl === true,
    };
    const nextForm = { ...readStartPageFormData(), ...promptPatch };
    const saveForm = await handleNativeLegacyMessage({ type: 'SAVE_START_PAGE_FORM_DATA', payload: { formData: nextForm } });
    const prompts = await handleNativeLegacyMessage({
      type: 'UPDATE_GLOBAL_PROMPTS',
      payload: promptPatch,
    });
    plans.invalidateAll();
    analyses.clear();
    await appendControlAuditLog({
      action: 'update_prompts',
      lengths: {
        firstPrompt: promptPatch.firstPrompt.length,
        reCheckPrompt: promptPatch.reCheckPrompt.length,
        reCheckPromptLimit: String(promptPatch.reCheckPromptLimit).length,
        qualityCheckPrompt: promptPatch.qualityCheckPrompt.length,
      },
      flags: {
        isSkipRecheck: promptPatch.isSkipRecheck,
        isUseQualityCheck: promptPatch.isUseQualityCheck,
        isUseBtcUrl: promptPatch.isUseBtcUrl,
      },
    });
    return {
      saved: saveForm?.success !== false,
      prompts: prompts?.success !== false,
      promptState: readPromptState(),
      lengths: {
        firstPrompt: promptPatch.firstPrompt.length,
        reCheckPrompt: promptPatch.reCheckPrompt.length,
        reCheckPromptLimit: String(promptPatch.reCheckPromptLimit).length,
        qualityCheckPrompt: promptPatch.qualityCheckPrompt.length,
      },
    };
  });

  const selectProviderFromMcp = async (input = {}) => withMcpMutation('a provider selection', async () => {
    assertControlPlaneIdle();
    const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
    if (!provider) throw coded('AI_TRADER_PROVIDER_INVALID', 'A provider is required.', 400);
    const patch = { provider };
    if (typeof input.model === 'string' && input.model.trim()) patch.model = input.model.trim();
    if (typeof input.reasoning === 'string' && input.reasoning.trim()) patch.reasoning = input.reasoning.trim();
    const config = await api.updateConfig(patch);
    const selectedModel = typeof patch.model === 'string'
      ? patch.model
      : config.selectedModel || config.modelByProvider?.[provider] || '';
    let tested = false;
    let testSkipped = false;
    let testResult = null;
    let loginHint = null;
    let readiness = null;
    if (input.test !== false) {
      if (AI_TRADER_INFERENCE_ENABLED) {
        if (selectedModel) {
          testResult = await operation('provider_test', (signal) => api.testProvider(provider, selectedModel, signal));
          tested = true;
        } else {
          testSkipped = true;
        }
      }
    }
    readiness = await getProviderReadiness(provider);
    loginHint = readiness?.loginCommand || null;
    plans.invalidateAll();
    analyses.clear();
    await appendControlAuditLog({
      action: 'select_provider',
      provider,
      model: selectedModel || null,
      tested,
      loginHint,
    });
    return {
      config,
      provider: readiness || { provider, model: selectedModel || null },
      loginHint,
      testResult,
      testSkipped,
    };
  });

  const testProviderFromMcp = async (input = {}) => withMcpMutation('a provider test', async () => {
    if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
    const config = await api.getConfig();
    const provider = typeof input.provider === 'string' && input.provider.trim()
      ? input.provider.trim()
      : config.provider;
    if (!provider) throw coded('AI_TRADER_PROVIDER_REQUIRED', 'Select a provider before testing.', 400);
    const model = typeof input.model === 'string' && input.model.trim()
      ? input.model.trim()
      : config.selectedModel || config.modelByProvider?.[provider] || '';
    if (!model) throw coded('AI_TRADER_MODEL_INVALID', 'A model is required to test this provider.', 400);
    try {
      const result = await operation('provider_test', (signal) => api.testProvider(provider, model, signal));
      const readiness = await getProviderReadiness(provider);
      await appendControlAuditLog({
        action: 'test_provider',
        provider,
        model,
        result: 'ok',
        loginHint: readiness?.loginCommand || null,
      });
      return {
        provider,
        model,
        result,
        readiness,
        loginHint: readiness?.loginCommand || null,
      };
    } catch (error) {
      const readiness = await getProviderReadiness(provider).catch(() => null);
      await appendControlAuditLog({
        action: 'test_provider',
        provider,
        model,
        result: 'error',
        code: error?.code || null,
        loginHint: readiness?.loginCommand || null,
      });
      throw coded(
        error?.code || 'AI_TRADER_PROVIDER_TEST_FAILED',
        `${publicMessage(error)}${readiness?.loginCommand ? ` ${readiness.loginCommand}` : ''}`,
        error?.status || 400,
      );
    }
  });

  const runExchangeMutation = async ({
    kind,
    messageType,
    payload,
    readbackInput,
    rejectedPatterns = [],
    acknowledgement,
  }) => withMcpMutation(kind, async () => {
    if (!AI_TRADER_EXECUTION_ENABLED) throw coded('AI_TRADER_EXECUTION_DISABLED', 'AI Trader execution is disabled by the Cortex rollout gate.', 403);
    if (!AI_TRADER_MAINNET_ENABLED) throw coded('AI_TRADER_MAINNET_DISABLED', 'AI Trader real-order control is disabled until the mainnet gate is opened.', 403);
    assertRealTradeAcknowledgement(acknowledgement);
    assertControlPlaneIdle();
    const current = await currentExecutionBinding();
    assertExecutionNetwork(current.network);
    const submittedAt = Date.now();
    try {
      const submission = await handleNativeLegacyMessage({ type: messageType, payload });
      const readback = readbackInput ? await nativeRuntime.fetchOrderReadback({ ...readbackInput, submittedAt }).catch(() => null) : null;
      const readbackState = readback?.rejected === true
        ? 'rejected'
        : submission?.success === false
          ? 'rejected'
          : 'accepted';
      await appendControlAuditLog({
        action: messageType.toLowerCase(),
        state: readbackState,
        payload: { ...payload, amountInvested: payload?.amountInvested ?? null },
      });
      return {
        state: readbackState,
        submission,
        readback,
      };
    } catch (error) {
      const readback = readbackInput ? await nativeRuntime.fetchOrderReadback({ ...readbackInput, submittedAt }).catch(() => null) : null;
      const text = publicMessage(error);
      const rejected = readback?.rejected === true || rejectedPatterns.some((pattern) => pattern.test(text));
      const state = readback?.verified === true ? 'accepted' : (rejected ? 'rejected' : 'submission_unknown');
      await appendControlAuditLog({
        action: messageType.toLowerCase(),
        state,
        error: text,
        payload: { ...payload, amountInvested: payload?.amountInvested ?? null },
      });
      return {
        state,
        message: text,
        readback,
      };
    }
  });

  const cancelOrderFromMcp = async (input = {}) => runExchangeMutation({
    kind: 'order cancellation',
    messageType: 'CANCEL_ORDER',
    payload: (() => {
      const orderId = typeof input.orderId === 'string' ? input.orderId.trim() : '';
      const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
      if (!orderId || !symbol) throw coded('AI_TRADER_ORDER_INVALID', 'Order ID and symbol are required.', 400);
      return { orderId, symbol };
    })(),
    readbackInput: {
      orderId: typeof input.orderId === 'string' ? input.orderId.trim() : '',
      symbol: typeof input.symbol === 'string' ? input.symbol.trim() : '',
    },
    rejectedPatterns: [/not found/i, /already cancel/i, /cannot cancel/i, /unknown order/i],
    acknowledgement: input.acknowledgement,
  });

  const closePositionFromMcp = async (input = {}) => {
    const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
    const percentage = Number(input.percentage);
    if (!symbol) throw coded('AI_TRADER_POSITION_INVALID', 'A symbol is required.', 400);
    if (!Number.isFinite(percentage) || percentage <= 0) throw coded('AI_TRADER_POSITION_INVALID', 'A closing percentage greater than zero is required.', 400);
    const snapshot = await safeNativeReadback();
    const positions = Array.isArray(snapshot?.positions) ? snapshot.positions : [];
    const position = positions.find((row) => String(row?.symbol || '').trim() === symbol);
    if (!position) throw coded('AI_TRADER_POSITION_NOT_FOUND', `No open position was found for ${symbol}.`, 404);
    const side = typeof input.side === 'string' && input.side ? input.side : (position?.side || position?.positionSide || '');
    if (!side) throw coded('AI_TRADER_POSITION_INVALID', `No position side was found for ${symbol}.`, 404);
    const contracts = Number(position?.contracts ?? position?.size ?? position?.amount ?? 0);
    if (!Number.isFinite(contracts) || contracts <= 0) throw coded('AI_TRADER_POSITION_INVALID', `No open contracts were found for ${symbol}.`, 404);
    return runExchangeMutation({
      kind: 'position close',
      messageType: 'CLOSE_POSITION',
      payload: {
        side,
        symbol,
        amountInvested: Number.isFinite(contracts) && Number.isFinite(percentage) ? contracts * (percentage / 100) : 0,
      },
      readbackInput: {
        symbol,
      },
      rejectedPatterns: [/not found/i, /already closed/i, /no position/i, /cannot close/i],
      acknowledgement: input.acknowledgement,
    });
  };

  const updateTpSlFromMcp = async (input = {}) => runExchangeMutation({
    kind: 'TP/SL update',
    messageType: 'UPDATE_TP_SL',
    payload: (() => {
      const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
      if (!symbol) throw coded('AI_TRADER_POSITION_INVALID', 'A symbol is required.', 400);
      return { ...input, symbol, isLimit: false };
    })(),
    readbackInput: {
      symbol: typeof input.symbol === 'string' ? input.symbol.trim() : '',
    },
    rejectedPatterns: [/not found/i, /no job/i, /cannot update/i],
    acknowledgement: input.acknowledgement,
  });

  const appStoreLifecycle = createAiTraderLifecycle({
    appendInstallLog,
    status, dialog, getMainWindow, nativeInstall, engine, nativeRuntime, analyses, plans,
    stopActiveOperations, api, internalBrowser,
    packageLifecycle: (action) => api.packageLifecycle(action),
    verifyPackage: () => payloadPackage.verify(),
    hasActiveOperations: () => operations.size > 0 || (engine.status().running && (nativeJobQueueState().isRunning === true || nativeJobQueueState().isProcessing === true)),
    installNotice: AI_TRADER_INSTALL_NOTICE,
    requireAccess: () => requireAppStoreSubscription(getAppUrl),
    closeWindow: () => { if (aiTraderWindow && !aiTraderWindow.isDestroyed()) aiTraderWindow.close(); },
    stores: [nativeUiStorage, nativeScreenshots, nativeOrderFailures, monitorSnapshots],
    removeNativeUi: () => removeNativeAiTraderUi(storageDir),
  });

  internalBrowser.setAiTraderNativeHandlers({
    lifecycleBusyFromHost: () => appStoreLifecycle.busy || engine.status().stopping,
    productStatusFromHost: () => status(),
    appStoreLifecycleFromHost: (operation) => appStoreLifecycle.run(operation),
    statusFromMcp: async () => ({ ...(await nativeRuntime.status()), connection: nativeRuntime.connectionStatus() }),
    getConfigFromMcp,
    updateConfigFromMcp,
    updatePromptsFromMcp,
    providersFromMcp: (input) => (AI_TRADER_INFERENCE_ENABLED ? api.listProviders(input?.force === true) : []),
    providerModelsFromMcp: async (input = {}) => {
      if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
      assertProvider(input.provider);
      return api.listModels(input.provider, input.force === true);
    },
    selectProviderFromMcp,
    testProviderFromMcp,
    cancelOrderFromMcp,
    closePositionFromMcp,
    updateTpSlFromMcp,
    prepareFromMcp,
    executeFromMcp: (input) => executePrepared({ ...input, source: 'cortex_mcp' }),
    stopFromMcp: stopAll,
    setCoinsFromMcp: setCoins,
    captureChartsFromMcp,
    legacyInferFromWorker: (input) => operation('legacy_inference', (signal) => api.legacyInfer(input, signal)),
  });

  ipcMain.handle('ai-trader-status', () => status());

  ipcMain.handle('ai-trader-monitor-open', async () => {
    await requireAppStoreSubscription(getAppUrl);
    if (!status().installed) throw coded('AI_TRADER_NOT_INSTALLED', 'Install AI Trader before opening its account monitor.', 404);
    if (typeof internalBrowser.navigate !== 'function' || typeof internalBrowser.establishAiTraderMonitorSession !== 'function') throw coded('AI_TRADER_MONITOR_UNAVAILABLE', 'The AI Trader account monitor requires the native Cortex browser.', 503);
    const monitorToken = String(process.env.ELECTRON_AI_TRADER_MONITOR_TOKEN || '');
    if (!monitorToken) throw coded('AI_TRADER_MONITOR_UNAVAILABLE', 'The AI Trader account monitor is unavailable for this launch.', 503);

    await engine.start();
    await migrateLegacyUiStorage();
    const connection = nativeRuntime.connectionStatus();
    if (connection.configured) {
      try { await Promise.all([nativeRuntime.fetchAccountState(), nativeRuntime.fetchMyTrades()]); } catch {}
      void nativeRuntime.reloadSocket().catch(() => {});
    }
    syncMonitorSnapshot(typeof nativeRuntime.accountSnapshot === 'function' ? nativeRuntime.accountSnapshot() : null);

    const monitorUrl = new URL('/ai-trader-monitor', getAppUrl());
    await internalBrowser.establishAiTraderMonitorSession({ appUrl: monitorUrl.toString(), token: monitorToken });
    await internalBrowser.navigate(monitorUrl.toString());
    return {
      ...status(),
      monitorUrl: monitorUrl.toString(),
    };
  });

  ipcMain.handle('ai-trader-install', () => appStoreLifecycle.run('install'));
  ipcMain.handle('ai-trader-lifecycle', (event, operation) => {
    if (!getMainWindow?.() || event.sender.id !== getMainWindow().webContents.id) throw coded('AI_TRADER_UI_FORBIDDEN', 'Native lifecycle requires the Cortex workspace.', 403);
    return appStoreLifecycle.run(operation);
  });

  ipcMain.handle('ai-trader-open', async () => {
    await requireAppStoreSubscription(getAppUrl);
    if (!status().installed) throw coded('AI_TRADER_NOT_INSTALLED', 'Install AI Trader before opening it.', 404);
    await engine.start();
    if (aiTraderWindow && !aiTraderWindow.isDestroyed()) aiTraderWindow.close();
    nativeUiStorage.importMissing('local', {
      currentBalance: { free: 0, total: 0, used: 0 },
      currentPositions: [],
      openOrders: [],
    });
    const uiDir = prepareNativeAiTraderUi(storageDir, payloadPackage.verify());
    if (process.env.CORTEX_EXTENSION_DEBUG === '1') console.debug('[ai-trader-open] opening native reviewed UI window');
    const window = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 760,
      minHeight: 560,
      title: 'Cortex AI Trader',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#f5f5f5',
      webPreferences: {
        preload: path.join(__dirname, 'ai-trader-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    aiTraderWindow = window;
    window.setMenu(null);
    if (process.env.CORTEX_EXTENSION_DEBUG === '1') {
      window.webContents.on('console-message', (details) => {
        console.debug('[ai-trader-native-console]', details.message || '', details.sourceId || '', details.lineNumber || '');
      });
      window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
        if (errorCode !== -3) console.debug('[ai-trader-native-load]', errorCode, errorDescription, validatedURL || window.webContents.getURL());
      });
      window.webContents.on('render-process-gone', (_event, details) => {
        console.debug('[ai-trader-native-renderer]', details?.reason || 'unknown');
      });
    }
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('Cortex AI Trader');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
      return { action: 'deny' };
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.on('closed', () => {
      if (aiTraderWindow === window) aiTraderWindow = null;
    });
    await window.loadFile(path.join(uiDir, 'options.html'));
    if (process.env.CORTEX_EXTENSION_DEBUG === '1') {
      const diagnostic = await window.webContents.executeJavaScript(`({
        readyState: document.readyState,
        rootText: String(document.getElementById('root')?.innerText || '').slice(0, 200),
        bootstrapInstalled: globalThis.__cortexAiTraderNativeBootstrapInstalled === true,
        pageBridgeInstalled: globalThis.__cortexAiTraderPageBridgeInstalled === true,
        chunkCount: Array.isArray(globalThis.webpackChunkchrome_extension_typescript_starter) ? globalThis.webpackChunkchrome_extension_typescript_starter.length : -1,
        scripts: Array.from(document.scripts).map((script) => script.src),
      })`, true);
      console.debug('[ai-trader-native-ready]', JSON.stringify(diagnostic));
    }
    migrateLegacyUiStorage();
    if (process.env.CORTEX_EXTENSION_DEBUG === '1') console.debug('[ai-trader-open] native reviewed UI window ready');
    return { ...status(), open: true, surface: 'native-legacy-window' };
  });

  ipcMain.handle('ai-trader-uninstall', () => appStoreLifecycle.run('uninstall'));

  handleUi('ai-trader-ui:bootstrap', async () => {
    const [config, worker] = await Promise.all([
      api.getConfig(),
      nativeRuntime.status(),
    ]);
    // Provider CLI readiness may legitimately consume a per-provider timeout.
    // The renderer refreshes it after becoming usable, so a slow or missing CLI
    // cannot hold the entire native app behind its startup spinner.
    return { config, providers: [], connection: nativeRuntime.connectionStatus(), worker, product: status() };
  });
  handleUi('ai-trader-ui:legacy', (input) => handleNativeLlmUi(normalizeLlmUiRequest(input)));
  handleUi('ai-trader-ui:legacy-storage', handleNativeLegacyStorage);
  handleUi('ai-trader-ui:legacy-message', handleNativeLegacyMessage);
  handleUi('ai-trader-ui:open-external', async ({ url }) => {
    let target;
    try { target = new URL(String(url || '')); } catch {
      throw coded('AI_TRADER_EXTERNAL_URL_INVALID', 'Invalid external AI Trader URL.', 400);
    }
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      throw coded('AI_TRADER_EXTERNAL_URL_INVALID', 'Invalid external AI Trader URL.', 400);
    }
    await shell.openExternal(target.toString());
    return { opened: true };
  });

  handleUi('ai-trader-ui:get-llm-settings', async () => ({
    config: await api.getConfig(),
    product: status(),
  }));

  handleUi('ai-trader-ui:list-providers', ({ force }) => AI_TRADER_INFERENCE_ENABLED ? api.listProviders(force === true) : []);
  handleUi('ai-trader-ui:list-models', ({ provider, force }) => {
    if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
    assertProvider(provider);
    return api.listModels(provider, force === true);
  });
  handleUi('ai-trader-ui:test-provider', ({ provider, model }) => {
    if (!AI_TRADER_INFERENCE_ENABLED) throw coded('AI_TRADER_INFERENCE_DISABLED', 'AI Trader provider inference is disabled by the Cortex rollout gate.', 403);
    assertProvider(provider);
    assertModel(model);
    return operation('provider_test', (signal) => api.testProvider(provider, model, signal));
  });
  handleUi('ai-trader-ui:update-config', updateInferenceConfig);
  handleUi('ai-trader-ui:hyperliquid-status', () => nativeRuntime.connectionStatus());
  handleUi('ai-trader-ui:hyperliquid-connect', async (input) => {
    plans.invalidateAll();
    analyses.clear();
    return operation('hyperliquid_connect', () => nativeRuntime.connect(normalizeConnectionInput(input)));
  });
  handleUi('ai-trader-ui:hyperliquid-disconnect', async () => {
    const connection = nativeRuntime.connectionStatus();
    const result = await dialog.showMessageBox(aiTraderWindow, {
      type: 'warning',
      buttons: ['Cancel', 'Disconnect'],
      cancelId: 0,
      defaultId: 0,
      message: 'Disconnect Hyperliquid?',
      detail: `This permanently removes the saved API-wallet credential from Cortex. The account reports ${connection.positionCount} position(s) and ${connection.openOrderCount} open order(s); disconnecting does not close or cancel them.`,
    });
    if (result.response === 0) return { ...connection, cancelled: true };
    plans.invalidateAll();
    analyses.clear();
    const disconnected = await nativeRuntime.disconnect();
    void invokeWorker('extensionStorage', {
      area: 'local',
      operation: 'remove',
      value: [
        'keys', 'currentBalance', 'currentPositions', 'openOrders', 'supportedPairs',
        'currentSymbolPrices', 'cortexHyperliquidConnectedAt', 'latestSocketId',
      ],
    }).catch(() => {});
    return disconnected;
  });
  handleUi('ai-trader-ui:set-coins', setCoins);
  handleUi('ai-trader-ui:update-risk', async (input) => {
    plans.invalidateAll();
    analyses.clear();
    return nativeRuntime.setRiskPolicy(normalizeRiskInput(input));
  });
  handleUi('ai-trader-ui:analyze', ({ symbols }) => operation('analysis', async (signal) => {
    const selected = normalizeSymbols(symbols);
    const config = await api.getConfig();
    return runOneShotAnalysis({ symbols: selected, config, signal });
  }));
  handleUi('ai-trader-ui:prepare', async ({ analysisId }) => {
    if (!AI_TRADER_EXECUTION_ENABLED) throw coded('AI_TRADER_EXECUTION_DISABLED', 'AI Trader execution is disabled by the Cortex rollout gate.', 403);
    const stored = analyses.get(String(analysisId || ''));
    if (!stored) throw coded('AI_TRADER_ANALYSIS_UNAVAILABLE', 'The analysis is missing or no longer current.', 410);
    const config = await api.getConfig();
    const current = await nativeRuntime.createAnalysisSnapshot({
      symbols: stored.snapshot.symbols,
      executionMode: config.executionMode,
    });
    assertExecutionNetwork(current.snapshot.network);
    return plans.prepare({
      source: 'native_ui',
      analysisId,
      snapshot: stored.snapshot,
      currentSnapshot: current.snapshot,
      decisions: stored.result.decisions,
      legacy: false,
    });
  });
  handleUi('ai-trader-ui:execute', (input) => executePrepared({ ...input, source: 'native_ui' }));
  handleUi('ai-trader-ui:stop', stopAll);

  function stopActiveOperations() {
    for (const controller of operations) controller.abort();
    operations.clear();
  }

  return {
    status,
    dispose() {
      stopActiveOperations();
      analyses.clear();
      plans.invalidateAll();
      internalBrowser.setAiTraderNativeHandlers(null);
      void engine.dispose().catch(() => {});
      void nativeRuntime.dispose().catch(() => {});
      if (aiTraderWindow && !aiTraderWindow.isDestroyed()) aiTraderWindow.destroy();
      for (const channel of ['ai-trader-status', 'ai-trader-monitor-open', 'ai-trader-install', 'ai-trader-lifecycle', 'ai-trader-open', 'ai-trader-uninstall', ...UI_CHANNELS]) {
        try { ipcMain.removeHandler(channel); } catch {}
      }
    },
  };
}

function assertProvider(value) {
  if (!PROVIDERS.has(value)) throw coded('AI_TRADER_PROVIDER_INVALID', 'Invalid AI Trader provider.', 400);
}

function assertModel(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw coded('AI_TRADER_MODEL_INVALID', 'Invalid AI Trader model.', 400);
}

function normalizeLlmUiRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw coded('AI_TRADER_LLM_UI_INVALID', 'Invalid AI Trader LLM setting request.', 400);
  }
  if (Object.keys(value).some((key) => key !== 'method' && key !== 'payload')) {
    throw coded('AI_TRADER_LLM_UI_INVALID', 'Invalid AI Trader LLM setting request.', 400);
  }
  const method = String(value.method || '');
  const payload = value.payload && typeof value.payload === 'object' && !Array.isArray(value.payload)
    ? { ...value.payload }
    : {};
  const allowedByMethod = {
    getSettings: [],
    listProviders: ['force'],
    listModels: ['provider', 'force'],
    testProvider: ['provider', 'model'],
    startCodexLogin: [],
    getCodexLogin: ['id'],
    stopCodexLogin: ['id'],
    updateConfig: ['inferenceSource', 'provider', 'model', 'reasoning', 'timeoutMs', 'includeCharts', 'includeOhlcv', 'ohlcvSource', 'acceptDisclosure'],
    syncMode: [],
    openCharts: ['symbols', 'isUseBtcUrl', 'symbolPrefix', 'btcPrefix', 'url', 'btcUrl', 'timeframe', 'btcTimeframe'],
    readScreenshots: ['ids'],
    deleteScreenshots: ['ids'],
    analyze: ['symbols'],
    installTradingView: [],
  };
  const allowed = allowedByMethod[method];
  if (!allowed || Object.keys(payload).some((key) => !allowed.includes(key))) {
    throw coded('AI_TRADER_LLM_UI_INVALID', 'Invalid AI Trader LLM setting request.', 400);
  }
  if (method === 'readScreenshots' || method === 'deleteScreenshots') {
    payload.ids = normalizeNativeScreenshotIds(payload.ids);
  }
  if (method === 'getCodexLogin' || method === 'stopCodexLogin') {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(String(payload.id || ''))) {
      throw coded('AI_TRADER_LOGIN_SESSION_INVALID', 'Invalid Codex login session.', 400);
    }
    payload.id = String(payload.id);
  }
  return { method, payload };
}

function normalizeLegacyStorageInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'Invalid AI Trader storage request.', 400);
  }
  if (Object.keys(value).some((key) => !['area', 'operation', 'value'].includes(key))) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'Invalid AI Trader storage request.', 400);
  }
  const area = value.area === 'local' || value.area === 'session' ? value.area : '';
  const operation = ['get', 'set', 'remove', 'changes'].includes(value.operation) ? value.operation : '';
  const hasValue = Object.prototype.hasOwnProperty.call(value, 'value');
  if (!area || !operation || (!hasValue && !['get', 'changes'].includes(operation)) || (operation === 'changes' && hasValue)) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'Invalid AI Trader storage request.', 400);
  }
  const input = value.value;
  const strings = (row) => typeof row === 'string' || (
    Array.isArray(row) && row.length <= 512 && row.every((item) => typeof item === 'string' && item.length <= 512)
  );
  if (operation === 'get' && hasValue && input !== null && !strings(input) && (!input || typeof input !== 'object' || Array.isArray(input))) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'Invalid AI Trader storage keys.', 400);
  }
  if (operation === 'set' && (!input || typeof input !== 'object' || Array.isArray(input))) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'Invalid AI Trader storage values.', 400);
  }
  if (operation === 'remove' && !strings(input)) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'Invalid AI Trader storage keys.', 400);
  }
  let serialized;
  try { serialized = hasValue ? JSON.stringify(input) : ''; } catch {
    throw coded('AI_TRADER_STORAGE_INVALID', 'AI Trader storage values must be serializable.', 400);
  }
  if (Buffer.byteLength(serialized || '') > 8 * 1024 * 1024) {
    throw coded('AI_TRADER_STORAGE_INVALID', 'AI Trader storage request is too large.', 413);
  }
  return { area, operation, ...(hasValue ? { value: input } : {}) };
}

function normalizeLegacyUiMessage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw coded('AI_TRADER_MESSAGE_INVALID', 'Invalid AI Trader UI message.', 400);
  }
  if (Object.keys(value).some((key) => !['id', 'timestamp', 'type', 'payload'].includes(key))) {
    throw coded('AI_TRADER_MESSAGE_INVALID', 'Invalid AI Trader UI message.', 400);
  }
  const requestedType = typeof value.type === 'string' ? value.type.slice(0, 100) : '';
  const type = Object.prototype.hasOwnProperty.call(LEGACY_UI_MESSAGE_POLICIES, requestedType) ? requestedType : '';
  if (!type || (value.payload !== undefined && (!value.payload || typeof value.payload !== 'object' || Array.isArray(value.payload)))) {
    throw coded('AI_TRADER_MESSAGE_INVALID', `This AI Trader UI action is not available through the native page${requestedType ? `: ${requestedType}` : '.'}`, 400);
  }
  const normalized = {
    type,
    id: typeof value.id === 'string' ? value.id.slice(0, 200) : '',
    timestamp: Number.isFinite(Number(value.timestamp)) ? Number(value.timestamp) : Date.now(),
    ...(value.payload === undefined ? {} : { payload: value.payload }),
  };
  let serialized;
  try { serialized = JSON.stringify(normalized); } catch {
    throw coded('AI_TRADER_MESSAGE_INVALID', 'AI Trader UI messages must be serializable.', 400);
  }
  if (Buffer.byteLength(serialized) > 1024 * 1024) {
    throw coded('AI_TRADER_MESSAGE_INVALID', 'AI Trader UI message is too large.', 413);
  }
  return normalized;
}

function exactLegacyPayload(value, key) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((item) => item !== key)) {
    throw coded('AI_TRADER_MESSAGE_INVALID', 'Invalid AI Trader page state.', 400);
  }
  return value;
}

function normalizeNativeSymbolList(value) {
  if (!Array.isArray(value) || value.length > 8) {
    throw coded('AI_TRADER_SYMBOLS_INVALID', 'Choose no more than 8 symbols.', 400);
  }
  const result = value.map((symbol) => String(symbol || '').trim().toUpperCase());
  if (new Set(result).size !== result.length || result.some((symbol) => !SYMBOL.test(symbol))) {
    throw coded('AI_TRADER_SYMBOLS_INVALID', 'The symbol list is invalid or contains duplicates.', 400);
  }
  return result;
}

function normalizeNativeLoginPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw coded('AI_TRADER_LOGIN_INVALID', 'Invalid AI Trader login input.', 400);
  }
  const allowed = new Set(['api', 'secret', 'exChangeType', 'uid', 'password', 'walletAddress', 'vaultAddress']);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw coded('AI_TRADER_LOGIN_INVALID', 'Invalid AI Trader login input.', 400);
  }
  const field = (name, maxLength = 512) => {
    const result = typeof value[name] === 'string' ? value[name].trim() : '';
    if (result.length > maxLength) throw coded('AI_TRADER_LOGIN_INVALID', 'Invalid AI Trader login input.', 400);
    return result;
  };
  const api = field('api', 42);
  const secret = field('secret', 66);
  const exChangeType = field('exChangeType', 40).toLowerCase();
  const vaultAddress = field('vaultAddress', 42);
  if (exChangeType !== 'hyperliquid') {
    throw coded('AI_TRADER_EXCHANGE_UNSUPPORTED', 'The native AI Trader runtime supports Hyperliquid only.', 400);
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(api)) {
    throw coded('AI_TRADER_ACCOUNT_INVALID', 'Enter the Hyperliquid master account / public address.', 400);
  }
  if (!/^(?:0x)?[0-9a-fA-F]{64}$/.test(secret)) {
    throw coded('AI_TRADER_SIGNER_INVALID', 'Enter a valid Hyperliquid API-wallet private key.', 400);
  }
  if (vaultAddress && !/^0x[0-9a-fA-F]{40}$/.test(vaultAddress)) {
    throw coded('AI_TRADER_VAULT_INVALID', 'Enter a valid Hyperliquid vault address.', 400);
  }
  return {
    api,
    secret,
    exChangeType: 'hyperliquid',
    uid: '',
    password: '',
    walletAddress: api,
    ...(vaultAddress ? { vaultAddress } : {}),
  };
}

function legacyChartSymbols(value, storage, { allowEmpty = false } = {}) {
  const payload = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  let symbols = Array.isArray(payload.symbols)
    ? payload.symbols
    : Array.isArray(payload.selectedSymbols)
      ? payload.selectedSymbols
      : typeof payload.symbol === 'string'
        ? [payload.symbol]
        : [];
  if (!symbols.length) {
    const stored = storage.run({ area: 'local', operation: 'get', value: 'startPageSelectedSymbols' });
    const selected = stored.startPageSelectedSymbols;
    symbols = selected?.data?.data || selected?.data || selected || [];
  }
  if ((!Array.isArray(symbols) || !symbols.length) && allowEmpty) return [];
  return normalizeSymbols(symbols);
}

function createNativeAiTraderStorage(storageDir) {
  const root = path.resolve(storageDir);
  const file = path.join(root, AI_TRADER_NATIVE_STORAGE_FILE);
  if (path.dirname(file) !== root || path.basename(file) !== AI_TRADER_NATIVE_STORAGE_FILE) {
    throw coded('AI_TRADER_STORAGE_PATH_INVALID', 'Invalid native AI Trader storage path.', 500);
  }
  const session = Object.create(null);
  const changes = [];
  let local = readLocal();

  function readLocal() {
    try {
      if (!fs.existsSync(file)) return Object.create(null);
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return Object.create(null);
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!parsed || parsed.version !== 1 || !parsed.values || typeof parsed.values !== 'object' || Array.isArray(parsed.values)) {
        return Object.create(null);
      }
      return safeStorageObject(parsed.values);
    } catch {
      return Object.create(null);
    }
  }

  function persist() {
    const serialized = JSON.stringify({ version: 1, values: local });
    if (Buffer.byteLength(serialized) > 16 * 1024 * 1024) {
      throw coded('AI_TRADER_STORAGE_LIMIT', 'AI Trader storage is full.', 507);
    }
    writePrivateFile(file, serialized, { encoding: 'utf8' });
  }

  function enqueue(areaName, row) {
    if (!Object.keys(row).length) return;
    changes.push({ areaName, changes: row });
    if (changes.length > 64) changes.splice(0, changes.length - 64);
  }

  function areaValues(area) {
    return area === 'local' ? local : session;
  }

  function get(area, selector) {
    const values = areaValues(area);
    if (selector === undefined || selector === null) return safeStorageObject(values);
    if (typeof selector === 'string') return Object.prototype.hasOwnProperty.call(values, selector)
      ? { [selector]: cloneStorageValue(values[selector]) }
      : {};
    if (Array.isArray(selector)) {
      return Object.fromEntries(selector
        .filter((key) => Object.prototype.hasOwnProperty.call(values, key))
        .map((key) => [key, cloneStorageValue(values[key])]));
    }
    const result = safeStorageObject(selector);
    for (const key of Object.keys(selector)) {
      if (Object.prototype.hasOwnProperty.call(values, key)) result[key] = cloneStorageValue(values[key]);
    }
    return result;
  }

  function set(area, input, onlyMissing = false) {
    const values = areaValues(area);
    const normalized = safeStorageObject(input);
    const row = {};
    for (const [key, value] of Object.entries(normalized)) {
      if (onlyMissing && Object.prototype.hasOwnProperty.call(values, key)) continue;
      const oldValue = Object.prototype.hasOwnProperty.call(values, key) ? cloneStorageValue(values[key]) : undefined;
      if (JSON.stringify(oldValue) === JSON.stringify(value)) continue;
      values[key] = cloneStorageValue(value);
      row[key] = { ...(oldValue === undefined ? {} : { oldValue }), newValue: cloneStorageValue(value) };
    }
    if (area === 'local' && Object.keys(row).length) persist();
    enqueue(area, row);
    return null;
  }

  function remove(area, selector) {
    const values = areaValues(area);
    const keys = typeof selector === 'string' ? [selector] : selector;
    const row = {};
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
      row[key] = { oldValue: cloneStorageValue(values[key]) };
      delete values[key];
    }
    if (area === 'local' && Object.keys(row).length) persist();
    enqueue(area, row);
    return null;
  }

  return {
    run(input) {
      if (input.operation === 'changes') return changes.splice(0, 64);
      if (input.operation === 'get') return get(input.area, input.value);
      if (input.operation === 'set') return set(input.area, input.value);
      return remove(input.area, input.value);
    },
    importMissing(area, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
      return set(area, input, true);
    },
    erase() {
      local = Object.create(null);
      for (const key of Object.keys(session)) delete session[key];
      changes.splice(0, changes.length);
      fs.rmSync(file, { force: true });
    },
  };
}

function cloneStorageValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function safeStorageObject(value) {
  const result = Object.create(null);
  for (const [key, item] of Object.entries(value || {})) {
    if (['__proto__', 'prototype', 'constructor'].includes(key) || key.length > 512) continue;
    result[key] = cloneStorageValue(item);
  }
  return result;
}

function normalizeNativeScreenshotIds(value) {
  if (!Array.isArray(value) || value.length > 512) {
    throw coded('AI_TRADER_SCREENSHOT_IDS_INVALID', 'Invalid AI Trader screenshot list.', 400);
  }
  const ids = value.map((item) => String(item || '').trim());
  if (new Set(ids).size !== ids.length || ids.some((id) => !/^[A-Za-z0-9._-]{1,180}$/.test(id))) {
    throw coded('AI_TRADER_SCREENSHOT_IDS_INVALID', 'Invalid AI Trader screenshot list.', 400);
  }
  return ids;
}

function createAiTraderMonitorSnapshotStore(snapshotDir) {
  const root = path.resolve(snapshotDir);
  const file = path.join(root, AI_TRADER_MONITOR_SNAPSHOT_FILE);
  if (path.dirname(file) !== root || path.basename(file) !== AI_TRADER_MONITOR_SNAPSHOT_FILE) {
    throw coded('AI_TRADER_MONITOR_PATH_INVALID', 'Invalid AI Trader monitor snapshot path.', 500);
  }

  const safeSnapshot = () => ({
    version: 1,
    configured: false,
    readOnly: true,
    venue: 'hyperliquid',
    network: 'mainnet',
    address: null,
    accountMode: 'unknown',
    balanceSource: 'unavailable',
    accountStateRevision: null,
    balance: null,
    collateral: null,
    positions: [],
    openOrders: [],
    lastRefreshedAt: null,
    socket: { phase: 'stopped', connectedAt: null, lastMessageAt: null },
    lastError: null,
  });

  return {
    write(snapshot) {
      const value = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : safeSnapshot();
      const serialized = JSON.stringify({ version: 1, writtenAt: new Date().toISOString(), snapshot: value });
      if (Buffer.byteLength(serialized) > 512 * 1024) {
        throw coded('AI_TRADER_MONITOR_SNAPSHOT_TOO_LARGE', 'AI Trader monitor snapshot is too large.', 507);
      }
      writePrivateFileInSharedDir(file, serialized, { encoding: 'utf8' });
    },
    erase() {
      fs.rmSync(file, { force: true });
    },
  };
}

function createNativeAiTraderScreenshotStore(storageDir) {
  const storageRoot = path.resolve(storageDir);
  const root = path.join(storageRoot, AI_TRADER_NATIVE_SCREENSHOT_FOLDER);
  if (path.dirname(root) !== storageRoot || path.basename(root) !== AI_TRADER_NATIVE_SCREENSHOT_FOLDER) {
    throw coded('AI_TRADER_SCREENSHOT_PATH_INVALID', 'Invalid native AI Trader screenshot path.', 500);
  }

  const fileFor = (id) => {
    const [normalized] = normalizeNativeScreenshotIds([id]);
    const file = path.join(root, `${normalized}.image`);
    if (path.dirname(file) !== root) throw coded('AI_TRADER_SCREENSHOT_PATH_INVALID', 'Invalid native AI Trader screenshot path.', 500);
    return file;
  };

  const ensureRoot = () => {
    ensurePrivateDir(root);
  };

  const mimeType = (buffer) => {
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
    if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return 'image/png';
  };

  return {
    write(input) {
      const id = normalizeNativeScreenshotIds([input?.id])[0];
      const raw = String(input?.data || '').replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '');
      if (!raw || raw.length > 24 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
        throw coded('AI_TRADER_SCREENSHOT_INVALID', 'Invalid AI Trader screenshot data.', 400);
      }
      const buffer = Buffer.from(raw, 'base64');
      if (!buffer.length || buffer.length > 16 * 1024 * 1024) {
        throw coded('AI_TRADER_SCREENSHOT_INVALID', 'Invalid AI Trader screenshot data.', 400);
      }
      ensureRoot();
      const file = fileFor(id);
      writePrivateFile(file, buffer);
      return { saved: true, id };
    },
    read(value) {
      const ids = normalizeNativeScreenshotIds(value);
      const images = {};
      let totalBytes = 0;
      for (const id of ids) {
        try {
          const file = fileFor(id);
          const stat = fs.statSync(file);
          if (!stat.isFile() || stat.size <= 0 || stat.size > 16 * 1024 * 1024) continue;
          totalBytes += stat.size;
          if (totalBytes > 64 * 1024 * 1024) break;
          const buffer = fs.readFileSync(file);
          images[id] = `data:${mimeType(buffer)};base64,${buffer.toString('base64')}`;
        } catch {}
      }
      return images;
    },
    remove(value) {
      const ids = normalizeNativeScreenshotIds(value || []);
      let removed = 0;
      for (const id of ids) {
        try {
          const file = fileFor(id);
          if (fs.existsSync(file)) removed += 1;
          fs.rmSync(file, { force: true });
        } catch {}
      }
      return { removed };
    },
    cleanup(input = {}) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !['all', 'before'].includes(key))) {
        throw coded('AI_TRADER_SCREENSHOT_CLEANUP_INVALID', 'Invalid AI Trader screenshot cleanup request.', 400);
      }
      if (input.all === true) {
        fs.rmSync(root, { recursive: true, force: true });
        return { removedAll: true };
      }
      const before = Number(input.before);
      if (!Number.isFinite(before) || before < 0 || before > Date.now()) {
        throw coded('AI_TRADER_SCREENSHOT_CLEANUP_INVALID', 'Invalid AI Trader screenshot cleanup request.', 400);
      }
      let removed = 0;
      try {
        for (const name of fs.readdirSync(root)) {
          if (!/^([A-Za-z0-9._-]{1,180})\.image$/.test(name)) continue;
          const file = path.join(root, name);
          const stat = fs.statSync(file);
          if (stat.isFile() && stat.mtimeMs < before) {
            fs.rmSync(file, { force: true });
            removed += 1;
          }
        }
      } catch {}
      return { removed };
    },
    erase() { fs.rmSync(root, { recursive: true, force: true }); },
  };
}

function createNativeAiTraderOrderFailureLog(storageDir) {
  const root = path.resolve(storageDir);
  const file = path.join(root, AI_TRADER_ORDER_FAILURE_LOG_FILE);
  const rotated = `${file}.1`;
  if (path.dirname(file) !== root || path.basename(file) !== AI_TRADER_ORDER_FAILURE_LOG_FILE) {
    throw coded('AI_TRADER_ORDER_LOG_PATH_INVALID', 'Invalid native AI Trader order-failure log path.', 500);
  }

  const ensureRoot = () => {
    ensurePrivateDir(root);
  };

  const rotateIfNeeded = () => {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size <= AI_TRADER_ORDER_FAILURE_LOG_MAX_BYTES) return;
      fs.rmSync(rotated, { force: true });
      fs.renameSync(file, rotated);
      securePrivateState(rotated, 'file');
    } catch {}
  };

  return {
    append(input = {}) {
      ensureRoot();
      rotateIfNeeded();
      const record = normalizeOrderFailureLogRecord(input);
      const line = `${JSON.stringify(record)}\n`;
      fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
      securePrivateState(file, 'file');
      return { logged: true, path: file, rotatedPath: fs.existsSync(rotated) ? rotated : null };
    },
    erase() {
      fs.rmSync(file, { force: true });
      fs.rmSync(rotated, { force: true });
    },
  };
}

function normalizeOrderFailureLogRecord(input) {
  const now = new Date().toISOString();
  const source = String(input?.source || 'unknown').replace(/[^A-Za-z0-9._:-]+/g, '_').slice(0, 80) || 'unknown';
  const phase = String(input?.phase || 'unknown').replace(/[^A-Za-z0-9._:-]+/g, '_').slice(0, 80) || 'unknown';
  const error = input?.error && typeof input.error === 'object'
    ? input.error
    : { message: input?.message || input?.error || 'Unknown error' };
  const message = redactOrderFailureString(error.message || input?.message || 'Unknown error', 1000);
  return {
    schemaVersion: 1,
    recordedAt: now,
    source,
    phase,
    symbol: typeof input?.symbol === 'string' ? input.symbol.slice(0, 80) : null,
    jobId: typeof input?.jobId === 'string' ? input.jobId.slice(0, 120) : null,
    planDigest: typeof input?.planDigest === 'string' ? input.planDigest.slice(0, 160) : null,
    side: typeof input?.side === 'string' ? input.side.slice(0, 20) : null,
    amount: Number.isFinite(Number(input?.amount)) ? Number(input.amount) : null,
    leverage: Number.isFinite(Number(input?.leverage)) ? Number(input.leverage) : null,
    isLimitOrder: input?.isLimitOrder === true,
    tpSl: input?.tpSl === true,
    error: {
      name: typeof error.name === 'string' ? redactOrderFailureString(error.name, 120) : 'Error',
      message,
      stack: typeof error.stack === 'string' ? redactOrderFailureString(error.stack, 3000) : '',
    },
    order: sanitizeOrderFailureValue(input?.order),
    decisions: sanitizeOrderFailureValue(input?.decisions),
    readback: sanitizeOrderFailureValue(input?.readback),
    context: sanitizeOrderFailureValue(input?.context),
  };
}

function sanitizeOrderFailureValue(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (depth > 4) return '[truncated]';
  if (typeof value === 'string') return redactOrderFailureString(value, 1000);
  if (typeof value === 'number' || typeof value === 'boolean') return Number.isFinite(value) || typeof value === 'boolean' ? value : null;
  if (typeof value !== 'object') return String(value).slice(0, 120);
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => sanitizeOrderFailureValue(item, depth + 1));
  const result = {};
  for (const [key, item] of Object.entries(value).slice(0, 80)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
    const safeKey = String(key).slice(0, 120);
    if (/(?:secret|private|password|credential|token|apikey|api_key|signer)/i.test(safeKey)) {
      result[safeKey] = '[redacted]';
    } else if (/^(?:data|image|screenshot|base64|raw)$/i.test(safeKey)) {
      result[safeKey] = '[omitted]';
    } else {
      result[safeKey] = sanitizeOrderFailureValue(item, depth + 1);
    }
  }
  return result;
}

function redactOrderFailureString(value, limit) {
  return String(value || '')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/data:image\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, '[omitted-image]')
    .replace(/[A-Za-z0-9+/]{200,}={0,2}/g, '[omitted-base64]')
    .replace(/[\r\t]+/g, ' ')
    .slice(0, limit);
}

function prepareNativeAiTraderUi(storageDir, runtimePath) {
  const root = path.resolve(storageDir);
  const target = path.join(root, 'ai-trader-native-ui');
  if (path.dirname(target) !== root || path.basename(target) !== 'ai-trader-native-ui') {
    throw coded('AI_TRADER_UI_PATH_INVALID', 'Invalid native AI Trader UI path.', 500);
  }
  if (!runtimePath || !fs.existsSync(runtimePath) || !fs.existsSync(AI_TRADER_NATIVE_BOOTSTRAP_PATH)) {
    throw coded('AI_TRADER_UI_MISSING', 'Bundled native AI Trader UI files are missing.', 500);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(runtimePath, target, { recursive: true });

  const manifest = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'));
  if (manifest?.version !== '1.0.148') {
    throw coded('AI_TRADER_UI_VERSION_INVALID', 'Bundled AI Trader UI version is not approved.', 500);
  }
  const vendorPath = path.join(target, 'js', 'vendor.js');
  let vendor = fs.readFileSync(vendorPath, 'utf8');
  const timeoutAnchor = 'async sendMessage(e,t=6e4){return new Promise((i,s)=>{';
  const timeoutPatch = 'async sendMessage(e,t="LOGIN"===e?.type?3e4:6e4){return new Promise((i,s)=>{';
  const failureAnchor = '}catch(e){}finally{S(!1)}}},b?"Logging in...":"Login"';
  const failurePatch = '}catch(e){globalThis.__cortexAiTraderLoginError?.(e)}finally{S(!1)}}},b?"Logging in...":"Login"';
  const filePermissionAnchor = 'if(!await(0,F.mj)())return alert("You need provide File permission");';
  const filePermissionPatch = 'if(!await globalThis.__cortexAiTraderFilesystem.permission())return alert("AI Trader screenshot storage is unavailable");';
  const screenshotReadAnchor = '(0,F.HY)(';
  const screenshotDeleteAnchor = '(0,F.vS)(';
  const occurrenceCount = (source, needle) => source.split(needle).length - 1;
  if (!vendor.includes(timeoutAnchor) || !vendor.includes(failureAnchor)
    || occurrenceCount(vendor, filePermissionAnchor) !== 1
    || occurrenceCount(vendor, screenshotReadAnchor) !== 2
    || occurrenceCount(vendor, screenshotDeleteAnchor) !== 1) {
    throw coded('AI_TRADER_UI_ANCHOR_INVALID', 'Bundled AI Trader UI no longer matches its reviewed native anchors.', 500);
  }
  vendor = vendor
    .replace(timeoutAnchor, timeoutPatch)
    .replace(failureAnchor, failurePatch)
    .replace(filePermissionAnchor, filePermissionPatch)
    .split(screenshotReadAnchor).join(' globalThis.__cortexAiTraderFilesystem.read(')
    .split(screenshotDeleteAnchor).join(' globalThis.__cortexAiTraderFilesystem.remove(');
  const pageBridge = fs.readFileSync(AI_TRADER_PAGE_BRIDGE_PATH, 'utf8').trim();
  fs.writeFileSync(vendorPath, `${pageBridge}\n${vendor}`, { mode: 0o600 });

  const bootstrapName = 'cortex-native-bootstrap.js';
  fs.copyFileSync(AI_TRADER_NATIVE_BOOTSTRAP_PATH, path.join(target, bootstrapName));
  const optionsPath = path.join(target, 'options.html');
  const options = fs.readFileSync(optionsPath, 'utf8');
  const scriptAnchor = '    <script src="js/vendor.js"></script>';
  if (!options.includes(scriptAnchor)) {
    throw coded('AI_TRADER_UI_ANCHOR_INVALID', 'Bundled AI Trader page no longer matches its reviewed native anchor.', 500);
  }
  fs.writeFileSync(optionsPath, options.replace(scriptAnchor, `    <script src="${bootstrapName}"></script>\n${scriptAnchor}`), { mode: 0o600 });
  return target;
}

function removeNativeAiTraderUi(storageDir) {
  const root = path.resolve(storageDir);
  const target = path.join(root, 'ai-trader-native-ui');
  if (path.dirname(target) !== root || path.basename(target) !== 'ai-trader-native-ui') {
    throw coded('AI_TRADER_UI_PATH_INVALID', 'Invalid native AI Trader UI path.', 500);
  }
  fs.rmSync(target, { recursive: true, force: true });
}

function normalizeSymbols(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) throw coded('AI_TRADER_SYMBOLS_INVALID', 'Choose between 1 and 8 symbols.', 400);
  const result = value.map((symbol) => String(symbol || '').trim().toUpperCase());
  if (new Set(result).size !== result.length || result.some((symbol) => !SYMBOL.test(symbol))) {
    throw coded('AI_TRADER_SYMBOLS_INVALID', 'The symbol list is invalid or contains duplicates.', 400);
  }
  return result;
}

function isBtcSymbol(symbol) {
  return BTC_SYMBOL.test(String(symbol || '').trim().toUpperCase());
}

function withRequiredBtcContext(payload = {}) {
  const symbols = Array.isArray(payload?.symbols)
    ? payload.symbols.map((symbol) => String(symbol || '').trim().toUpperCase())
    : [];
  return {
    ...payload,
    isUseBtcUrl: symbols.some((symbol) => !isBtcSymbol(symbol)),
  };
}

function attachTradingViewCaptures(request, rawCaptures, options = {}) {
  if (!request?.snapshot || !Array.isArray(request.snapshot.symbols) || !Array.isArray(rawCaptures)) {
    throw coded('AI_TRADER_CHART_CAPTURE_INVALID', 'TradingView chart capture returned an invalid result.', 502);
  }
  const includeImage = options.includeImage !== false;
  const includeOhlcv = options.includeOhlcv === true;
  const captures = new Map();
  for (const capture of rawCaptures) {
    const symbol = String(capture?.symbol || '');
    if (!request.snapshot.symbols.includes(symbol) || captures.has(symbol)) {
      throw coded('AI_TRADER_CHART_CAPTURE_INVALID', 'TradingView chart capture returned an unexpected symbol.', 502);
    }
    captures.set(symbol, capture);
  }
  if (captures.size !== request.snapshot.symbols.length) {
    throw coded('AI_TRADER_CHART_CAPTURE_INCOMPLETE', 'TradingView did not return a screenshot for every selected symbol.', 502);
  }
  const charts = [];
  const ohlcvContexts = [];
  const attachments = [];
  for (const [index, symbol] of request.snapshot.symbols.entries()) {
    const capture = captures.get(symbol);
    const id = `${request.snapshot.snapshotId}:${index}`;
    const capturedAt = Number.isFinite(Date.parse(capture?.capturedAt))
      ? new Date(capture.capturedAt).toISOString()
      : new Date().toISOString();
    if (includeImage) {
      const data = String(capture?.data || '');
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
        throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned invalid screenshot data for ${symbol}.`, 502);
      }
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length < 4 || bytes.length > 2 * 1024 * 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.toString('base64') !== data) {
        throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned an invalid bounded JPEG for ${symbol}.`, 502);
      }
      charts.push({
        id,
        symbol,
        mimeType: 'image/jpeg',
        capturedAt,
        width: 0,
        height: 0,
        byteLength: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      attachments.push({ id, symbol, mimeType: 'image/jpeg', data });
    }
    if (includeOhlcv) {
      ohlcvContexts.push(normalizeTradingViewOhlcvContext(capture?.analysisContext, { id, symbol, index }));
    }
  }
  return {
    ...request,
    snapshot: { ...request.snapshot, charts, ohlcvContexts },
    attachments,
  };
}

function normalizeTradingViewOhlcvContext(value, { id, symbol, index }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView did not return OHLCV context for ${symbol}.`, 502);
  }
  if (String(value.id || '') !== `${index}:ohlcv`) {
    throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned an unexpected OHLCV context for ${symbol}.`, 502);
  }
  const timeframe = value.timeframe == null ? null : String(value.timeframe || '').trim();
  const bars = Array.isArray(value.bars) ? value.bars.map((bar, barIndex) => {
    if (!bar || typeof bar !== 'object' || Array.isArray(bar)) {
      throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned an invalid OHLCV bar for ${symbol}.`, 502);
    }
    const time = Number(bar.time);
    const open = Number(bar.open);
    const high = Number(bar.high);
    const low = Number(bar.low);
    const close = Number(bar.close);
    const volume = Number(bar.volume);
    if (![time, open, high, low, close, volume].every(Number.isFinite)) {
      throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned a non-numeric OHLCV bar for ${symbol}.`, 502);
    }
    return { time, open, high, low, close, volume };
  }) : null;
  if (!bars || bars.length < 1) {
    throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned no OHLCV bars for ${symbol}.`, 502);
  }
  const barCount = Number(value.barCount);
  if (Number.isFinite(barCount) && barCount !== bars.length) {
    throw coded('AI_TRADER_CHART_CAPTURE_INVALID', `TradingView returned a mismatched OHLCV bar count for ${symbol}.`, 502);
  }
  return {
    id,
    symbol,
    timeframe: timeframe || null,
    capturedAt: String(value.capturedAt || new Date().toISOString()),
    barCount: bars.length,
    totalAvailable: Number.isFinite(Number(value.totalAvailable)) ? Number(value.totalAvailable) : null,
    source: String(value.source || 'tradingview-mcp'),
    bars,
  };
}

function normalizeConnectionInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw coded('AI_TRADER_CONNECTION_INVALID', 'Invalid Hyperliquid connection input.', 400);
  const allowed = new Set(['accountAddress', 'privateKey', 'vaultAddress', 'network']);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw coded('AI_TRADER_CONNECTION_INVALID', 'Invalid Hyperliquid connection input.', 400);
  const accountAddress = String(value.accountAddress || '').trim();
  const privateKey = String(value.privateKey || '').trim();
  const vaultAddress = String(value.vaultAddress || '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(accountAddress)) throw coded('AI_TRADER_ACCOUNT_INVALID', 'Invalid Hyperliquid master account address.', 400);
  if (privateKey && !/^(?:0x)?[0-9a-fA-F]{64}$/.test(privateKey)) throw coded('AI_TRADER_SIGNER_INVALID', 'Invalid Hyperliquid API wallet private key.', 400);
  if (vaultAddress && !/^0x[0-9a-fA-F]{40}$/.test(vaultAddress)) throw coded('AI_TRADER_VAULT_INVALID', 'Invalid Hyperliquid vault address.', 400);
  if (value.network !== 'mainnet' && value.network !== 'testnet') throw coded('AI_TRADER_NETWORK_INVALID', 'Invalid Hyperliquid network.', 400);
  if (value.network === 'mainnet' && !AI_TRADER_MAINNET_ENABLED) {
    throw coded('AI_TRADER_MAINNET_DISABLED', 'Hyperliquid mainnet is disabled by the Cortex rollout gate. Use testnet.', 403);
  }
  return { accountAddress, privateKey, vaultAddress, network: value.network };
}

function assertExecutionNetwork(network) {
  if (network !== 'mainnet' && network !== 'testnet') throw coded('AI_TRADER_NETWORK_INVALID', 'Invalid Hyperliquid execution network.', 400);
  if (network === 'mainnet' && !AI_TRADER_MAINNET_ENABLED) {
    throw coded('AI_TRADER_MAINNET_DISABLED', 'Hyperliquid mainnet execution is disabled by the Cortex rollout gate.', 403);
  }
}

function normalizeRiskInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw coded('AI_TRADER_RISK_INVALID', 'Invalid AI Trader risk policy.', 400);
  const bounds = {
    minimumConfidence: [0, 100],
    maxLeverage: [1, 100],
    maxNotionalUsdPerSymbol: [1, 1_000_000],
    maxTotalNotionalUsd: [1, 5_000_000],
    maxPositionPctOfFreeBalance: [0.1, 100],
    maxSlippageBps: [0, 10_000],
  };
  const allowed = new Set([...Object.keys(bounds), 'orderType']);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw coded('AI_TRADER_RISK_INVALID', 'Invalid AI Trader risk policy.', 400);
  const result = {};
  for (const [key, [min, max]] of Object.entries(bounds)) {
    const number = Number(value[key]);
    if (!Number.isFinite(number) || number < min || number > max) throw coded('AI_TRADER_RISK_INVALID', `Invalid risk field: ${key}.`, 400);
    result[key] = number;
  }
  if (value.orderType !== 'market' && value.orderType !== 'limit') throw coded('AI_TRADER_RISK_INVALID', 'Invalid order type.', 400);
  result.orderType = value.orderType;
  return result;
}

function trimAnalyses(analyses) {
  const now = Date.now();
  for (const [id, row] of analyses) {
    if (Date.parse(row.snapshot.expiresAt) <= now) analyses.delete(id);
  }
  if (analyses.size <= 20) return;
  for (const [id] of [...analyses.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt).slice(0, analyses.size - 20)) {
    analyses.delete(id);
  }
}

function publicMessage(error) {
  return String(error?.message || error || 'AI Trader operation failed')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);
}

function coded(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status, operationId: randomUUID() });
}

module.exports = {
  AI_TRADER_PRODUCT_ID,
  createAiTraderController,
  __testUtils: {
    attachTradingViewCaptures,
    createAiTraderMonitorSnapshotStore,
    createNativeAiTraderInstallState,
    createNativeAiTraderOrderFailureLog,
    createNativeAiTraderScreenshotStore,
    createNativeAiTraderStorage,
    legacyUiMessagePolicies: LEGACY_UI_MESSAGE_POLICIES,
    normalizeConnectionInput,
    normalizeNativeLoginPayload,
    normalizeNativeScreenshotIds,
    normalizeRiskInput,
    normalizeSymbols,
    prepareNativeAiTraderUi,
    publicMessage,
  },
};

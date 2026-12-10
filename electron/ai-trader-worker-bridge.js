/* CORTEX_AI_TRADER_BRIDGE_START */
/*
 * Injected into the reviewed AI Trader background bundle when the Electron
 * utility engine starts. This snippet deliberately runs inside the bundle closure so it can
 * reuse the existing chart and exchange adapters without exposing them as a
 * generic extension-eval surface.
 *
 * The minified identifiers referenced here are pinned by
 * scripts/verify-ai-trader-bundle.ts for the reviewed 1.0.148 artifact.
 */
const CORTEX_CLI_SENTINEL = 'cortex-cli';

function cortexCliAttachment(value, fallbackType = 'image/jpeg') {
  const raw = String(value || '');
  const match = raw.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/i);
  if (match) return { mimeType: `image/${match[1].toLowerCase()}`, data: match[2] };
  if (!raw) return null;
  const mimeType = raw.startsWith('/9j/')
    ? 'image/jpeg'
    : raw.startsWith('iVBORw0KGgo')
      ? 'image/png'
      : fallbackType;
  return { mimeType, data: raw };
}

function cortexCliToolSchema(tool) {
  const row = tool?.function || tool || {};
  const schema = row.parameters || row.input_schema;
  if (!schema || typeof schema !== 'object') throw new Error('AI Trader compatibility schema is unavailable.');
  return schema;
}

function cortexElectronRequest(method, payload = {}) {
  const host = globalThis.__cortexAiTraderElectron;
  if (!host || typeof host[method] !== 'function') {
    throw new Error(`Cortex AI Trader Electron engine operation is unavailable: ${method}`);
  }
  return host[method](payload);
}

function cortexNumeric(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

// The native Electron runtime owns the Hyperliquid feed and the `socketState`
// flag it publishes. The reviewed bundle ships its own competing socket
// manager, and destroying an instance after the fact does not stop it: its
// error path unconditionally calls renewSocket() 200ms later, it has no
// stop/pause guard, and DESTROY_SOCKET drops the only reference to it, leaving
// an unreachable instance that reconnects forever. Neutralize the class before
// any instance exists instead. The constructor binds these methods per
// instance, so this must run at bundle-load time to take effect.
function cortexDisableLegacyExchangeSocket(socketClass) {
  const prototype = socketClass?.prototype;
  if (!prototype || prototype.__cortexLegacySocketDisabled === true) return false;
  Object.defineProperty(prototype, '__cortexLegacySocketDisabled', { configurable: true, value: true });
  prototype.renewSocket = async function cortexDisabledRenewSocket() {
    this._connection = null;
    this._socketState = false;
    return null;
  };
  prototype.handleSocketError = async function cortexDisabledHandleSocketError() {
    this._socketState = false;
    return null;
  };
  return true;
}

function cortexNormalizeChartTimeframe(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const upper = raw.toUpperCase().replace(/\s+/g, '');
  if (['D', '1D', 'DAY', 'DAILY'].includes(upper)) return 'D';
  if (['W', '1W', 'WEEK', 'WEEKLY'].includes(upper)) return 'W';
  if (['M', '1M', 'MONTH', 'MONTHLY'].includes(upper)) return 'M';
  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '');
  const hour = compact.match(/^(\d{1,3})(h|hr|hrs|hour|hours)$/);
  if (hour) {
    const minutes = Number(hour[1]) * 60;
    return minutes >= 60 && minutes <= 10_080 ? String(minutes) : null;
  }
  const minute = compact.match(/^(\d{1,5})(m|min|mins|minute|minutes)?$/);
  if (minute) {
    const minutes = Number(minute[1]);
    return Number.isInteger(minutes) && minutes >= 1 && minutes <= 10_080 ? String(minutes) : null;
  }
  return null;
}

function cortexRequestedChartTimeframes(promptText) {
  const text = String(promptText || '');
  const values = [];
  const collect = (pattern, convert) => {
    for (const match of text.matchAll(pattern)) {
      const normalized = cortexNormalizeChartTimeframe(convert(match));
      if (normalized && !values.includes(normalized)) values.push(normalized);
      if (values.length >= 4) break;
    }
  };
  collect(/\b(\d{1,5})\s*[- ]?(m|min|mins|minute|minutes)\b/gi, (match) => `${match[1]}m`);
  collect(/\b(\d{1,3})\s*[- ]?(h|hr|hrs|hour|hours)\b/gi, (match) => `${match[1]}h`);
  collect(/\b(1\s*)?(d|day|daily)\b/gi, () => 'D');
  collect(/\b(1\s*)?(w|week|weekly)\b/gi, () => 'W');
  return values.slice(0, 4);
}

function cortexIsBtcSymbol(symbol) {
  const raw = String(symbol || '').trim().toUpperCase();
  return raw === 'BTCUSDC'
    || raw === 'BTCUSDT'
    || /^BTC\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(raw);
}

function cortexChartTimeframeLabel(timeframe) {
  if (!timeframe) return 'default timeframe';
  if (timeframe === 'D') return '1D';
  if (timeframe === 'W') return '1W';
  if (timeframe === 'M') return '1M';
  const minutes = Number(timeframe);
  if (Number.isInteger(minutes) && minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${timeframe}m`;
}

function cortexNormalizeTradeDecision(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const confidence = Number(value.confidence);
  const normalized = Number.isFinite(confidence) && confidence >= 0 && confidence <= 1
    ? Math.round(confidence * 10_000) / 100
    : confidence;
  const side = String(value.side || '').toLowerCase();
  return {
    ...value,
    side: side === 'long' ? 'buy' : side === 'short' ? 'sell' : value.side,
    confidence: normalized,
    leverage: value.shouldOpen === false ? 1 : value.leverage,
  };
}

function cortexTradeDecisionInstruction() {
  return [
    'Use only the chart image at each attachment index for its named symbol/timeframe.',
    'When chartAttachments is non-empty, it supersedes any older legacy symbol/BTC image for the same symbol.',
    'Return the same trade-decision fields requested by the supplied AI Trader prompt.',
    'Return side as buy or sell only; never return hold, long, short, or an empty side.',
    'Use shouldOpen=false as the only no-trade/HOLD signal.',
    'Confidence is decision confidence on the upstream 1-100 percentage scale, for example 62 not 0.62.',
    'Do not set confidence to 0 just because shouldOpen=false; shouldOpen=false already blocks order submission.',
    'When shouldOpen=false, set leverage=1 even if you are confident that waiting is correct.',
    'The deterministic AI Trader engine will apply every existing confidence, leverage, minimum-notional, position, order, TP/SL, recheck, and partial-close rule after this response.',
  ].join(' ');
}

function cortexLegacySideSchema() {
  return {
    type: 'string',
    enum: ['buy', 'sell'],
  };
}

function cortexBalanceFromExecutionState(state) {
  const balance = state?.balance || {};
  const free = cortexNumeric(balance.free, 0);
  const total = cortexNumeric(balance.total, free);
  const used = cortexNumeric(balance.used, Math.max(0, total - free));
  return {
    free: { USDC: free, USDT: free },
    total: { USDC: total, USDT: total },
    used: { USDC: used, USDT: used },
    info: {
      accountMode: state?.accountMode || 'unknown',
      balanceSource: state?.balanceSource || 'unavailable',
      accountStateRevision: state?.accountStateRevision || null,
      collateral: state?.collateral || null,
    },
  };
}

function cortexStartPageConfig(value) {
  return value?.data?.data || value?.data || value || {};
}

async function cortexCaptureBtcContext(promptText = '') {
  const stored = await chrome.storage.local.get(['startPageFormData']);
  const form = cortexStartPageConfig(stored.startPageFormData);
  const timeframes = cortexRequestedChartTimeframes(promptText || form.firstPrompt || '');
  const captured = await cortexElectronRequest('captureCharts', {
    symbols: ['BTC/USDC:USDC'],
    includeBtc: false,
    url: form.tradingViewUrl,
    btcUrl: form.tradingViewBtcUrl,
    symbolPrefix: form.tradingViewURLEnablePrefix ? form.tradingViewPrefix : 'HYPERLIQUID',
    btcPrefix: form.tradingViewBTCURLEnablePrefix ? form.tradingViewBTCPrefix : undefined,
    ...(timeframes[0] ? { timeframe: timeframes[0] } : {}),
  });
  const first = captured?.captures?.[0];
  if (!first?.data) throw new Error('TradingView MCP returned no BTC context screenshot.');
  return {
    symbol: first.symbol || 'BTC/USDC:USDC',
    timeframe: first.timeframe || timeframes[0] || null,
    mimeType: first.mimeType || 'image/jpeg',
    capturedAt: first.capturedAt || new Date().toISOString(),
    data: first.data,
    dataUrl: `data:${first.mimeType || 'image/jpeg'};base64,${first.data}`,
  };
}

async function cortexEnsureBtcScreenshotInput(input) {
  const symbol = String(input?.job?.symbol || '').trim().toUpperCase();
  if (!input?.job?.id || cortexIsBtcSymbol(symbol)) return input;
  const existingImage = String(input?.btcSymbolFileId || '').trim();
  const existingId = String(input?.screenShotIds?.btc || '').trim();
  if (existingImage && existingId) return input;
  const stored = await chrome.storage.local.get(['promptText', 'checkPositionPrompt', 'originalJobStatus']);
  const isRecheck = stored.originalJobStatus === 'CREATED_ORDER' || stored.originalJobStatus === 'PENDING_ORDER';
  const promptText = String(isRecheck
    ? stored.checkPositionPrompt || input?.job?.reCheckPrompt || ''
    : stored.promptText || input?.job?.firstPrompt || '');
  const btc = await cortexCaptureBtcContext(promptText);
  const screenshotId = await Yn.saveScreenshot(input.job.id, 'btcusdt', btc.data);
  const image = await $n.agent.handleImageInput(btc.data);
  await chrome.storage.local.set({
    cortexLastChartCapture: {
      symbol: btc.symbol,
      timeframe: btc.timeframe,
      capturedAt: btc.capturedAt,
      bytes: Math.floor(String(btc.data || '').length * 0.75),
      reason: 'required_btc_context',
    },
  });
  return {
    ...input,
    btcSymbolFileId: image,
    screenShotIds: {
      ...(input?.screenShotIds || {}),
      btc: screenshotId,
    },
  };
}

function cortexPatchHyperliquidAdapter(adapter) {
  if (!adapter) return adapter;
  cortexRepairHyperliquidWalletCredential(adapter);
  if (adapter.__cortexUnifiedAccountPatched === true) return adapter;
  try {
    Object.defineProperty(adapter, '__cortexUnifiedAccountPatched', { configurable: true, value: true });
  } catch {
    adapter.__cortexUnifiedAccountPatched = true;
  }
  const originalGetBalance = typeof adapter.getBalance === 'function' ? adapter.getBalance.bind(adapter) : null;
  const originalFetchBalance = typeof adapter.fetchBalance === 'function' ? adapter.fetchBalance.bind(adapter) : null;
  const unifiedAwareBalance = async (...args) => {
    try {
      const state = await cortexElectronRequest('hyperliquidExecutionState', { reason: 'adapter_balance' });
      if (state?.balance) return cortexBalanceFromExecutionState(state);
    } catch (error) {
      if (!originalGetBalance && !originalFetchBalance) throw error;
    }
    if (originalGetBalance) return originalGetBalance(...args);
    return originalFetchBalance(...args);
  };
  if (originalGetBalance) adapter.getBalance = unifiedAwareBalance;
  if (originalFetchBalance) adapter.fetchBalance = unifiedAwareBalance;
  const originalCreateOrder = typeof adapter.createOrder === 'function' ? adapter.createOrder.bind(adapter) : null;
  if (originalCreateOrder) {
    adapter.createOrder = async (order, jobId) => {
      if (cortexAdapterExchangeId(adapter) === 'hyperliquid') {
        try {
          const state = await cortexElectronRequest('hyperliquidExecutionState', {
            reason: 'adapter_create_order',
            symbols: [String(order?.symbol || '')].filter(Boolean),
          });
          cortexAssertExecutableAccountState(state);
        } catch (error) {
          await cortexRecordOrderFailure(order, error, { phase: 'preflight', jobId });
          throw error;
        }
      }
      try {
        const submittedAt = Date.now();
        const submitted = await originalCreateOrder(order, jobId);
        if (
          cortexAdapterExchangeId(adapter) === 'hyperliquid'
          && globalThis.__cortexAiTrader?._executionActive !== true
        ) {
          await cortexVerifySchedulerOrderReadback(order, submitted, { jobId, submittedAt });
        }
        return submitted;
      } catch (error) {
        await cortexRecordOrderFailure(order, error, { phase: 'createOrder', jobId });
        throw error;
      }
    };
  }
  const originalCreateTpSlOrders = typeof adapter.createTpSlOrders === 'function' ? adapter.createTpSlOrders.bind(adapter) : null;
  if (originalCreateTpSlOrders) {
    adapter.createTpSlOrders = async (order, jobId) => {
      try {
        return await originalCreateTpSlOrders(order, jobId);
      } catch (error) {
        await cortexRecordOrderFailure(order, error, { phase: 'createTpSlOrders', jobId, tpSl: true });
        throw error;
      }
    };
  }
  return adapter;
}

function cortexRepairHyperliquidWalletCredential(adapter) {
  if (cortexAdapterExchangeId(adapter) !== 'hyperliquid') return;
  const connector = adapter?._connector && typeof adapter._connector === 'object' ? adapter._connector : {};
  const accountAddress = String(connector.api || '').trim();
  const vaultAddress = String(connector.vaultAddress || '').trim();
  const walletAddress = vaultAddress || accountAddress;
  if (!/^0x[0-9a-fA-F]{40}$/.test(walletAddress)) return;
  if (!vaultAddress) {
    try { delete connector.vaultAddress; } catch { connector.vaultAddress = undefined; }
    if (Object.prototype.hasOwnProperty.call(adapter, 'vaultAddress')) {
      try { adapter.vaultAddress = undefined; } catch {}
    }
  }
  const shared = adapter.shared;
  if (shared && typeof shared === 'object') {
    if (!vaultAddress && Object.prototype.hasOwnProperty.call(shared, 'vaultAddress')) {
      try { delete shared.vaultAddress; } catch { shared.vaultAddress = undefined; }
    }
    if (!String(shared.walletAddress || '').trim()) {
      try { shared.walletAddress = walletAddress; } catch {}
    }
  }
}

function cortexAdapterExchangeId(adapter) {
  return String(
    adapter?._connector?.exChangeType
    || adapter?._connector?.exchangeType
    || adapter?.shared?.id
    || '',
  ).toLowerCase();
}

function cortexAssertExecutableAccountState(state) {
  const mode = String(state?.accountMode || 'unknown');
  const source = String(state?.balanceSource || 'unavailable');
  if (mode === 'portfolio_margin') {
    throw new Error('AI Trader detected Hyperliquid portfolio margin. Live execution is disabled until portfolio-margin risk checks are implemented.');
  }
  if (mode !== 'standard' && mode !== 'unified') {
    throw new Error('AI Trader could not verify the Hyperliquid account abstraction mode for live execution.');
  }
  if (mode === 'unified' && source !== 'spotClearinghouseState') {
    throw new Error('Unified Hyperliquid execution requires a fresh spotClearinghouseState balance.');
  }
  const free = Number(state?.balance?.free);
  if (!(free > 0)) throw new Error('A fresh positive Hyperliquid available collateral balance is required.');
  return free;
}

async function cortexRecordOrderFailure(order, error, context = {}) {
  const symbol = String(order?.symbol || context.symbol || '').trim() || 'unknown symbol';
  const message = String(error?.message || error || 'Unknown error')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 1000);
  const failure = {
    symbol,
    phase: String(context.phase || 'order'),
    jobId: typeof context.jobId === 'string' ? context.jobId : null,
    side: order?.side || null,
    amount: Number.isFinite(Number(order?.amount)) ? Number(order.amount) : null,
    leverage: Number.isFinite(Number(order?.leverageLevel)) ? Number(order.leverageLevel) : null,
    isLimitOrder: order?.isLimitOrder === true,
    tpSl: context.tpSl === true,
    message,
    recordedAt: Date.now(),
  };
  try {
    await cortexElectronRequest('appendOrderFailureLog', {
      source: 'reviewed_scheduler',
      ...failure,
      order,
      error: {
        name: typeof error?.name === 'string' ? error.name : 'Error',
        message,
        stack: typeof error?.stack === 'string' ? error.stack : '',
      },
    });
  } catch {}
  try {
    await chrome.storage.local.set({
      cortexLastOrderFailure: failure,
      tradingError: `Order failed for ${symbol}: ${message}`,
    });
  } catch {}
  return failure;
}

async function cortexVerifySchedulerOrderReadback(order, submitted, context = {}) {
  const symbol = String(order?.symbol || '').trim();
  if (!symbol) throw new Error('Hyperliquid order symbol is missing.');
  if (!submitted) throw new Error(`Exchange did not acknowledge an order for ${symbol}.`);
  if (cortexTerminalOrderReject(submitted)) throw new Error(`Hyperliquid rejected the submitted order for ${symbol}.`);
  const orderId = submitted.id || submitted.orderId || submitted.oid || null;
  const readback = await cortexElectronRequest('hyperliquidOrderReadback', {
    symbol,
    orderId,
    submittedAt: Number(context.submittedAt) || Date.now(),
    expectedOrderType: order?.isLimitOrder === true ? 'limit' : 'market',
  });
  await chrome.storage.local.set({
    cortexLastOrderReadback: {
      symbol,
      orderId,
      jobId: typeof context.jobId === 'string' ? context.jobId : null,
      ...cortexPublicReadback(readback),
      checkedAt: Date.now(),
    },
  });
  if (readback?.rejected) throw new Error(`Hyperliquid readback reports the submitted order for ${symbol} was rejected.`);
  if (readback?.verified !== true) throw new Error(`Hyperliquid order readback did not verify the submitted order for ${symbol}.`);
  return readback;
}

function cortexTerminalOrderReject(order) {
  const text = JSON.stringify(order || {}).toLowerCase();
  return /rejected|perpmargin|insufficientspotbalance|mintradentl|tickrejected|badtriggerpx|oracle|marketordernoliquidity/.test(text);
}

function cortexPublicReadback(readback) {
  return {
    verified: readback?.verified === true,
    rejected: readback?.rejected === true,
    status: typeof readback?.status === 'string' ? readback.status : 'unknown',
    accountMode: readback?.accountMode || null,
    balanceSource: readback?.balanceSource || null,
    accountStateRevision: readback?.accountStateRevision || null,
  };
}

function cortexNativeScreenshotId(prefix) {
  const safePrefix = String(prefix || 'chart').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'chart';
  return `${safePrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function cortexScreenshotIdsFromJob(job) {
  const ids = new Set();
  const visit = (value, key = '') => {
    if (typeof value === 'string') {
      if ((key === 'userSymbol' || key === 'btcusdt' || key === 'imgId') && /^[A-Za-z0-9._-]{1,180}$/.test(value)) ids.add(value);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, key);
      return;
    }
    for (const [childKey, child] of Object.entries(value)) visit(child, childKey);
  };
  visit(job);
  return [...ids];
}

const CORTEX_LEGACY_MESSAGE_TYPES = new Set([
  'CREATE_WALLET', 'IMPORT_WALLET', 'UNLOCK_WALLET', 'LOCK_WALLET', 'DESTROY_SOCKET',
  'GET_WALLET_STATE', 'START_SCRIPT', 'FETCH_BALANCES', 'LOGIN', 'GET_JOBS', 'REMOVE_JOB',
  'CLEAR_ALL_JOBS', 'CLEAR_JOBS_ONLY', 'CLEAR_ALL_CACHE', 'CLEAR_JOB_QUEUE_DATA_ONLY',
  'START_GLOBAL_CRONJOB', 'STOP_GLOBAL_CRONJOB', 'UPDATE_CRON_INTERVAL', 'CAPTURE_BTC_SCREENSHOT',
  'FETCH_POSITIONS', 'FETCH_ORDER_HISTORY', 'SAVE_START_PAGE_FORM_DATA', 'LOAD_START_PAGE_FORM_DATA',
  'SAVE_START_PAGE_SELECTED_SYMBOLS', 'LOAD_START_PAGE_SELECTED_SYMBOLS', 'FETCH_MY_TRADES',
  'CLEANUP_SCREENSHOTS_FOR_JOB', 'CLEANUP_ALL_SCREENSHOTS', 'CLEANUP_OLD_SCREENSHOTS',
  'OPEN_CHART_TABS', 'CHECK_PERMISSION', 'OPEN_CHART_TAB_ADJUST', 'GET_HEALTH_CHECK_STATUS',
  'HEALTH_CHECK_CHART_REPORT', 'FS_WRITE_PERMISSION', 'ANALYZE_TRADES', 'LOG',
  'OFFSCREEN_START_CAPTURE', 'CLOSE_POSITION', 'UPDATE_GLOBAL_PROMPTS', 'UPDATE_GLOBAL_AMOUNT',
  'FETCH_SUPPORTED_PAIRS', 'UPDATE_TP_SL', 'CAPTURE_MULTI_SYMBOLS', 'TEST_AI_MANAGER',
  'LOAD_AI_AGENT', 'PICK_TOKENS', 'CANCEL_ORDER', 'RELOAD_WEBSOCKET',
]);

const CORTEX_TRADE_DECISION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'shouldOpen', 'side', 'leverage', 'confidence', 'entryPrice', 'actualPrice',
    'takeProfitPrice', 'stopLossPrice', 'closedPercentage', 'reason',
  ],
  properties: {
    shouldOpen: { type: 'boolean' },
    side: cortexLegacySideSchema(),
    leverage: { type: 'number', minimum: 0, maximum: 100 },
    confidence: { type: 'number', minimum: 0, maximum: 100 },
    entryPrice: { type: 'number', minimum: 0 },
    actualPrice: { type: 'number', minimum: 0 },
    takeProfitPrice: { type: 'number', minimum: 0 },
    stopLossPrice: { type: 'number', minimum: 0 },
    closedPercentage: { type: 'number', minimum: 0, maximum: 100 },
    reason: { type: 'string', maxLength: 8000 },
  },
};

const CORTEX_STABLE_JOB_STATUSES = new Set([
  'NOT_STARTED', 'WAITING', 'PENDING_ORDER', 'CREATED_ORDER', 'FAILED_ORDER',
  'CLOSED', 'CLOSED_TP', 'CLOSED_SL', 'CLOSED_MARKET', 'CLOSED_LIMIT', 'KEEP',
  'UPDATED', 'PROFIT', 'LOSS', 'ACTIVE', 'INACTIVE',
]);

const CORTEX_QUALITY_CHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['shouldOpen', 'reasonQualityCheck'],
  properties: {
    shouldOpen: { type: 'boolean' },
    reasonQualityCheck: { type: 'string', maxLength: 8000 },
  },
};

class CortexCliCompatibilityAgent {
  constructor(model) {
    this.model = { agent: 'cortex_cli', model: model || 'Cortex live model' };
  }

  async infer(operation, prompt, schema, attachments = []) {
    const filteredAttachments = attachments.filter(Boolean);
    const startedAt = new Date().toISOString();
    await chrome.storage.local.set({
      cortexLastInference: { operation, phase: 'sending', startedAt, attachmentCount: filteredAttachments.length },
    });
    try {
      const result = await globalThis.__cortexAiTrader.legacyInference({
        operation,
        prompt,
        schema,
        attachments: filteredAttachments,
      });
      await chrome.storage.local.set({
        cortexLastInference: {
          operation,
          phase: 'complete',
          startedAt,
          completedAt: new Date().toISOString(),
          attachmentCount: filteredAttachments.length,
        },
      });
      return result.output;
    } catch (error) {
      const message = globalThis.__cortexAiTrader.sanitizeError(error);
      await chrome.storage.local.set({
        tradingError: `Cortex LLM ${operation} failed: ${message}`,
        cortexLastInference: {
          operation,
          phase: 'failed',
          startedAt,
          failedAt: new Date().toISOString(),
          attachmentCount: filteredAttachments.length,
          error: message,
        },
      });
      throw error;
    }
  }

  async ask(input) {
    const attachments = [];
    const attachmentIndexes = {};
    const chartAttachments = [];
    const addAttachment = (name, value, metadata = null) => {
      const attachment = cortexCliAttachment(value);
      if (!attachment) return;
      attachmentIndexes[name] = attachments.length;
      if (metadata) chartAttachments.push({ name, attachmentIndex: attachments.length, ...metadata });
      attachments.push(attachment);
    };
    const symbol = String(input?.job?.symbol || '').trim().toUpperCase();
    const currentIsBtc = cortexIsBtcSymbol(symbol);
    const requestedTimeframes = cortexRequestedChartTimeframes(input?.promptText);
    let symbolImage = input?.symbolImage || (currentIsBtc ? input?.btcImage : '');
    let btcImage = currentIsBtc ? '' : input?.btcImage;
    let btcMetadata = null;
    const originalExtraImages = Array.isArray(input?.extraImages) ? input.extraImages : [];
    let extraImages = [...originalExtraImages];
    const extraImageMetadata = [];
    const freshCaptures = [];
    if (symbol && requestedTimeframes.length > 1) {
      try {
        const captured = await cortexElectronRequest('captureCharts', {
          symbols: [symbol],
          includeBtc: false,
          timeframes: requestedTimeframes,
        });
        for (const capture of captured?.captures || []) {
          if (!capture?.data) continue;
          freshCaptures.push({
            symbol: capture.symbol || symbol,
            timeframe: capture.timeframe || requestedTimeframes[freshCaptures.length] || null,
            dataUrl: `data:${capture.mimeType || 'image/jpeg'};base64,${capture.data}`,
          });
        }
        if (freshCaptures.length) {
          symbolImage = freshCaptures[0].dataUrl;
          const additional = freshCaptures.slice(1);
          extraImages = [...additional.map((capture) => capture.dataUrl), ...originalExtraImages];
          extraImageMetadata.push(...additional.map((capture) => ({
            symbol: capture.symbol,
            timeframe: capture.timeframe,
            label: `${capture.symbol} ${cortexChartTimeframeLabel(capture.timeframe)}`,
            source: 'tradingview_mcp',
          })));
          await chrome.storage.local.set({
            cortexLastChartCapture: {
              symbol,
              timeframes: requestedTimeframes,
              capturedAt: new Date().toISOString(),
              count: freshCaptures.length,
            },
          });
        }
      } catch (error) {
        await chrome.storage.local.set({
          cortexLastChartCapture: {
            symbol,
            timeframes: requestedTimeframes,
            failedAt: new Date().toISOString(),
            error: globalThis.__cortexAiTrader.sanitizeError(error),
          },
        });
      }
    }
    if (!currentIsBtc && !btcImage) {
      const btc = await cortexCaptureBtcContext(input?.promptText);
      btcImage = btc.dataUrl;
      btcMetadata = {
        symbol: btc.symbol,
        timeframe: btc.timeframe,
        label: `${btc.symbol} ${cortexChartTimeframeLabel(btc.timeframe)}`,
        source: 'tradingview_mcp',
      };
    }
    addAttachment('symbol', symbolImage, freshCaptures[0] ? {
      symbol: freshCaptures[0].symbol,
      timeframe: freshCaptures[0].timeframe,
      label: `${freshCaptures[0].symbol} ${cortexChartTimeframeLabel(freshCaptures[0].timeframe)}`,
      source: 'tradingview_mcp',
    } : null);
    if (!currentIsBtc) addAttachment('btc', btcImage, btcMetadata);
    for (const [index, value] of extraImages.entries()) addAttachment(`extra_${index}`, value, extraImageMetadata[index] || null);
    const prompt = JSON.stringify({
      task: input?.isRecheck ? 'recheck_existing_trade' : 'evaluate_new_trade',
      symbol,
      prompt: String(input?.promptText || ''),
      entryPrice: input?.entryPrice ?? null,
      maxLeverage: input?.maxLeverage ?? null,
      currentPosition: input?.currentPosition ?? null,
      isLimitOrder: input?.isLimitOrder === true,
      previousConversation: Array.isArray(input?.job?.conversation) ? input.job.conversation : [],
      attachmentIndexes,
      requestedTimeframes,
      chartAttachments,
      instruction: cortexTradeDecisionInstruction(),
    });
    try {
      const args = cortexNormalizeTradeDecision(await this.infer('trade_decision', prompt, CORTEX_TRADE_DECISION_SCHEMA, attachments));
      const toolName = input?.isRecheck ? 'should_close' : 'open_trade';
      return {
        args,
        messages: [
          { role: 'user', content: String(input?.promptText || '') },
          { role: 'assistant', content: JSON.stringify(args) },
        ],
        // The reviewed history UI already exposes the selected tool contract
        // under "Show more". Cortex CLI returns bounded structured output
        // instead of executing a provider tool, so retain the equivalent call
        // and its result together without changing downstream trading rules.
        tools: [{
          type: 'cortex_structured_output',
          function: { name: toolName, arguments: JSON.stringify(args) },
          result: args,
          attachmentIndexes,
        }],
        tokenUsage: 0,
      };
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      try {
        Object.defineProperty(failure, 'cortexAiTraderAttempt', {
          configurable: true,
          value: {
            prompt: String(input?.promptText || ''),
            isRecheck: input?.isRecheck === true,
            attachmentIndexes,
          },
        });
      } catch {}
      throw failure;
    }
  }

  async qualityCheck(input) {
    const functionArgs = await this.infer('quality_check', JSON.stringify({
      task: 'quality_check_trade_decision',
      symbol: String(input?.job?.symbol || ''),
      isRecheck: input?.isRecheck === true,
      proposedDecision: input?.functionArgs || {},
      conversation: input?.messages || [],
      prompt: String(input?.job?.qualityCheckPrompt || ''),
      instruction: 'Review the proposed decision using the configured quality-check prompt. Return whether the trade should remain open and the reason.',
    }), CORTEX_QUALITY_CHECK_SCHEMA);
    return { functionArgs, tokenUsage: 0 };
  }

  async handleImageInput(value) {
    const attachment = cortexCliAttachment(value);
    return attachment ? `data:${attachment.mimeType};base64,${attachment.data}` : '';
  }

  async askBestSymbols({ tokens, promptText }) {
    const attachments = [];
    const charts = [];
    for (const token of tokens || []) {
      const attachment = cortexCliAttachment(token?.imageFile, 'image/png');
      if (attachment) {
        charts.push({ symbol: String(token?.symbol || ''), attachmentIndex: attachments.length });
        attachments.push(attachment);
      }
    }
    const schema = cortexCliToolSchema(l.qJ?.[0]);
    const output = await this.infer('rank_charts', JSON.stringify({
      task: 'rank_chart_symbols',
      prompt: String(promptText || ''),
      charts,
      instruction: 'Use each attachment only for the symbol at its attachmentIndex. Return the requested ranking object.',
    }), schema, attachments);
    return { result: output, prompt: promptText, rawResult: JSON.stringify(output) };
  }

  async pickTokens({ analysisMode, supportedPairs, analysisData, settings }) {
    const selectedPrompt = analysisMode === 'ai_analysis' ? settings?.top10Prompt : settings?.volatilityPrompt;
    const countMatch = String(selectedPrompt || '').match(/top\s+(\d+)/i);
    const count = countMatch ? Math.max(1, Math.min(100, Number(countMatch[1]))) : 3;
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['matches', 'explanation'],
      properties: {
        matches: { type: 'array', minItems: 0, maxItems: 100, items: { type: 'string', maxLength: 100 } },
        explanation: { type: 'string', maxLength: 2000 },
      },
    };
    const output = await this.infer('pick_tokens', JSON.stringify({
      task: 'pick_supported_trading_pairs',
      analysisMode,
      requestedCount: count,
      prompt: String(selectedPrompt || ''),
      analysisData,
      supportedPairs,
      instruction: 'Return only pairs present in supportedPairs, ranked according to the supplied prompt.',
    }), schema);
    return { args: output };
  }

  async analyzeTrades({ symbol, screenshots, responses, promptText }) {
    const savedTabs = await pr.getSavedTabs();
    const symbolTab = savedTabs[symbol];
    const btcTab = savedTabs['BTC/USDC:USDC'];
    if (!symbolTab || !btcTab) throw new Error('Analyze history requires the saved symbol and BTC chart tabs.');
    await mr.w.ensureOffscreen();
    const latest = [await mr.w.capture(symbolTab), await mr.w.capture(btcTab)];
    const attachments = [
      cortexCliAttachment(latest[0]),
      cortexCliAttachment(latest[1]),
    ].filter(Boolean);
    const history = [];
    for (const response of responses || []) {
      const item = { prompt: String(response?.prompt || ''), response: String(response?.response || '') };
      if (response?.screenshots) {
        const [symbolImage, btcImage] = await Promise.all([
          gr.W(screenshots[response.screenshots.userSymbol]),
          gr.W(screenshots[response.screenshots.btcusdt]),
        ]);
        item.symbolAttachmentIndex = attachments.length;
        attachments.push(cortexCliAttachment(symbolImage));
        item.btcAttachmentIndex = attachments.length;
        attachments.push(cortexCliAttachment(btcImage));
      }
      history.push(item);
    }
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['responseMessage'],
      properties: { responseMessage: { type: 'string', minLength: 1, maxLength: 8000 } },
    };
    const output = await this.infer('analyze_history', JSON.stringify({
      task: 'analyze_trade_history',
      symbol,
      prompt: String(promptText || ''),
      latestChartAttachments: { symbol: 0, btc: 1 },
      history,
    }), schema, attachments);
    return {
      screenshots: { symbol: `data:image/jpeg;base64,${latest[0]}`, btc: `data:image/jpeg;base64,${latest[1]}` },
      responseMessage: output.responseMessage,
    };
  }
}

function cortexUsesCliInference(settings = {}) {
  return settings.aiAuthMode === 'cortex_cli' || settings.cortexInferenceMode === 'cortex_cli';
}

function cortexCreateCliAgent(settings = {}) {
  return new CortexCliCompatibilityAgent(settings.cortexCliModel || settings.gptModel);
}

globalThis.__cortexAiTrader = {
  ensureLegacyInferenceAgentGuard() {
    if (this._legacyInferenceAgentGuardInstalled) return;
    this._legacyInferenceAgentGuardInstalled = true;
    const manager = $n;
    const originalLoadAgent = typeof manager?.loadAgent === 'function'
      ? manager.loadAgent.bind(manager)
      : null;
    this._legacyOriginalLoadAgent = originalLoadAgent;
    let currentAgent = manager?.AI || null;
    try {
      Object.defineProperty(manager, 'AI', {
        configurable: true,
        enumerable: true,
        get() {
          return currentAgent;
        },
        set(value) {
          const bridge = globalThis.__cortexAiTrader;
          if (bridge?._legacyCliMode === true && !(value instanceof CortexCliCompatibilityAgent)) {
            bridge._legacyBlockedAgentOverrideCount = (bridge._legacyBlockedAgentOverrideCount || 0) + 1;
            return;
          }
          currentAgent = value;
        },
      });
    } catch {}
    if (originalLoadAgent) {
      manager.loadAgent = async (...args) => {
        const { settings = {} } = await chrome.storage.local.get(['settings']);
        if (cortexUsesCliInference(settings)) {
          this._legacyCliMode = true;
          if (!(manager.AI instanceof CortexCliCompatibilityAgent)) manager.AI = cortexCreateCliAgent(settings);
          return;
        }
        this._legacyCliMode = false;
        return originalLoadAgent(...args);
      };
    }
  },

  async extensionStorage(input) {
    const area = input?.area === 'local' || input?.area === 'session' ? chrome.storage[input.area] : null;
    const operation = input?.operation;
    if (!area || !['get', 'set', 'remove'].includes(operation)) throw new Error('Invalid Cortex AI Trader storage operation.');
    const hasValue = Object.prototype.hasOwnProperty.call(input || {}, 'value');
    if (!hasValue && operation !== 'get') throw new Error('Invalid Cortex AI Trader storage value.');
    const result = hasValue ? await area[operation](input.value) : await area[operation]();
    return result === undefined ? null : result;
  },

  async configureLegacyInference(input) {
    const bridgeUrl = new URL(String(input?.bridgeUrl || ''));
    if (!['127.0.0.1', 'localhost', '::1'].includes(bridgeUrl.hostname) || bridgeUrl.pathname !== '/api/internal-browser') {
      throw new Error('Invalid Cortex AI Trader CLI bridge URL.');
    }
    const token = String(input?.token || '');
    if (token.length < 20 || token.length > 200) throw new Error('Invalid Cortex AI Trader CLI bridge token.');
    this._legacyInferenceRuntime = { bridgeUrl: bridgeUrl.toString(), token };
    try { await chrome.storage.session.set({ cortexLegacyInferenceRuntime: this._legacyInferenceRuntime }); } catch {}
    return this.syncLegacyInferenceMode();
  },

  async legacyInference(payload) {
    if (globalThis.__cortexAiTraderElectron?.legacyInference) {
      return cortexElectronRequest('legacyInference', payload);
    }
    let runtime = this._legacyInferenceRuntime;
    if (!runtime) {
      try { runtime = (await chrome.storage.session.get(['cortexLegacyInferenceRuntime'])).cortexLegacyInferenceRuntime; } catch {}
    }
    if (!runtime?.bridgeUrl || !runtime?.token) throw new Error('Cortex CLI bridge is not ready. Reopen AI Trader from the App Store.');
    const endpoint = new URL('/api/ai-trader/legacy-infer', runtime.bridgeUrl);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cortex-ai-trader-legacy-token': runtime.token,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'omit',
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(this.sanitizeError(result?.error || `Cortex CLI request failed (${response.status}).`));
    return result;
  },

  async syncLegacyInferenceMode() {
    this.ensureLegacyInferenceAgentGuard();
    const { settings = {} } = await chrome.storage.local.get(['settings']);
    if (!cortexUsesCliInference(settings)) {
      this._legacyCliMode = false;
      const loadAgent = typeof this._legacyOriginalLoadAgent === 'function'
        ? this._legacyOriginalLoadAgent
        : typeof $n?.loadAgent === 'function'
          ? $n.loadAgent.bind($n)
          : null;
      if (loadAgent) await loadAgent();
      return { inferenceMode: 'api_key' };
    }
    this._legacyCliMode = true;
    if (!($n.agent instanceof CortexCliCompatibilityAgent)) $n.AI = cortexCreateCliAgent(settings);
    return { inferenceMode: 'cortex_cli' };
  },

  async recoverInterruptedScheduler() {
    // chrome.alarms and the reviewed scheduler's in-memory work cannot survive
    // an Electron utility-process exit. Reload the persisted queue before
    // treating PROCESSING as interrupted, restore its own saved pre-cycle
    // status, and re-arm only a schedule the user had already left running.
    await Yn.loadState();
    const { originalJobStatus } = await chrome.storage.local.get(['originalJobStatus']);
    const fallbackStatus = CORTEX_STABLE_JOB_STATUSES.has(originalJobStatus)
      ? originalJobStatus
      : 'NOT_STARTED';
    let recoveredJobs = 0;
    for (const [id, job] of Yn.state.jobs) {
      if (job?.status !== 'PROCESSING') continue;
      Yn.state.jobs.set(id, { ...job, status: fallbackStatus, pendingStatus: 'idle' });
      recoveredJobs += 1;
    }
    const wasProcessing = Yn.state.isProcessing === true;
    const wasRunning = Yn.state.isRunning === true;
    if (wasProcessing || recoveredJobs > 0) {
      Yn.state.isProcessing = false;
      Yn.state.currentProcessingJob = undefined;
      await Yn.saveState();
    }
    if (wasRunning && Yn.state.jobs.size > 0) await Yn.startGlobalCronjobPublic();
    return { wasRunning, wasProcessing, recoveredJobs };
  },

  async engineReady() {
    this.ensureLegacyInferenceAgentGuard();
    await Rd();
    await this.recoverInterruptedScheduler();
    await this.normalizeHyperliquidCredentialStorage();
    await this.syncLegacyInferenceMode();
    const { settings: currentSettings = {} } = await chrome.storage.local.get(['settings']);
    const currentSound = currentSettings.sound && typeof currentSettings.sound === 'object'
      ? currentSettings.sound
      : {};
    if (['send', 'failed', 'close'].some((key) => typeof currentSound[key] !== 'boolean')) {
      await chrome.storage.local.set({
        settings: {
          ...currentSettings,
          sound: { send: true, failed: true, close: true, ...currentSound },
        },
      });
    }
    if (!this._hyperliquidUnifiedAccountAdapterInstalled) {
      this._hyperliquidUnifiedAccountAdapterInstalled = true;
      const originalGetExchange = typeof c.H.getExchange === 'function' ? c.H.getExchange.bind(c.H) : null;
      const originalGetExchangeUnsafe = typeof c.H._getExchange === 'function' ? c.H._getExchange.bind(c.H) : null;
      if (originalGetExchange) {
        c.H.getExchange = async (...args) => cortexPatchHyperliquidAdapter(await originalGetExchange(...args));
      }
      if (originalGetExchangeUnsafe) {
        c.H._getExchange = (...args) => cortexPatchHyperliquidAdapter(originalGetExchangeUnsafe(...args));
      }
    }
    if (!this._requiredBtcContextSchedulerInstalled) {
      this._requiredBtcContextSchedulerInstalled = true;
      const originalStartJob = Yn.startJob.bind(Yn);
      Yn.startJob = async (...args) => {
        if (Yn.state) Yn.state.isUseBtcUrl = true;
        return originalStartJob(...args);
      };
    }
    // These handlers depended on Chrome-only page/file APIs. Their trading
    // semantics are unchanged; only capture and screenshot persistence are
    // delegated to Electron-owned TradingView/native storage transports.
    Bd.CAPTURE_BTC_SCREENSHOT = async () => {
      const stored = await chrome.storage.local.get(['promptText', 'startPageFormData']);
      const form = cortexStartPageConfig(stored.startPageFormData);
      const first = await cortexCaptureBtcContext(stored.promptText || form.firstPrompt || '');
      return {
        success: !!first?.data,
        screenshotUrl: first?.data ? first.dataUrl : null,
      };
    };
    Bd.FS_WRITE_PERMISSION = async () => true;
    if (!this._reviewedCliFailureHistoryInstalled) {
      this._reviewedCliFailureHistoryInstalled = true;
      const originalAskAi = cd.askAi.bind(cd);
      cd.askAi = async (input) => {
        try {
          const preparedInput = await cortexEnsureBtcScreenshotInput(input);
          return await originalAskAi(preparedInput);
        } catch (error) {
          const attempt = error?.cortexAiTraderAttempt;
          if (attempt && input?.job?.id) {
            const message = this.sanitizeError(error);
            try {
              await Yn.addGPTResponse(input.job.id, {
                prompt: attempt.prompt,
                response: JSON.stringify({
                  shouldOpen: false,
                  reason: `Cortex LLM request failed: ${message}`,
                }),
                type: attempt.isRecheck ? 'recheck_prompt' : 'first_prompt',
                success: false,
                screenshots: {
                  userSymbol: String(input?.screenShotIds?.userSymbol || ''),
                  btcusdt: String(input?.screenShotIds?.btc || ''),
                },
                tokenUsed: 0,
                tools: [{
                  type: 'cortex_structured_output_error',
                  error: message,
                  attachmentIndexes: attempt.attachmentIndexes || {},
                }],
                error: message,
              });
              try { Object.defineProperty(error, 'cortexHistoryRecorded', { configurable: true, value: true }); } catch {}
            } catch {}
          }
          throw error;
        }
      };
    }
    if (!this._nativeScreenshotStoreInstalled) {
      this._nativeScreenshotStoreInstalled = true;
      const originalDeleteScreenshot = Yn.deleteScreenshot.bind(Yn);
      const originalCleanupForJob = Yn.cleanupScreenshotsForJob.bind(Yn);
      const originalCleanupAll = Yn.cleanupAllScreenshots.bind(Yn);
      const originalCleanupOld = Yn.cleanupOldScreenshots.bind(Yn);
      const originalClearAllCache = Yn.clearAllCache.bind(Yn);

      Yn.saveScreenshot = async (jobId, kind, data) => {
        if (!data) return '';
        const id = cortexNativeScreenshotId('screenshot');
        await cortexElectronRequest('writeScreenshot', { id, data });
        await chrome.storage.local.set({ [`screenshot_${id}`]: id });
        const job = await Yn.getJob(jobId);
        if (job && (kind === 'userSymbol' || kind === 'btcusdt')) {
          job.cortexScreenshotRefs = { ...(job.cortexScreenshotRefs || {}), [kind]: id };
          Yn.state.jobs.set(jobId, job);
          await Yn.saveState();
        }
        return id;
      };
      Xn.saveImageToLocal = async (capture, timestamp) => {
        const symbol = String(capture?.symbol || 'chart').split('/')[0];
        const id = cortexNativeScreenshotId(`${symbol}_${timestamp || Date.now()}`);
        await cortexElectronRequest('writeScreenshot', { id, data: capture?.base64 });
        return { symbol: capture?.symbol, imgId: id };
      };
      Yn.deleteScreenshot = async (id) => {
        if (/^[A-Za-z0-9._-]{1,180}$/.test(String(id || ''))) {
          await cortexElectronRequest('deleteScreenshots', { ids: [String(id)] });
        }
        return originalDeleteScreenshot(id);
      };
      Yn.cleanupScreenshotsForJob = async (jobId) => {
        const job = Yn.state?.jobs instanceof Map ? Yn.state.jobs.get(jobId) : null;
        const ids = cortexScreenshotIdsFromJob(job);
        if (ids.length) await cortexElectronRequest('deleteScreenshots', { ids });
        return originalCleanupForJob(jobId);
      };
      Yn.cleanupAllScreenshots = async () => {
        await cortexElectronRequest('cleanupScreenshots', { all: true });
        return originalCleanupAll();
      };
      Yn.cleanupOldScreenshots = async (maxAge = 2_592_000_000) => {
        await cortexElectronRequest('cleanupScreenshots', { before: Math.max(0, Date.now() - Number(maxAge || 0)) });
        return originalCleanupOld(maxAge);
      };
      Yn.clearAllCache = async () => {
        await cortexElectronRequest('cleanupScreenshots', { all: true });
        return originalClearAllCache();
      };
    }
    return { ready: true, version: '1.0.148', messageTypes: CORTEX_LEGACY_MESSAGE_TYPES.size };
  },

  async normalizeHyperliquidCredentialStorage() {
    const { keys = {} } = await chrome.storage.local.get(['keys']);
    if (String(keys.exChangeType || '').toLowerCase() !== 'hyperliquid') return { changed: false };
    const api = String(keys.api || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(api)) return { changed: false };
    const vaultAddress = String(keys.vaultAddress || '').trim();
    const next = {
      ...keys,
      api,
      walletAddress: api,
    };
    if (vaultAddress) next.vaultAddress = vaultAddress;
    else delete next.vaultAddress;
    if (JSON.stringify(next) === JSON.stringify(keys)) return { changed: false };
    await chrome.storage.local.set({ keys: next });
    try {
      c.H._keys = null;
      c.H._exchange = null;
    } catch {}
    return { changed: true };
  },

  async legacyUiMessage(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid AI Trader engine message.');
    const type = String(input.type || '');
    if (!CORTEX_LEGACY_MESSAGE_TYPES.has(type) || typeof Bd?.[type] !== 'function') {
      throw new Error(`Unknown AI Trader engine message: ${type}`);
    }
    return Bd[type]({
      type,
      id: typeof input.id === 'string' ? input.id : '',
      timestamp: Number.isFinite(Number(input.timestamp)) ? Number(input.timestamp) : Date.now(),
      ...(input.payload === undefined ? {} : { payload: input.payload }),
    }, {});
  },

  credentialsReady(keys) {
    const exchange = String(keys?.exChangeType || '').toLowerCase();
    const api = String(keys?.api || '').trim();
    const secret = String(keys?.secret || '').trim();
    if (!exchange || !api || !secret) return false;
    if (exchange === 'hyperliquid') {
      const evmAddress = /^0x[0-9a-fA-F]{40}$/;
      const privateKey = /^(?:0x)?[0-9a-fA-F]{64}$/;
      return evmAddress.test(api) && privateKey.test(secret);
    }
    if (exchange === 'gate' && !String(keys?.uid || '').trim()) return false;
    if (exchange === 'bitget' && !String(keys?.password || '').trim()) return false;
    if (exchange === 'aster') {
      const evmAddress = /^0x[0-9a-fA-F]{40}$/;
      return evmAddress.test(api) && evmAddress.test(String(keys?.walletAddress || '').trim());
    }
    return true;
  },

  sanitizeError(error) {
    return String(error?.message || error || 'Exchange connection failed')
      .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
      .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
      .slice(0, 2000);
  },

  async recordSchedulerFailure(job, error) {
    if (!job?.id || error?.cortexHistoryRecorded) return { recorded: false };
    const stored = await chrome.storage.local.get(['settings', 'promptText', 'checkPositionPrompt', 'originalJobStatus']);
    const settings = stored.settings || {};
    if (settings.aiAuthMode !== 'cortex_cli' && settings.cortexInferenceMode !== 'cortex_cli') {
      return { recorded: false };
    }
    const message = this.sanitizeError(error);
    const current = await Yn.getJob(job.id);
    if (!current) return { recorded: false };
    const isRecheck = stored.originalJobStatus === 'CREATED_ORDER' || stored.originalJobStatus === 'PENDING_ORDER';
    const refs = current.cortexScreenshotRefs || {};
    await Yn.addGPTResponse(job.id, {
      prompt: String(isRecheck ? stored.checkPositionPrompt || current.reCheckPrompt || '' : stored.promptText || current.firstPrompt || ''),
      response: JSON.stringify({ shouldOpen: false, reason: `AI Trader scheduler failed before a decision: ${message}` }),
      type: isRecheck ? 'recheck_prompt' : 'first_prompt',
      success: false,
      screenshots: {
        userSymbol: String(refs.userSymbol || ''),
        btcusdt: String(refs.btcusdt || ''),
      },
      tokenUsed: 0,
      tools: [{ type: 'cortex_scheduler_error', error: message }],
      error: message,
    });
    try { Object.defineProperty(error, 'cortexHistoryRecorded', { configurable: true, value: true }); } catch {}
    return { recorded: true };
  },

  validateExchangeKeys(keys = {}) {
    const exchange = String(keys.exChangeType || '').toLowerCase();
    const api = String(keys.api || '').trim();
    const secret = String(keys.secret || '').trim();
    if (!exchange) throw new Error('Choose an exchange.');
    if (!api) throw new Error(exchange === 'hyperliquid'
      ? 'Enter the Hyperliquid master account / public address.'
      : 'Enter the exchange API key. For Aster, use the API wallet / signer address.');
    if (!secret) throw new Error(exchange === 'hyperliquid'
      ? 'Enter the Hyperliquid API wallet private key.'
      : 'Enter the exchange secret key. For Aster, use the API wallet private key.');
    if (exchange === 'hyperliquid') {
      const evmAddress = /^0x[0-9a-fA-F]{40}$/;
      const privateKey = /^(?:0x)?[0-9a-fA-F]{64}$/;
      if (!evmAddress.test(api)) {
        throw new Error('Hyperliquid account / public address must be a valid 0x-prefixed EVM address. Use the master account address, not the API wallet address.');
      }
      if (!privateKey.test(secret)) {
        throw new Error('Hyperliquid API wallet private key must be a 32-byte hexadecimal key.');
      }
      if (keys.vaultAddress && !evmAddress.test(String(keys.vaultAddress).trim())) {
        throw new Error('Hyperliquid vault address must be a valid 0x-prefixed EVM address.');
      }
    }
    if (exchange === 'gate' && !String(keys.uid || '').trim()) throw new Error('Enter the Gate UID.');
    if (exchange === 'bitget' && !String(keys.password || '').trim()) throw new Error('Enter the Bitget API passphrase.');
    if (exchange === 'aster') {
      const evmAddress = /^0x[0-9a-fA-F]{40}$/;
      if (!evmAddress.test(api)) throw new Error('Aster API key must be the 0x-prefixed API wallet / signer address.');
      if (!evmAddress.test(String(keys.walletAddress || '').trim())) {
        throw new Error('Aster login wallet address must be a valid 0x-prefixed EVM address.');
      }
    }
    return exchange;
  },

  async initializeExchange() {
    const { keys = {}, cortexHyperliquidNetwork = 'mainnet' } = await chrome.storage.local.get(['keys', 'cortexHyperliquidNetwork']);
    const exchange = this.validateExchangeKeys(keys);

    let timer;
    try {
      await Promise.race([
        (async () => {
          if (exchange === 'hyperliquid') {
            const adapter = await c.H.getExchange();
            if (typeof adapter?.shared?.setSandboxMode === 'function') {
              adapter.shared.setSandboxMode(cortexHyperliquidNetwork === 'testnet');
            }
          }
          await yd();
          await wd();
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(
            'Exchange connection timed out after 25 seconds. Check credentials, network access, and the exchange IP allowlist.',
          )), 25_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  },

  async initializeLogin() {
    const { keys = {} } = await chrome.storage.local.get(['keys']);
    // Invalid credential shapes remain hard login failures. Initial balance,
    // pair, or position reads are recoverable: the reviewed UI historically
    // enters the app and retries them after login instead of trapping the user
    // on the credential form during a transient exchange/API outage.
    this.validateExchangeKeys(keys);
    try {
      await this.initializeExchange();
      return { success: true };
    } catch (error) {
      return {
        success: true,
        warning: `Login saved, but initial exchange data is not ready yet: ${this.sanitizeError(error)}`,
      };
    }
  },

  async connectHyperliquid(input) {
    if (this._connectionActive) throw new Error('Another Hyperliquid connection validation is still running.');
    const accountAddress = String(input?.accountAddress || '').trim();
    const suppliedPrivateKey = String(input?.privateKey || '').trim();
    const vaultAddress = String(input?.vaultAddress || '').trim();
    const network = input?.network === 'testnet' ? 'testnet' : input?.network === 'mainnet' ? 'mainnet' : '';
    const evmAddress = /^0x[0-9a-fA-F]{40}$/;
    const privateKeyPattern = /^(?:0x)?[0-9a-fA-F]{64}$/;
    if (!evmAddress.test(accountAddress)) throw new Error('Hyperliquid master account address is invalid.');
    const existingKeys = (await chrome.storage.local.get(['keys'])).keys || {};
    const privateKey = suppliedPrivateKey || (
      String(existingKeys.exChangeType || '').toLowerCase() === 'hyperliquid' &&
      String(existingKeys.api || '').toLowerCase() === accountAddress.toLowerCase()
        ? String(existingKeys.secret || '').trim()
        : ''
    );
    if (!privateKeyPattern.test(privateKey)) throw new Error('Hyperliquid API wallet private key is invalid.');
    if (vaultAddress && !evmAddress.test(vaultAddress)) throw new Error('Hyperliquid vault address is invalid.');
    if (!network) throw new Error('Choose Hyperliquid mainnet or testnet.');

    const candidate = {
      exChangeType: 'hyperliquid',
      api: accountAddress,
      secret: privateKey,
      walletAddress: accountAddress,
      vaultAddress: vaultAddress || undefined,
    };
    if (this._connectionActive) throw new Error('Another Hyperliquid connection validation is still running.');
    this._connectionActive = true;
    let timer;
    let expired = false;
    const validation = (async () => {
      // Validate against an in-memory adapter first. Credentials do not enter
      // extension storage until account/pair reads have succeeded inside the
      // timeout. The reviewed cache keys only by account and exchange type.
      c.H._keys = null;
      c.H._exchange = null;
      const adapter = c.H._getExchange(candidate);
      if (typeof adapter?.shared?.setSandboxMode === 'function') adapter.shared.setSandboxMode(network === 'testnet');
      const [rawBalance, supportedPairs, positions, openOrders] = await Promise.all([
        adapter.getBalance(),
        adapter.fetchSupportedPairs(),
        adapter.fetchPositions(),
        adapter.shared.fetchOpenOrders(undefined, undefined, undefined, vaultAddress ? { vaultAddress } : {}),
      ]);
      if (expired) throw new Error('Hyperliquid connection validation expired before credentials could be saved.');
      const balance = {
        free: Number(rawBalance?.free?.USDT ?? rawBalance?.free?.USDC ?? rawBalance?.free ?? 0),
        total: Number(rawBalance?.total?.USDT ?? rawBalance?.total?.USDC ?? rawBalance?.total ?? 0),
        used: Number(rawBalance?.used?.USDT ?? rawBalance?.used?.USDC ?? rawBalance?.used ?? 0),
      };
      const now = Date.now();
      await chrome.storage.local.set({
        keys: candidate,
        cortexHyperliquidNetwork: network,
        currentBalance: balance,
        currentPositions: positions,
        openOrders,
        supportedPairs,
        balanceLastUpdated: now,
        positionsLastUpdated: now,
        lastPairsUpdate: now,
        cortexHyperliquidConnectedAt: now,
      });
      if (network === 'mainnet') {
        Nd?.selfDestroy?.();
        const socketId = Date.now();
        await chrome.storage.local.set({ latestSocketId: socketId });
        Nd = new Id(candidate, 'CortexNativeConnect', socketId);
      } else {
        Nd?.selfDestroy?.();
        Nd = null;
      }
      if (expired) {
        Nd?.selfDestroy?.();
        Nd = null;
        c.H._keys = null;
        c.H._exchange = null;
        await chrome.storage.local.remove([
          'keys', 'currentBalance', 'currentPositions', 'openOrders', 'supportedPairs',
          'balanceLastUpdated', 'positionsLastUpdated', 'lastPairsUpdate',
          'cortexHyperliquidConnectedAt', 'latestSocketId',
        ]);
        throw new Error('Hyperliquid connection validation expired before credentials could be saved.');
      }
      return true;
    })().finally(() => {
      this._connectionActive = false;
    });
    try {
      const result = await Promise.race([
        validation,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            reject(new Error('Hyperliquid connection timed out after 25 seconds.'));
          }, 25_000);
        }),
      ]);
      if (!result) throw new Error('Hyperliquid connection failed.');
      return await this.hyperliquidConnectionStatus();
    } catch (error) {
      throw new Error(this.sanitizeError(error));
    } finally {
      clearTimeout(timer);
    }
  },

  async disconnectHyperliquid() {
    await this.stop();
    Nd?.selfDestroy?.();
    Nd = null;
    c.H._keys = null;
    c.H._exchange = null;
    await chrome.storage.local.remove([
      'keys', 'currentBalance', 'currentPositions', 'openOrders', 'supportedPairs',
      'currentSymbolPrices', 'symbolPricesLastUpdated', 'balanceLastUpdated',
      'positionsLastUpdated', 'lastPairsUpdate', 'cortexHyperliquidConnectedAt',
    ]);
    return await this.hyperliquidConnectionStatus();
  },

  async hyperliquidConnectionStatus() {
    const stored = await chrome.storage.local.get([
      'keys', 'currentBalance', 'currentPositions', 'openOrders', 'supportedPairs',
      'balanceLastUpdated', 'cortexHyperliquidNetwork', 'tradingError',
      'cortexHyperliquidAccountMode', 'cortexHyperliquidBalanceSource',
      'cortexHyperliquidAccountStateRevision', 'cortexHyperliquidCollateral',
    ]);
    const keys = stored.keys || {};
    const configured = String(keys.exChangeType || '').toLowerCase() === 'hyperliquid' && this.credentialsReady(keys);
    const balance = stored.currentBalance && typeof stored.currentBalance === 'object' ? {
      total: Number.isFinite(Number(stored.currentBalance.total)) ? Number(stored.currentBalance.total) : null,
      free: Number.isFinite(Number(stored.currentBalance.free)) ? Number(stored.currentBalance.free) : null,
      used: Number.isFinite(Number(stored.currentBalance.used)) ? Number(stored.currentBalance.used) : null,
    } : null;
    let signerFingerprint = null;
    if (configured) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(keys.secret)));
      signerFingerprint = Array.from(new Uint8Array(digest).slice(0, 6)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    return {
      venue: 'hyperliquid',
      phase: configured ? 'connected' : 'disconnected',
      configured,
      network: stored.cortexHyperliquidNetwork === 'mainnet' ? 'mainnet' : 'testnet',
      accountAddress: configured ? String(keys.api) : null,
      vaultAddress: configured && keys.vaultAddress ? String(keys.vaultAddress) : null,
      signerFingerprint,
      accountMode: ['standard', 'unified', 'portfolio_margin', 'unknown'].includes(String(stored.cortexHyperliquidAccountMode)) ? stored.cortexHyperliquidAccountMode : 'unknown',
      balanceSource: ['clearinghouseState', 'spotClearinghouseState'].includes(String(stored.cortexHyperliquidBalanceSource)) ? stored.cortexHyperliquidBalanceSource : 'unavailable',
      accountStateRevision: typeof stored.cortexHyperliquidAccountStateRevision === 'string' ? stored.cortexHyperliquidAccountStateRevision : null,
      collateral: stored.cortexHyperliquidCollateral && typeof stored.cortexHyperliquidCollateral === 'object' ? stored.cortexHyperliquidCollateral : null,
      balance,
      positionCount: Array.isArray(stored.currentPositions) ? stored.currentPositions.length : 0,
      openOrderCount: Array.isArray(stored.openOrders) ? stored.openOrders.length : 0,
      supportedPairCount: Array.isArray(stored.supportedPairs) ? stored.supportedPairs.length : 0,
      supportedPairs: Array.isArray(stored.supportedPairs) ? stored.supportedPairs : [],
      checkedAt: stored.balanceLastUpdated ? new Date(stored.balanceLastUpdated).toISOString() : null,
      errorCode: null,
      message: typeof stored.tradingError === 'string' ? this.sanitizeError(stored.tradingError) : null,
    };
  },

  async setRiskPolicy(input) {
    const number = (value, fallback, min, max) => Number.isFinite(Number(value))
      ? Math.max(min, Math.min(max, Number(value)))
      : fallback;
    const previous = (await chrome.storage.local.get(['cortexRiskPolicy'])).cortexRiskPolicy || {};
    const policy = {
      minimumConfidence: number(input?.minimumConfidence, previous.minimumConfidence ?? 60, 0, 100),
      maxLeverage: number(input?.maxLeverage, previous.maxLeverage ?? 5, 1, 100),
      maxNotionalUsdPerSymbol: number(input?.maxNotionalUsdPerSymbol, previous.maxNotionalUsdPerSymbol ?? 100, 1, 1_000_000),
      maxTotalNotionalUsd: number(input?.maxTotalNotionalUsd, previous.maxTotalNotionalUsd ?? 250, 1, 5_000_000),
      maxPositionPctOfFreeBalance: number(input?.maxPositionPctOfFreeBalance, previous.maxPositionPctOfFreeBalance ?? 5, 0.1, 100),
      maxSlippageBps: number(input?.maxSlippageBps, previous.maxSlippageBps ?? 50, 0, 10_000),
      orderType: input?.orderType === 'limit' ? 'limit' : 'market',
      riskRevision: crypto.randomUUID(),
    };
    await chrome.storage.local.set({ cortexRiskPolicy: policy });
    return policy;
  },

  async analysisSnapshot(payload) {
    const symbols = Array.isArray(payload?.symbols) ? payload.symbols : [];
    if (!symbols.length || symbols.length > 8) throw new Error('Choose between 1 and 8 symbols.');
    const connection = await this.hyperliquidConnectionStatus();
    if (!connection.configured) throw new Error('Connect Hyperliquid before analysis.');
    await this.initializeExchange();
    const adapter = await c.H.getExchange();
    if (typeof adapter?.shared?.setSandboxMode === 'function') adapter.shared.setSandboxMode(connection.network === 'testnet');
    const [executionState, freshTickers] = await Promise.all([
      cortexElectronRequest('hyperliquidExecutionState', { reason: 'analysisSnapshot', symbols }),
      Promise.all(symbols.map(async (symbol) => ({
        symbol,
        ticker: await adapter.fetchTicker((0, n.$l)('hyperliquid', symbol.trim())),
      }))),
    ]);
    const freshBalance = {
      free: Number(executionState?.balance?.free ?? 0),
      total: Number(executionState?.balance?.total ?? 0),
      used: Number(executionState?.balance?.used ?? 0),
    };
    const freshPositions = Array.isArray(executionState?.positions) ? executionState.positions : [];
    const freshOpenOrders = Array.isArray(executionState?.openOrders) ? executionState.openOrders : [];
    const refreshedAt = Date.now();
    await chrome.storage.local.set({
      currentBalance: freshBalance,
      currentPositions: freshPositions,
      openOrders: freshOpenOrders,
      balanceLastUpdated: refreshedAt,
      positionsLastUpdated: refreshedAt,
    });
    const stored = await chrome.storage.local.get([
      'keys', 'supportedPairs', 'cortexRiskPolicy', 'startPageFormData',
    ]);
    const supported = new Set(Array.isArray(stored.supportedPairs) ? stored.supportedPairs : []);
    for (const symbol of symbols) {
      if (typeof symbol !== 'string' || !/^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(symbol)) throw new Error(`Invalid trading symbol: ${String(symbol)}`);
      if (supported.size && !supported.has(symbol)) throw new Error(`Hyperliquid does not report support for ${symbol}.`);
    }
    const now = Date.now();
    const markets = freshTickers.map(({ symbol, ticker }) => {
      const markPrice = Number(ticker?.last ?? ticker?.close);
      if (!(markPrice > 0)) throw new Error(`Hyperliquid price is unavailable for ${symbol}.`);
      const bid = Number(ticker?.bid);
      const ask = Number(ticker?.ask);
      return {
        symbol,
        markPrice,
        referencePrice: Number.isFinite(Number(ticker?.index)) ? Number(ticker.index) : null,
        bid: bid > 0 ? bid : null,
        ask: ask > 0 ? ask : null,
        spreadBps: bid > 0 && ask > 0 ? (ask - bid) / markPrice * 10_000 : null,
        fundingRate: Number.isFinite(Number(ticker?.fundingRate)) ? Number(ticker.fundingRate) : null,
        openInterest: Number.isFinite(Number(ticker?.openInterest)) ? Number(ticker.openInterest) : null,
        volume24h: Number.isFinite(Number(ticker?.quoteVolume ?? ticker?.baseVolume)) ? Number(ticker.quoteVolume ?? ticker.baseVolume) : null,
        change24hPct: Number.isFinite(Number(ticker?.percentage)) ? Number(ticker.percentage) : null,
        priceUpdatedAt: new Date(now).toISOString(),
      };
    });
    let risk = stored.cortexRiskPolicy || null;
    if (!risk?.riskRevision) risk = await this.setRiskPolicy(risk || {});
    const executionMode = payload?.executionMode === 'confirm_each_trade' ? 'confirm_each_trade' : 'analysis_only';
    const snapshotId = crypto.randomUUID();
    const chartResult = payload?.includeCharts === true
      ? await this.captureCharts({ symbols, includeBtc: false })
      : { captures: [] };
    const attachments = [];
    const charts = [];
    const ohlcvContexts = [];
    for (const [index, capture] of (chartResult.captures || []).entries()) {
      const raw = String(capture.data || '');
      const data = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      if (bytes.length > 2 * 1024 * 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Chart capture is not a bounded JPEG.');
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const id = `${snapshotId}:${index}`;
      const capturedAt = new Date().toISOString();
      charts.push({ id, symbol: capture.symbol, mimeType: 'image/jpeg', capturedAt, width: 0, height: 0, byteLength: bytes.length, sha256 });
      attachments.push({ id, symbol: capture.symbol, mimeType: 'image/jpeg', data });
      ohlcvContexts.push(normalizeTradingViewOhlcvContext(capture?.analysisContext, { id: `${index}:ohlcv`, symbol: capture.symbol, index }));
    }
    const positions = (Array.isArray(freshPositions) ? freshPositions : []).map((position) => ({
      symbol: String(position.symbol || ''),
      side: position.side === 'short' ? 'short' : 'long',
      contracts: Number(position.contracts) || 0,
      entryPrice: Number(position.entryPrice) || 0,
      markPrice: Number(position.markPrice) || 0,
      unrealizedPnl: Number(position.unrealizedPnl) || 0,
      leverage: Number.isFinite(Number(position.leverage)) ? Number(position.leverage) : null,
    })).filter((position) => position.symbol && position.entryPrice > 0 && position.markPrice > 0);
    const openOrders = (Array.isArray(freshOpenOrders) ? freshOpenOrders : []).map((order) => ({
      id: String(order.id || ''), symbol: String(order.symbol || ''), side: order.side === 'sell' ? 'sell' : 'buy',
      type: String(order.type || 'unknown'), amount: Number(order.amount) || 0,
      price: Number.isFinite(Number(order.price)) ? Number(order.price) : null,
      reduceOnly: order.reduceOnly === true, status: String(order.status || 'unknown'),
    })).filter((order) => order.id && order.symbol);
    const balance = freshBalance;
    return {
      requestId: crypto.randomUUID(),
      snapshot: {
        schemaVersion: 1,
        snapshotId,
        venue: 'hyperliquid',
        network: connection.network,
        accountAddress: String(stored.keys.api),
        vaultAddress: stored.keys.vaultAddress ? String(stored.keys.vaultAddress) : null,
        collectedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 30_000).toISOString(),
        symbols,
        markets,
        account: {
          accountMode: executionState?.accountMode || 'unknown',
          balanceSource: executionState?.balanceSource || 'unavailable',
          accountStateRevision: executionState?.accountStateRevision || '0'.repeat(24),
          collateral: executionState?.collateral || null,
          balance: {
            total: Number.isFinite(Number(balance.total)) ? Number(balance.total) : null,
            free: Number.isFinite(Number(balance.free)) ? Number(balance.free) : null,
            used: Number.isFinite(Number(balance.used)) ? Number(balance.used) : null,
          },
          positions,
          openOrders,
        },
        policy: {
          allowedActions: ['hold', 'open_long', 'open_short'],
          minimumConfidence: risk.minimumConfidence,
          maxLeverage: risk.maxLeverage,
          maxNotionalUsdPerSymbol: risk.maxNotionalUsdPerSymbol,
          maxTotalNotionalUsd: risk.maxTotalNotionalUsd,
          maxPositionPctOfFreeBalance: risk.maxPositionPctOfFreeBalance,
          maxSlippageBps: risk.maxSlippageBps,
          orderType: risk.orderType,
          requireStopLoss: true,
          requireTakeProfit: true,
          executionMode,
          riskRevision: risk.riskRevision,
        },
        charts,
        ohlcvContexts,
      },
      attachments,
    };
  },

  async status() {
    const stored = await chrome.storage.local.get([
      'keys',
      'currentBalance',
      'currentPositions',
      'openOrders',
      'jobQueueState',
      'startPageFormData',
      'startPageSelectedSymbols',
      'supportedPairs',
      'tradingError',
      'cortexHyperliquidNetwork',
      'cortexRiskPolicy',
      'cortexHyperliquidAccountMode',
      'cortexHyperliquidBalanceSource',
      'cortexHyperliquidAccountStateRevision',
      'cortexHyperliquidCollateral',
    ]);
    const rawForm = stored.startPageFormData;
    const config = rawForm?.data?.data || rawForm?.data || rawForm || {};
    const keys = stored.keys || {};
    const jobs = Object.values(stored.jobQueueState?.jobs || {}).map((job) => ({
      id: job.id,
      symbol: job.symbol,
      status: job.status,
      amount: job.amount,
      leverage: job.leverage,
      isLimitOrder: !!job.isLimitOrder,
      lastClosedType: job.lastClosedType,
      updatedAt: job.updatedAt,
    }));
    const positions = (Array.isArray(stored.currentPositions) ? stored.currentPositions : []).map((position) => ({
      symbol: position.symbol,
      side: position.side,
      contracts: position.contracts,
      entryPrice: position.entryPrice,
      markPrice: position.markPrice,
      unrealizedPnl: position.unrealizedPnl,
      percentage: position.percentage,
      leverage: position.leverage,
    }));
    const orders = (Array.isArray(stored.openOrders) ? stored.openOrders : []).map((order) => ({
      id: order.id,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      amount: order.amount,
      price: order.price,
      status: order.status,
      reduceOnly: order.reduceOnly,
    }));
    const selectedRaw = stored.startPageSelectedSymbols;
    const selectedSymbols = selectedRaw?.data?.data || selectedRaw?.data || selectedRaw || [];
    return {
      analysisProvider: 'cortex-session',
      aiApiKeyRequired: false,
      exchange: keys.exChangeType || null,
      network: stored.cortexHyperliquidNetwork === 'mainnet' ? 'mainnet' : 'testnet',
      accountAddress: this.credentialsReady(keys) ? String(keys.api) : null,
      vaultAddress: this.credentialsReady(keys) && keys.vaultAddress ? String(keys.vaultAddress) : null,
      accountMode: ['standard', 'unified', 'portfolio_margin', 'unknown'].includes(String(stored.cortexHyperliquidAccountMode)) ? stored.cortexHyperliquidAccountMode : 'unknown',
      balanceSource: ['clearinghouseState', 'spotClearinghouseState'].includes(String(stored.cortexHyperliquidBalanceSource)) ? stored.cortexHyperliquidBalanceSource : 'unavailable',
      accountStateRevision: typeof stored.cortexHyperliquidAccountStateRevision === 'string' ? stored.cortexHyperliquidAccountStateRevision : null,
      collateral: stored.cortexHyperliquidCollateral && typeof stored.cortexHyperliquidCollateral === 'object' ? stored.cortexHyperliquidCollateral : null,
      exchangeConfigured: this.credentialsReady(keys),
      running: stored.jobQueueState?.isRunning === true,
      processing: stored.jobQueueState?.isProcessing === true,
      selectedSymbols: Array.isArray(selectedSymbols) ? selectedSymbols : [],
      config: {
        defaultAmount: Number(config.defaultAmount) || 0,
        defaultLeverage: Number(config.defaultLeverage) || 5,
        minimumConfidence: Number(config.minimumConfidence) || 50,
        isLimitOrder: config.isLimitOrder === true,
        tradingViewUrl: config.tradingViewUrl || 'https://www.tradingview.com/chart/',
        useBtcContext: true,
      },
      balance: stored.currentBalance && typeof stored.currentBalance === 'object' ? {
        total: Number.isFinite(Number(stored.currentBalance.total)) ? Number(stored.currentBalance.total) : null,
        free: Number.isFinite(Number(stored.currentBalance.free)) ? Number(stored.currentBalance.free) : null,
        used: Number.isFinite(Number(stored.currentBalance.used)) ? Number(stored.currentBalance.used) : null,
      } : null,
      positions,
      openOrders: orders,
      jobs,
      supportedPairs: Array.isArray(stored.supportedPairs) ? stored.supportedPairs : [],
      riskPolicy: stored.cortexRiskPolicy || null,
      lastError: typeof stored.tradingError === 'string'
        ? stored.tradingError
          .replace(/((?:api|secret|token|password|credential)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
          .slice(0, 2000)
        : null,
    };
  },

  async setCoinList(payload) {
    const symbols = Array.isArray(payload?.symbols) ? payload.symbols : [];
    if (!symbols.length || symbols.length > 8) throw new Error('Choose between 1 and 8 symbols.');
    const stored = await chrome.storage.local.get(['startPageFormData', 'supportedPairs']);
    const supported = Array.isArray(stored.supportedPairs) ? new Set(stored.supportedPairs) : null;
    for (const symbol of symbols) {
      if (typeof symbol !== 'string' || !/^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(symbol)) {
        throw new Error(`Invalid trading symbol: ${String(symbol)}`);
      }
      if (supported?.size && !supported.has(symbol)) throw new Error(`Exchange does not report support for ${symbol}.`);
    }
    await chrome.storage.local.set({
      startPageSelectedSymbols: symbols,
      preSelectedSymbols: symbols,
    });
    if (payload?.openCharts !== false) {
      const rawForm = stored.startPageFormData;
      const config = cortexStartPageConfig(rawForm);
      await pr.openChartTabs({
        url: config.tradingViewUrl || 'https://www.tradingview.com/chart/',
        btcUrl: config.tradingViewBtcUrl,
        symbols,
        isUseBtcUrl: true,
        btcPrefix: config.tradingViewBTCURLEnablePrefix ? config.tradingViewBTCPrefix : undefined,
        symbolPrefix: config.tradingViewURLEnablePrefix ? config.tradingViewPrefix : undefined,
      });
    }
    return { selectedSymbols: symbols, chartsOpened: payload?.openCharts !== false };
  },

  async captureCharts(payload) {
    const symbols = Array.isArray(payload?.symbols) ? payload.symbols : [];
    if (!symbols.length || symbols.length > 8) throw new Error('Capture between 1 and 8 symbols.');
    await mr.w.ensureOffscreen();
    const targets = payload?.includeBtc === false
      ? symbols
      : [...new Set([...symbols, 'BTC/USDC:USDC'])];
    const tabs = await cortexEnsureTradingViewMappings(targets);
    const captures = [];
    for (const symbol of targets) {
      const tabId = tabs[symbol];
      if (!tabId) throw new Error(`Chart tab is not open for ${symbol}. Set the coin list first.`);
      const data = await mr.w.capture(tabId);
      if (!data) throw new Error(`Chart capture returned no image for ${symbol}.`);
      captures.push({ symbol, mimeType: 'image/jpeg', data });
    }
    return { captures };
  },

  async executeTradePlan(payload) {
    if (this._executionActive) throw new Error('Another AI Trader order submission is already running.');
    this._executionActive = true;
    try {
    const decisions = Array.isArray(payload?.decisions) ? payload.decisions : [];
    if (!decisions.length || decisions.length > 8) throw new Error('Execute between 1 and 8 decisions.');
    const stored = await chrome.storage.local.get(['keys', 'startPageFormData', 'supportedPairs', 'cortexRiskPolicy']);
    const keys = stored.keys || {};
    if (!this.credentialsReady(keys)) {
      throw new Error('Exchange credentials are not configured in AI Trader.');
    }
    if (String(keys.exChangeType || '').toLowerCase() !== 'hyperliquid') {
      throw new Error('The Cortex AI Trader execution path supports Hyperliquid only.');
    }
    const network = (await chrome.storage.local.get(['cortexHyperliquidNetwork'])).cortexHyperliquidNetwork;
    const adapter = cortexPatchHyperliquidAdapter(await c.H.getExchange());
    if (typeof adapter?.shared?.setSandboxMode === 'function') adapter.shared.setSandboxMode(network === 'testnet');
    const executionState = await cortexElectronRequest('hyperliquidExecutionState', {
      reason: 'executeTradePlan',
      symbols: decisions.map((decision) => String(decision?.symbol || '')).filter(Boolean),
    });
    const freeBalance = cortexAssertExecutableAccountState(executionState);
    const currentPositions = Array.isArray(executionState?.positions) ? executionState.positions : [];
    const currentOpenOrders = Array.isArray(executionState?.openOrders) ? executionState.openOrders : [];
    let risk = stored.cortexRiskPolicy || null;
    if (!risk?.riskRevision) risk = await this.setRiskPolicy(risk || {});
    const conflicts = new Set([
      ...(Array.isArray(currentPositions) ? currentPositions : []).filter((position) => Number(position.contracts) > 0).map((position) => position.symbol),
      ...(Array.isArray(currentOpenOrders) ? currentOpenOrders : []).filter((order) => order.reduceOnly !== true).map((order) => order.symbol),
    ]);
    let totalNotional = 0;
    for (const position of Array.isArray(currentPositions) ? currentPositions : []) {
      const contracts = Number(position.contracts);
      if (!(contracts > 0)) continue;
      const markPrice = Number(position.markPrice);
      if (!(markPrice > 0)) throw new Error('Current Hyperliquid position exposure is unavailable.');
      totalNotional += contracts * markPrice;
    }
    for (const order of Array.isArray(currentOpenOrders) ? currentOpenOrders : []) {
      if (order.reduceOnly === true) continue;
      const amount = Number(order.amount);
      if (!(amount > 0)) continue;
      const price = Number(order.price);
      if (!(price > 0)) throw new Error('Current Hyperliquid open-order exposure is unavailable.');
      totalNotional += amount * price;
    }
    if (totalNotional > risk.maxTotalNotionalUsd) throw new Error('Existing Hyperliquid exposure already exceeds the current total-notional policy.');
    const rawForm = stored.startPageFormData;
    const config = rawForm?.data?.data || rawForm?.data || rawForm || {};
    const supported = Array.isArray(stored.supportedPairs) ? new Set(stored.supportedPairs) : null;
    const results = [];
    for (const decision of decisions) {
      const symbol = String(decision?.symbol || '');
      if (!/^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(symbol)) {
        throw new Error(`Invalid trading symbol: ${symbol}`);
      }
      if (supported?.size && !supported.has(symbol)) throw new Error(`Exchange does not report support for ${symbol}.`);
      const side = String(decision?.side || '').toLowerCase();
      if (side !== 'buy' && side !== 'sell') throw new Error(`Invalid side for ${symbol}.`);
      const amount = Number(decision?.amount ?? config.defaultAmount);
      const leverage = Number(decision?.leverage ?? config.defaultLeverage ?? 5);
      const confidence = Number(decision?.confidence);
      if (!(amount > 0)) throw new Error(`A positive order amount is required for ${symbol}.`);
      if (!(leverage >= 1 && leverage <= risk.maxLeverage)) throw new Error(`Leverage for ${symbol} exceeds the current risk policy.`);
      if (!(confidence >= 0 && confidence <= 100)) throw new Error(`Confidence for ${symbol} must be between 0 and 100.`);
      const minimumConfidence = Number(risk.minimumConfidence);
      if (confidence < minimumConfidence) {
        results.push({ symbol, skipped: true, reason: `Confidence ${confidence} is below the configured minimum ${minimumConfidence}.` });
        continue;
      }
      if (conflicts.has(symbol)) throw new Error(`${symbol} has an existing position or non-reduce order.`);
      const normalizedNotionalUsd = Number(decision.normalizedNotionalUsd);
      if (!(normalizedNotionalUsd >= 10) || Math.abs(amount * leverage - normalizedNotionalUsd) > Math.max(0.02, normalizedNotionalUsd * 0.001)) {
        throw new Error(`Normalized exposure for ${symbol} is invalid.`);
      }
      if (normalizedNotionalUsd > risk.maxNotionalUsdPerSymbol || normalizedNotionalUsd > freeBalance * risk.maxPositionPctOfFreeBalance / 100) {
        throw new Error(`Normalized exposure for ${symbol} exceeds the current risk policy.`);
      }
      totalNotional += normalizedNotionalUsd;
      if (totalNotional > risk.maxTotalNotionalUsd) throw new Error('Normalized portfolio exposure exceeds the current risk policy.');
      const isLimitOrder = decision.orderType === 'limit';
      if (decision.orderType !== risk.orderType) throw new Error(`Order type for ${symbol} does not match the current risk policy.`);
      const ticker = await adapter.fetchTicker((0, n.$l)('hyperliquid', symbol.trim()));
      const markPrice = Number(ticker?.last ?? ticker?.close);
      if (!(markPrice > 0)) throw new Error(`A fresh Hyperliquid price is required for ${symbol}.`);
      const entryPrice = isLimitOrder ? Number(decision.entryPrice) : markPrice;
      const takeProfitPrice = Number(decision.takeProfitPrice);
      const stopLossPrice = Number(decision.stopLossPrice);
      if (!(entryPrice > 0 && takeProfitPrice > 0 && stopLossPrice > 0)) throw new Error(`Entry, TP, and SL are required for ${symbol}.`);
      if (side === 'buy' && !(stopLossPrice < entryPrice && entryPrice < takeProfitPrice)) throw new Error(`Long price geometry changed for ${symbol}.`);
      if (side === 'sell' && !(takeProfitPrice < entryPrice && entryPrice < stopLossPrice)) throw new Error(`Short price geometry changed for ${symbol}.`);
      if (isLimitOrder && Math.abs(entryPrice - markPrice) / markPrice * 10_000 > risk.maxSlippageBps) {
        throw new Error(`Limit price for ${symbol} exceeds the current risk distance.`);
      }

      let jobs = await Yn.getAllJobs();
      let job = jobs.find((candidate) => candidate.symbol === symbol);
      if (job && ['CREATED_ORDER', 'PROCESSING', 'PENDING_ORDER'].includes(job.status)) {
        throw new Error(`${symbol} already has an active job (${job.status}); refusing a duplicate order.`);
      }
      if (!job) {
        await Yn.addJob({
          symbol,
          amount,
          leverage,
          firstPrompt: config.firstPrompt || '',
          reCheckPrompt: config.reCheckPrompt || '',
          reCheckPromptLimit: config.reCheckPromptLimit || '',
          qualityCheckPrompt: config.qualityCheckPrompt || '',
          tradingViewUrl: config.tradingViewUrl || 'https://www.tradingview.com/chart/',
          isLimitOrder,
          isUsingDynamicLeverage: true,
          minimumConfidence,
          firstPromptImagesIds: [],
          recheckPromptImagesIds: [],
          isSkipRecheck: true,
        });
        jobs = await Yn.getAllJobs();
        job = jobs.find((candidate) => candidate.symbol === symbol);
      }
      if (!job) throw new Error(`Could not create a tracked job for ${symbol}.`);

      const previousAmount = Yn.getGlobalAmount();
      await Yn.setGlobalAmount(amount);
      try {
        const submittedAt = Date.now();
        const order = await gd({
          side,
          entryPrice: isLimitOrder ? entryPrice : undefined,
          takeProfitPrice,
          stopLossPrice,
          leverage,
        }, job.id, { ...job, amount, leverage, isUsingDynamicLeverage: true });
        if (!order) throw new Error(`Exchange did not acknowledge an order for ${symbol}.`);
        if (cortexTerminalOrderReject(order)) throw new Error(`Hyperliquid rejected the submitted order for ${symbol}.`);
        await Yn.updateJobStatus(job.id, isLimitOrder ? 'PENDING_ORDER' : 'CREATED_ORDER', Date.now());
        const orderId = order.id || order.orderId || order.oid || null;
        const readback = await cortexElectronRequest('hyperliquidOrderReadback', {
          symbol,
          orderId,
          submittedAt,
          expectedOrderType: isLimitOrder ? 'limit' : 'market',
        });
        if (readback?.rejected) throw new Error(`Hyperliquid readback reports the submitted order for ${symbol} was rejected.`);
        if (readback?.verified !== true) throw new Error(`Hyperliquid order readback did not verify the submitted order for ${symbol}.`);
        await Yn.addConversationEntry(job.id, String(decision.rationale || 'Cortex session decision'), JSON.stringify(decision));
        await Yn.markJobAsDone(job.id);
        results.push({
          symbol,
          side,
          amount,
          leverage,
          orderId,
          status: readback.status || order.status || (isLimitOrder ? 'PENDING_ORDER' : 'CREATED_ORDER'),
          readback: cortexPublicReadback(readback),
          acknowledged: true,
        });
      } finally {
        await Yn.setGlobalAmount(previousAmount || 0);
      }
    }
    return { results };
    } finally {
      this._executionActive = false;
    }
  },

  _executionActive: false,
  _connectionActive: false,

  async stop() {
    await Yn.stopGlobalCronjobPublic();
    await Yn.setRunning(false);
    return { stopped: true, running: await Yn.isRunning() };
  },
};

function normalizeTradingViewOhlcvContext(value, { id, symbol, index }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`TradingView did not return OHLCV context for ${symbol}.`);
  }
  if (String(value.id || '') !== id) {
    throw new Error(`TradingView returned an unexpected OHLCV context for ${symbol}.`);
  }
  const barsRaw = Array.isArray(value.bars) ? value.bars : null;
  if (!barsRaw || barsRaw.length < 1) {
    throw new Error(`TradingView returned no OHLCV bars for ${symbol}.`);
  }
  const bars = barsRaw.map((bar) => {
    if (!bar || typeof bar !== 'object' || Array.isArray(bar)) {
      throw new Error(`TradingView returned an invalid OHLCV bar for ${symbol}.`);
    }
    const time = Number(bar.time);
    const open = Number(bar.open);
    const high = Number(bar.high);
    const low = Number(bar.low);
    const close = Number(bar.close);
    const volume = Number(bar.volume);
    if (![time, open, high, low, close, volume].every(Number.isFinite)) {
      throw new Error(`TradingView returned a non-numeric OHLCV bar for ${symbol}.`);
    }
    return { time, open, high, low, close, volume };
  });
  const barCount = Number(value.barCount);
  if (Number.isFinite(barCount) && barCount !== bars.length) {
    throw new Error(`TradingView returned a mismatched OHLCV bar count for ${symbol}.`);
  }
  const totalAvailable = Number(value.totalAvailable);
  return {
    id,
    symbol,
    timeframe: value.timeframe == null ? null : String(value.timeframe || '').trim() || null,
    capturedAt: String(value.capturedAt || new Date().toISOString()),
    barCount: bars.length,
    totalAvailable: Number.isFinite(totalAvailable) ? totalAvailable : null,
    source: String(value.source || 'tradingview-mcp'),
    bars,
  };
}

// The reviewed scheduler, recheck loop, Ask AI history, and coin-ranking flow
// all call these same chart helpers. Preserve those call sites and replace only
// their Chrome-tab transport with TradingView MCP owned by Electron.
let cortexTradingViewTabSequence = 10_000;
async function cortexEnsureTradingViewMappings(extraSymbols = []) {
  const stored = await chrome.storage.local.get([
    'openingTabIds', 'cortexTradingViewSymbolsByTab', 'startPageSelectedSymbols',
    'preSelectedSymbols', 'jobQueueState',
  ]);
  const selectedState = stored.startPageSelectedSymbols?.data?.data
    || stored.startPageSelectedSymbols?.data
    || stored.startPageSelectedSymbols;
  const selected = Array.isArray(selectedState)
    ? selectedState
    : Array.isArray(stored.preSelectedSymbols)
      ? stored.preSelectedSymbols
      : [];
  const jobs = Object.values(stored.jobQueueState?.jobs || {}).map((job) => job?.symbol);
  const symbols = [...new Set([...extraSymbols, ...selected, ...jobs]
    .map((symbol) => String(symbol || '').trim().toUpperCase())
    .filter((symbol) => /^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(symbol)))];
  if (symbols.some((symbol) => !cortexIsBtcSymbol(symbol)) && !symbols.some(cortexIsBtcSymbol)) {
    symbols.unshift('BTC/USDC:USDC');
  }
  const openingTabIds = { ...(stored.openingTabIds || {}) };
  const cortexTradingViewSymbolsByTab = { ...(stored.cortexTradingViewSymbolsByTab || {}) };
  for (const value of Object.values(openingTabIds)) {
    if (Number.isSafeInteger(Number(value))) cortexTradingViewTabSequence = Math.max(cortexTradingViewTabSequence, Number(value));
  }
  let changed = false;
  for (const symbol of symbols) {
    let tabId = openingTabIds[symbol];
    if (!tabId) {
      tabId = ++cortexTradingViewTabSequence;
      openingTabIds[symbol] = tabId;
      changed = true;
    }
    if (cortexTradingViewSymbolsByTab[String(tabId)] !== symbol) {
      cortexTradingViewSymbolsByTab[String(tabId)] = symbol;
      changed = true;
    }
  }
  if (changed) await chrome.storage.local.set({ openingTabIds, cortexTradingViewSymbolsByTab });
  return openingTabIds;
}

function cortexCaptureConfigForSymbol(symbol, payload = {}) {
  const isBtc = cortexIsBtcSymbol(symbol);
  return {
    url: isBtc ? (payload.btcUrl || payload.url || '') : (payload.url || ''),
    symbolPrefix: payload.symbolPrefix,
    btcPrefix: payload.btcPrefix,
    timeframe: isBtc ? (payload.btcTimeframe || payload.timeframe) : payload.timeframe,
  };
}

pr.getSavedTabs = async () => cortexEnsureTradingViewMappings();
pr.openChartTabs = async (payload) => {
  const symbols = Array.isArray(payload?.symbols) ? payload.symbols : [];
  const wantsBtcContext = symbols.some((symbol) => !cortexIsBtcSymbol(symbol));
  const targets = wantsBtcContext
    ? [...new Set(['BTC/USDC:USDC', ...symbols])]
    : [...new Set(symbols)];
  const result = await cortexElectronRequest('openCharts', { ...payload, symbols, isUseBtcUrl: wantsBtcContext });
  const stored = await chrome.storage.local.get(['cortexTradingViewCaptureConfigBySymbol']);
  const cortexTradingViewCaptureConfigBySymbol = { ...(stored.cortexTradingViewCaptureConfigBySymbol || {}) };
  for (const symbol of targets) {
    cortexTradingViewCaptureConfigBySymbol[symbol] = cortexCaptureConfigForSymbol(symbol, payload);
  }
  await chrome.storage.local.set({ cortexTradingViewCaptureConfigBySymbol });
  await cortexEnsureTradingViewMappings(targets);
  return result;
};
pr.openChartTabAdjust = async (payload) => pr.openChartTabs({
  ...payload,
  symbols: payload?.symbol ? [payload.symbol] : [],
});
pr.checkPermission = async (symbols) => Object.fromEntries((symbols || []).map((symbol) => [symbol, 'granted']));
nd.healthCheckOpenChartTab = async (tabId) => {
  const saved = await cortexEnsureTradingViewMappings();
  return Object.values(saved).some((value) => String(value) === String(tabId)) ? td.GOOD : td.MISSING_TAB;
};
mr.w.ensureOffscreen = async () => true;
mr.w.checkHasPermission = async () => 'cortex-tradingview-mcp';
mr.w.capture = async (tabId) => {
  const stored = await chrome.storage.local.get([
    'cortexTradingViewSymbolsByTab', 'openingTabIds', 'cortexTradingViewCaptureConfigBySymbol',
    'promptText', 'checkPositionPrompt', 'startPageFormData',
  ]);
  const reverse = stored.cortexTradingViewSymbolsByTab || {};
  let symbol = reverse[String(tabId)] || null;
  if (!symbol) {
    symbol = Object.entries(stored.openingTabIds || {}).find(([, value]) => String(value) === String(tabId))?.[0] || null;
  }
  if (!symbol) throw new Error('TradingView MCP chart mapping is unavailable. Open charts again.');
  try {
    const captureConfig = stored.cortexTradingViewCaptureConfigBySymbol?.[symbol] || {};
    const form = cortexStartPageConfig(stored.startPageFormData);
    const promptTimeframes = cortexRequestedChartTimeframes(
      stored.promptText || form.firstPrompt || stored.checkPositionPrompt || form.reCheckPrompt || '',
    );
    const result = await cortexElectronRequest('captureCharts', {
      symbols: [symbol],
      includeBtc: false,
      url: captureConfig.url,
      symbolPrefix: captureConfig.symbolPrefix,
      btcPrefix: captureConfig.btcPrefix,
      ...(promptTimeframes[0] ? { timeframe: promptTimeframes[0] } : captureConfig.timeframe ? { timeframe: captureConfig.timeframe } : {}),
    });
    const capture = result?.captures?.find((row) => row.symbol === symbol) || result?.captures?.[0];
    if (!capture?.data) throw new Error(`TradingView MCP returned no screenshot for ${symbol}.`);
    await chrome.storage.local.set({
      cortexLastChartCapture: {
        symbol,
        timeframe: capture.timeframe || promptTimeframes[0] || captureConfig.timeframe || null,
        capturedAt: capture.capturedAt || new Date().toISOString(),
        bytes: Math.floor(String(capture.data).length * 0.75),
      },
    });
    return capture.data;
  } catch (error) {
    const message = globalThis.__cortexAiTrader.sanitizeError(error);
    await chrome.storage.local.set({
      tradingError: `TradingView MCP capture failed for ${symbol}: ${message}`,
      cortexLastChartCapture: { symbol, failedAt: new Date().toISOString(), error: message },
    });
    throw error;
  }
};

// `Id` is the reviewed Hyperliquid socket manager. The bridge is injected at
// `let Nd=null;`, which the bundle evaluates after the class declaration and
// before any instance is constructed, so patching the prototype here disables
// every socket the reviewed bundle would otherwise open.
try {
  cortexDisableLegacyExchangeSocket(Id);
} catch {}

try {
  globalThis.__cortexAiTrader.ensureLegacyInferenceAgentGuard();
} catch {}

try {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'CORTEX_LLM_CONFIG_CHANGED') return undefined;
    globalThis.__cortexAiTrader.syncLegacyInferenceMode()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: globalThis.__cortexAiTrader.sanitizeError(error) }));
    return true;
  });
} catch {}

queueMicrotask(() => {
  globalThis.__cortexAiTrader.syncLegacyInferenceMode().catch(() => {});
});
/* CORTEX_AI_TRADER_BRIDGE_END */

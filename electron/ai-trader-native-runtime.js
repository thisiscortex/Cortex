const { createHash, randomUUID } = require('crypto');
const tradingViewMcpModule = require('./tradingview-mcp-client');

const tradingViewTestUtils = tradingViewMcpModule.__testUtils || {};

const HYPERLIQUID_ENDPOINTS = Object.freeze({
  mainnet: Object.freeze({
    info: 'https://api.hyperliquid.xyz/info',
    websocket: 'wss://api.hyperliquid.xyz/ws',
  }),
  testnet: Object.freeze({
    info: 'https://api.hyperliquid-testnet.xyz/info',
    websocket: 'wss://api.hyperliquid-testnet.xyz/ws',
  }),
});
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PRIVATE_KEY = /^(?:0x)?[0-9a-fA-F]{64}$/;
const MAX_INFO_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_SOCKET_MESSAGE_BYTES = 4 * 1024 * 1024;
const INFO_TIMEOUT_MS = 20_000;
const HEARTBEAT_MS = 30_000;
const SOCKET_REFRESH_INTERVAL_MS = 45_000;
const MONITOR_EQUITY_SAMPLE_INTERVAL_MS = 60_000;
const MONITOR_EQUITY_HISTORY_LIMIT = 1_440;
const MONITOR_RECENT_FILLS_LIMIT = 50;
const MONITOR_COIN_STATS_LIMIT = 100;
const RECONNECT_DELAYS_MS = Object.freeze([1_000, 2_000, 4_000, 8_000, 15_000, 30_000]);
const HYPERLIQUID_OHLCV_BAR_COUNT = 100;
const DEFAULT_HYPERLIQUID_OHLCV_INTERVAL = '15m';
const SUPPORTED_ACCOUNT_MODES = new Set(['standard', 'unified', 'portfolio_margin', 'unknown']);

/**
 * Electron-owned read/runtime boundary for the restored AI Trader page.
 *
 * The native process owns the Hyperliquid public account feed and all state it
 * produces. The reviewed private worker is still used for its version-pinned
 * signing/exchange adapter at the separately guarded execution boundary; it is
 * not the UI socket, storage owner, or legacy-message dispatcher.
 */
function createAiTraderNativeRuntime({
  storage,
  onAccountChange = () => {},
  fetchImpl = globalThis.fetch,
  WebSocketImpl = resolveWebSocket(),
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
} = {}) {
  if (!storage || typeof storage.run !== 'function') throw new Error('AI Trader native runtime requires native storage.');
  if (typeof fetchImpl !== 'function') throw new Error('AI Trader native runtime requires fetch.');

  let socket = null;
  let socketGeneration = 0;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let socketRefreshTimer = null;
  let socketRefreshRequest = null;
  let explicitlyStopped = true;
  let disposed = false;
  let refreshRequest = null;
  let mids = Object.create(null);
  let accountChangeTimer = null;
  // This intentionally stays process-local. It is a small live-monitor ring,
  // not a replacement for Hyperliquid's account-history API.
  let monitorEquityHistory = [];
  let lastMonitorEquitySampleAt = 0;

  const read = (selector) => storage.run({ area: 'local', operation: 'get', value: selector });
  const write = async (value) => storage.run({ area: 'local', operation: 'set', value });
  const remove = async (value) => storage.run({ area: 'local', operation: 'remove', value });

  function scheduleAccountChange() {
    if (accountChangeTimer !== null) return;
    accountChangeTimer = setTimeoutImpl(() => {
      accountChangeTimer = null;
      try { onAccountChange(accountSnapshot()); } catch {}
    }, 750);
    accountChangeTimer?.unref?.();
  }

  function connectionContext({ requireSecret = false } = {}) {
    const stored = read(['keys', 'cortexHyperliquidNetwork']);
    const keys = stored.keys || {};
    if (String(keys.exChangeType || '').toLowerCase() !== 'hyperliquid') {
      throw nativeError('AI_TRADER_EXCHANGE_UNSUPPORTED', 'The native AI Trader runtime supports Hyperliquid only.', 400);
    }
    const accountAddress = String(keys.api || '').trim();
    const privateKey = String(keys.secret || '').trim();
    const vaultAddress = String(keys.vaultAddress || '').trim();
    if (!EVM_ADDRESS.test(accountAddress)) {
      throw nativeError('AI_TRADER_ACCOUNT_INVALID', 'Hyperliquid master account address is invalid.', 400);
    }
    if (requireSecret && !PRIVATE_KEY.test(privateKey)) {
      throw nativeError('AI_TRADER_SIGNER_INVALID', 'Hyperliquid API wallet private key is invalid.', 400);
    }
    if (vaultAddress && !EVM_ADDRESS.test(vaultAddress)) {
      throw nativeError('AI_TRADER_VAULT_INVALID', 'Hyperliquid vault address is invalid.', 400);
    }
    const network = stored.cortexHyperliquidNetwork === 'testnet' ? 'testnet' : 'mainnet';
    return {
      keys,
      accountAddress,
      queryAddress: vaultAddress || accountAddress,
      vaultAddress: vaultAddress || null,
      network,
      endpoints: HYPERLIQUID_ENDPOINTS[network],
    };
  }

  async function postInfo(body, { network, signal } = {}) {
    const selectedNetwork = network === 'testnet' ? 'testnet' : 'mainnet';
    const controller = new AbortController();
    const timer = setTimeoutImpl(() => controller.abort(new Error('Hyperliquid info request timed out.')), INFO_TIMEOUT_MS);
    timer?.unref?.();
    try {
      const combinedSignal = signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, controller.signal])
        : controller.signal;
      const response = await fetchImpl(HYPERLIQUID_ENDPOINTS[selectedNetwork].info, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        cache: 'no-store',
        signal: combinedSignal,
      });
      const declared = Number(response.headers?.get?.('content-length') || 0);
      if (declared > MAX_INFO_RESPONSE_BYTES) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid response is too large.', 502);
      const text = await response.text();
      if (Buffer.byteLength(text) > MAX_INFO_RESPONSE_BYTES) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid response is too large.', 502);
      if (!response.ok) throw nativeError('AI_TRADER_EXCHANGE_REQUEST_FAILED', `Hyperliquid info request failed (${response.status}).`, 502);
      try { return JSON.parse(text); } catch {
        throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid returned invalid JSON.', 502);
      }
    } catch (error) {
      if (controller.signal.aborted || signal?.aborted) {
        throw nativeError(
          signal?.aborted ? 'AI_TRADER_CANCELLED' : 'AI_TRADER_EXCHANGE_TIMEOUT',
          signal?.aborted ? 'Hyperliquid request was cancelled.' : 'Hyperliquid info request timed out.',
          signal?.aborted ? 499 : 504,
        );
      }
      throw error;
    } finally {
      clearTimeoutImpl(timer);
    }
  }

  async function fetchAccountState(options = {}) {
    const context = connectionContext();
    const [abstraction, clearinghouse, openOrders, allMids] = await Promise.all([
      postInfo({ type: 'userAbstraction', user: context.queryAddress }, { network: context.network, signal: options.signal }),
      postInfo({ type: 'clearinghouseState', user: context.queryAddress }, { network: context.network, signal: options.signal }),
      postInfo({ type: 'frontendOpenOrders', user: context.queryAddress }, { network: context.network, signal: options.signal }),
      postInfo({ type: 'allMids' }, { network: context.network, signal: options.signal }),
    ]);
    const accountMode = normalizeAccountMode(abstraction);
    const spotState = accountMode === 'unified' || accountMode === 'portfolio_margin'
      ? await postInfo({ type: 'spotClearinghouseState', user: context.queryAddress }, { network: context.network, signal: options.signal })
      : null;
    assertRecord(clearinghouse, 'Hyperliquid clearinghouse state');
    if (spotState !== null) assertRecord(spotState, 'Hyperliquid spot clearinghouse state');
    if (!Array.isArray(openOrders)) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid open orders are invalid.', 502);
    assertRecord(allMids, 'Hyperliquid mids');
    mids = sanitizeMids(allMids);
    const normalized = normalizeAccountState(clearinghouse, openOrders, mids, { accountMode, spotState });
    const refreshedAt = now();
    await write({
      currentBalance: normalized.balance,
      currentPositions: normalized.positions,
      openOrders: normalized.openOrders,
      currentSymbolPrices: normalized.symbolPrices,
      cortexHyperliquidAccountMode: normalized.accountMode,
      cortexHyperliquidBalanceSource: normalized.balanceSource,
      cortexHyperliquidAccountStateRevision: normalized.accountStateRevision,
      cortexHyperliquidCollateral: normalized.collateral,
      cortexHyperliquidCollateralToken: normalized.collateral?.token || 'USDC',
      balanceLastUpdated: refreshedAt,
      positionsLastUpdated: refreshedAt,
      symbolPricesLastUpdated: refreshedAt,
    });
    recordMonitorEquity(normalized.balance, refreshedAt);
    await clearNativeConnectionError();
    scheduleAccountChange();
    return { ...normalized, context: publicConnectionContext(context), refreshedAt };
  }

  async function fetchSupportedPairs(options = {}) {
    const context = connectionContext();
    const meta = await postInfo({ type: 'meta' }, { network: context.network, signal: options.signal });
    assertRecord(meta, 'Hyperliquid metadata');
    if (!Array.isArray(meta.universe)) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid market metadata is invalid.', 502);
    const pairs = [...new Set(meta.universe.map((market) => {
      const name = String(market?.name || '').trim().toUpperCase();
      return /^[A-Z0-9._-]{1,24}$/.test(name) ? `${name}/USDC:USDC` : '';
    }).filter(Boolean))];
    if (!pairs.length) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid returned no supported perpetual pairs.', 502);
    await write({ supportedPairs: pairs, lastPairsUpdate: now() });
    return pairs;
  }

  async function setCoinList(input = {}) {
    const symbols = normalizeSymbolList(input.symbols);
    const stored = read('supportedPairs');
    const supported = new Set(Array.isArray(stored.supportedPairs) ? stored.supportedPairs : []);
    for (const symbol of symbols) {
      if (supported.size && !supported.has(symbol)) {
        throw nativeError('AI_TRADER_SYMBOL_UNSUPPORTED', `Hyperliquid does not report support for ${symbol}.`, 400);
      }
    }
    await write({ startPageSelectedSymbols: symbols, preSelectedSymbols: symbols });
    return { selectedSymbols: symbols, chartsOpened: false, native: true };
  }

  async function setRiskPolicy(input = {}) {
    const bounds = {
      minimumConfidence: [0, 100, 60],
      maxLeverage: [1, 100, 5],
      maxNotionalUsdPerSymbol: [1, 1_000_000, 100],
      maxTotalNotionalUsd: [1, 5_000_000, 250],
      maxPositionPctOfFreeBalance: [0.1, 100, 5],
      maxSlippageBps: [0, 10_000, 50],
    };
    const previous = read('cortexRiskPolicy').cortexRiskPolicy || {};
    const policy = {};
    for (const [key, [minimum, maximum, fallback]] of Object.entries(bounds)) {
      const candidate = input[key] ?? previous[key] ?? fallback;
      const value = Number(candidate);
      if (!Number.isFinite(value) || value < minimum || value > maximum) {
        throw nativeError('AI_TRADER_RISK_INVALID', `Invalid risk field: ${key}.`, 400);
      }
      policy[key] = value;
    }
    const orderType = input.orderType ?? previous.orderType ?? 'market';
    if (orderType !== 'market' && orderType !== 'limit') {
      throw nativeError('AI_TRADER_RISK_INVALID', 'Invalid order type.', 400);
    }
    policy.orderType = orderType;
    policy.riskRevision = randomUUID();
    await write({ cortexRiskPolicy: policy });
    return policy;
  }

  function resolveOhlcvInterval(payload = {}) {
    const resolved = normalizeHyperliquidInterval(payload.timeframe)
      || normalizeHyperliquidInterval(tradingViewTestUtils.timeframeFromTradingViewUrl?.(payload.tradingViewUrl))
      || DEFAULT_HYPERLIQUID_OHLCV_INTERVAL;
    return resolved;
  }

  function normalizeHyperliquidInterval(value) {
    if (value == null || value === '') return null;
    const raw = String(value).trim();
    if (!raw) return null;
    const compact = raw.toLowerCase().replace(/[\s_-]+/g, '');
    if (compact === 'chart') return null;
    if (compact === 'd' || compact === '1d' || compact === 'day' || compact === 'daily') return '1d';
    if (compact === 'w' || compact === '1w' || compact === 'week' || compact === 'weekly') return '1d';
    if (compact === 'm' || compact === '1m' || compact === 'month' || compact === 'monthly') return '1d';
    if (/^\d+(?:m|min|mins|minute|minutes)?$/.test(compact)) {
      const minutes = Number(compact.replace(/(?:m|min|mins|minute|minutes)$/, ''));
      if (Number.isFinite(minutes) && minutes > 0) return `${minutes}m`;
    }
    if (/^\d+(?:h|hr|hrs|hour|hours)$/.test(compact)) {
      const hours = Number(compact.replace(/(?:h|hr|hrs|hour|hours)$/, ''));
      if (Number.isFinite(hours) && hours > 0) return `${hours}h`;
    }
    return null;
  }

  function hyperliquidIntervalToMs(interval) {
    const normalized = normalizeHyperliquidInterval(interval) || DEFAULT_HYPERLIQUID_OHLCV_INTERVAL;
    const match = String(normalized).match(/^(\d+)([mhd])$/);
    if (!match) {
      throw nativeError('AI_TRADER_OHLCV_INTERVAL_INVALID', `Invalid Hyperliquid OHLCV interval: ${String(interval || '')}.`, 400);
    }
    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw nativeError('AI_TRADER_OHLCV_INTERVAL_INVALID', `Invalid Hyperliquid OHLCV interval: ${String(interval || '')}.`, 400);
    }
    switch (match[2]) {
      case 'm':
        return amount * 60_000;
      case 'h':
        return amount * 3_600_000;
      case 'd':
        return amount * 86_400_000;
      default:
        throw nativeError('AI_TRADER_OHLCV_INTERVAL_INVALID', `Invalid Hyperliquid OHLCV interval: ${String(interval || '')}.`, 400);
    }
  }

  function normalizeHyperliquidOhlcvResponse(value, symbol, { id, interval, collectedAtMs }) {
    if (!Array.isArray(value)) {
      throw nativeError('AI_TRADER_OHLCV_INVALID', `Hyperliquid returned an invalid OHLCV payload for ${symbol}.`, 502);
    }
    const bars = [];
    for (const [index, candle] of value.entries()) {
      if (!candle || typeof candle !== 'object' || Array.isArray(candle)) {
        throw nativeError('AI_TRADER_OHLCV_INVALID', `Hyperliquid returned an invalid OHLCV bar for ${symbol}.`, 502);
      }
      const time = finiteNumber(candle.t, NaN);
      const closeTime = finiteNumber(candle.T, NaN);
      const open = finiteNumber(candle.o, NaN);
      const high = finiteNumber(candle.h, NaN);
      const low = finiteNumber(candle.l, NaN);
      const close = finiteNumber(candle.c, NaN);
      const volume = finiteNumber(candle.v, NaN);
      if (![time, closeTime, open, high, low, close, volume].every(Number.isFinite)) {
        throw nativeError('AI_TRADER_OHLCV_INVALID', `Hyperliquid returned a non-numeric OHLCV bar for ${symbol}.`, 502);
      }
      if (closeTime > collectedAtMs) continue;
      bars.push({ time, open, high, low, close, volume });
    }
    bars.sort((left, right) => left.time - right.time);
    if (!bars.length) {
      throw nativeError('AI_TRADER_OHLCV_INVALID', `Hyperliquid returned no closed OHLCV bars for ${symbol}.`, 502);
    }
    return {
      id,
      symbol,
      timeframe: interval || null,
      capturedAt: new Date(collectedAtMs).toISOString(),
      barCount: bars.length,
      totalAvailable: null,
      source: 'hyperliquid',
      bars,
    };
  }

  async function fetchHyperliquidOhlcvContexts({ symbols, network, interval, signal, collectedAtMs }) {
    const intervalMs = hyperliquidIntervalToMs(interval);
    const startTime = collectedAtMs - (HYPERLIQUID_OHLCV_BAR_COUNT + 2) * intervalMs;
    const settled = await Promise.allSettled(symbols.map(async (symbol, index) => {
      const coin = symbol.slice(0, symbol.indexOf('/'));
      const bars = await postInfo({
        type: 'candleSnapshot',
        req: {
          coin,
          interval,
          startTime,
          endTime: collectedAtMs,
        },
      }, { network, signal });
      return normalizeHyperliquidOhlcvResponse(bars, symbol, {
        id: `${index}:ohlcv`,
        interval,
        collectedAtMs,
      });
    }));
    const contexts = [];
    const failures = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') contexts.push(result.value);
      else failures.push(result.reason);
    }
    if (failures.length) throw failures[0];
    return contexts;
  }

  async function createAnalysisSnapshot(payload = {}) {
    const symbols = normalizeSymbolList(payload.symbols);
    const context = connectionContext();
    const executionMode = payload.executionMode === 'confirm_each_trade' ? 'confirm_each_trade' : 'analysis_only';
    const [account, marketResponse] = await Promise.all([
      fetchAccountState({ signal: payload.signal }),
      postInfo({ type: 'metaAndAssetCtxs' }, { network: context.network, signal: payload.signal }),
    ]);
    if (!Array.isArray(marketResponse) || marketResponse.length !== 2) {
      throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid market context is invalid.', 502);
    }
    const [meta, assetContexts] = marketResponse;
    assertRecord(meta, 'Hyperliquid metadata');
    if (!Array.isArray(meta.universe) || !Array.isArray(assetContexts) || meta.universe.length !== assetContexts.length) {
      throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid market context is incomplete.', 502);
    }
    const byCoin = new Map(meta.universe.map((market, index) => [String(market?.name || '').toUpperCase(), assetContexts[index]]));
    const supported = new Set(meta.universe.map((market) => {
      const coin = String(market?.name || '').trim().toUpperCase();
      return /^[A-Z0-9._-]{1,24}$/.test(coin) ? `${coin}/USDC:USDC` : '';
    }).filter(Boolean));
    for (const symbol of symbols) {
      if (!supported.has(symbol)) throw nativeError('AI_TRADER_SYMBOL_UNSUPPORTED', `Hyperliquid does not report support for ${symbol}.`, 400);
    }
    const collectedAtMs = now();
    const includeOhlcv = payload.includeOhlcv === true;
    const ohlcvInterval = includeOhlcv ? resolveOhlcvInterval(payload) : DEFAULT_HYPERLIQUID_OHLCV_INTERVAL;
    const ohlcvPromise = includeOhlcv
      ? fetchHyperliquidOhlcvContexts({
        symbols,
        network: context.network,
        interval: ohlcvInterval,
        signal: payload.signal,
        collectedAtMs,
      })
      : Promise.resolve([]);
    const orderBooksPromise = Promise.all(symbols.map(async (symbol) => {
      const coin = symbol.slice(0, symbol.indexOf('/'));
      const book = await postInfo({ type: 'l2Book', coin }, { network: context.network, signal: payload.signal });
      assertRecord(book, `Hyperliquid ${coin} order book`);
      return [coin, book];
    }));
    const [orderBooks, ohlcvContexts] = await Promise.all([orderBooksPromise, ohlcvPromise]);
    const booksByCoin = new Map(orderBooks);
    const markets = symbols.map((symbol) => {
      const coin = symbol.slice(0, symbol.indexOf('/'));
      const asset = byCoin.get(coin) || {};
      const book = booksByCoin.get(coin) || {};
      const bid = bestBookPrice(book?.levels?.[0], 'bid');
      const ask = bestBookPrice(book?.levels?.[1], 'ask');
      const markPrice = finiteNumber(asset.markPx ?? asset.midPx ?? mids[coin], NaN);
      if (!(markPrice > 0)) throw nativeError('AI_TRADER_PRICE_UNAVAILABLE', `Hyperliquid price is unavailable for ${symbol}.`, 502);
      const previousDayPrice = finiteNumber(asset.prevDayPx, NaN);
      return {
        symbol,
        markPrice,
        referencePrice: finiteNumber(asset.oraclePx, null),
        bid,
        ask,
        spreadBps: bid && ask ? (ask - bid) / markPrice * 10_000 : null,
        fundingRate: finiteNumber(asset.funding, null),
        openInterest: finiteNumber(asset.openInterest, null),
        volume24h: finiteNumber(asset.dayNtlVlm, null),
        change24hPct: previousDayPrice > 0 ? (markPrice - previousDayPrice) / previousDayPrice * 100 : null,
        priceUpdatedAt: new Date(collectedAtMs).toISOString(),
      };
    });
    const stored = read(['cortexRiskPolicy', 'supportedPairs']);
    const risk = stored.cortexRiskPolicy?.riskRevision
      ? stored.cortexRiskPolicy
      : await setRiskPolicy(stored.cortexRiskPolicy || {});
    if (!Array.isArray(stored.supportedPairs) || !stored.supportedPairs.length) {
      await write({ supportedPairs: [...supported], lastPairsUpdate: collectedAtMs });
    }
    const snapshotId = randomUUID();
    return {
      requestId: randomUUID(),
      snapshot: {
        schemaVersion: 1,
        snapshotId,
        venue: 'hyperliquid',
        network: context.network,
        accountAddress: context.accountAddress,
        vaultAddress: context.vaultAddress,
        collectedAt: new Date(collectedAtMs).toISOString(),
        expiresAt: new Date(collectedAtMs + 30_000).toISOString(),
        symbols,
        markets,
        account: {
          accountMode: account.accountMode,
          balanceSource: account.balanceSource,
          accountStateRevision: account.accountStateRevision,
          collateral: account.collateral,
          balance: normalizeStoredBalance(account.balance),
          positions: account.positions.map(snapshotPosition),
          openOrders: account.openOrders.map(snapshotOrder),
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
        charts: [],
        ohlcvContexts,
      },
      attachments: [],
    };
  }

  async function fetchMyTrades(options = {}) {
    const context = connectionContext();
    const fills = await postInfo({ type: 'userFills', user: context.queryAddress, aggregateByTime: true }, {
      network: context.network,
      signal: options.signal,
    });
    if (!Array.isArray(fills)) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid fills are invalid.', 502);
    const trades = fills
      .filter((fill) => /close/i.test(String(fill?.dir || '')))
      .map(normalizeFill)
      .filter(Boolean)
      .sort((left, right) => Number(right.timestamp) - Number(left.timestamp))
      .slice(0, 2_000);
    await write({ myTrades: trades, myTradesLastUpdated: now() });
    scheduleAccountChange();
    return trades;
  }

  async function fetchOrderHistory({ symbol, limit = 100, signal } = {}) {
    const context = connectionContext();
    const history = await postInfo({ type: 'historicalOrders', user: context.queryAddress }, { network: context.network, signal });
    if (!Array.isArray(history)) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', 'Hyperliquid order history is invalid.', 502);
    const normalizedSymbol = symbol ? normalizeSymbol(symbol) : '';
    const boundedLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
    const rows = history
      .filter((entry) => !normalizedSymbol || `${String(entry?.order?.coin || '').toUpperCase()}/USDC:USDC` === normalizedSymbol)
      .slice(0, boundedLimit)
      .map(normalizeHistoricalOrder)
      .filter(Boolean);
    await write({ cachedOrderHistory: rows, orderHistoryLastUpdated: now() });
    return rows;
  }

  async function fetchOrderReadback({ symbol, orderId, cloid, submittedAt, signal } = {}) {
    const context = connectionContext();
    const normalizedSymbol = symbol ? normalizeSymbol(symbol) : '';
    const submittedAtMs = Math.max(0, Number(submittedAt) || now() - 60_000);
    const oid = String(orderId || cloid || '').trim();
    const tasks = [
      fetchAccountState({ signal }),
      postInfo({ type: 'frontendOpenOrders', user: context.queryAddress }, { network: context.network, signal }),
      postInfo({
        type: 'userFillsByTime',
        user: context.queryAddress,
        startTime: Math.max(0, submittedAtMs - 5_000),
        endTime: now() + 5_000,
        aggregateByTime: true,
      }, { network: context.network, signal }).catch(() => postInfo({ type: 'userFills', user: context.queryAddress, aggregateByTime: true }, { network: context.network, signal })),
    ];
    if (oid) tasks.push(postInfo({ type: 'orderStatus', user: context.queryAddress, oid }, { network: context.network, signal }).catch((error) => ({ unavailable: true, message: publicError(error) })));
    const [account, rawOpenOrders, rawFills, orderStatus = null] = await Promise.all(tasks);
    const openOrders = (Array.isArray(rawOpenOrders) ? rawOpenOrders : []).map(normalizeOpenOrder).filter(Boolean);
    const fills = (Array.isArray(rawFills) ? rawFills : []).map(normalizeFill).filter(Boolean);
    const matchingOpenOrders = openOrders.filter((order) => matchesOrderReadback(order, { oid, symbol: normalizedSymbol }));
    const matchingFills = fills.filter((fill) => matchesOrderReadback(fill, { oid, symbol: normalizedSymbol, submittedAtMs }));
    const status = normalizeOrderStatus(orderStatus);
    const rejected = status ? /reject|cancel/i.test(status.status || '') : false;
    const verified = !rejected && (
      /^(open|filled|triggered)$/i.test(status?.status || '')
      || matchingOpenOrders.length > 0
      || matchingFills.length > 0
    );
    return {
      verified,
      rejected,
      status: status?.status || (verified ? 'observed' : 'unknown'),
      orderStatus: status,
      matchingOpenOrders: matchingOpenOrders.map(snapshotOrder),
      matchingFills: matchingFills.map(snapshotFill),
      accountStateRevision: account.accountStateRevision,
      accountMode: account.accountMode,
      balanceSource: account.balanceSource,
      collectedAt: new Date(account.refreshedAt || now()).toISOString(),
    };
  }

  async function refreshAll(options = {}) {
    if (refreshRequest) return refreshRequest;
    refreshRequest = Promise.all([
      fetchAccountState(options),
      fetchSupportedPairs(options),
      fetchMyTrades(options),
    ]).then(([account, supportedPairs, trades]) => ({ account, supportedPairs, trades }))
      .catch(async (error) => {
        await write({ tradingError: publicError(error) });
        throw error;
      })
      .finally(() => { refreshRequest = null; });
    return refreshRequest;
  }

  async function clearNativeConnectionError() {
    const current = read('tradingError').tradingError;
    if (/^(Order failed|Failed to close position)/i.test(String(current || ''))) return;
    await write({ tradingError: '' });
  }

  function clearSocketTimers() {
    if (reconnectTimer !== null) clearTimeoutImpl(reconnectTimer);
    if (heartbeatTimer !== null) clearIntervalImpl(heartbeatTimer);
    if (socketRefreshTimer !== null) clearIntervalImpl(socketRefreshTimer);
    reconnectTimer = null;
    heartbeatTimer = null;
    socketRefreshTimer = null;
  }

  function scheduleRefreshReconnect(error, currentSocket = socket) {
    if (disposed || explicitlyStopped) return;
    const stored = read('nativeSocketStatus').nativeSocketStatus || {};
    const updatedAt = new Date(now()).toISOString();
    void write({
      nativeSocketStatus: {
        ...stored,
        phase: stored.phase === 'connected' ? 'connected' : stored.phase || 'connected',
        native: true,
        updatedAt,
        message: publicError(error),
        refreshFailed: true,
        refreshError: publicError(error),
        refreshFailedAt: updatedAt,
        retryInMs: SOCKET_REFRESH_INTERVAL_MS,
      },
    }).catch(() => {});
  }

  function startSocketRefreshTimer(generation) {
    if (socketRefreshTimer !== null) clearIntervalImpl(socketRefreshTimer);
    socketRefreshTimer = setIntervalImpl(() => {
      if (disposed || explicitlyStopped || generation !== socketGeneration) return;
      const current = socket;
      if (!current || current.readyState !== 1) return;
      void refreshSocketAccountState().catch((error) => scheduleRefreshReconnect(error, current));
    }, SOCKET_REFRESH_INTERVAL_MS);
    socketRefreshTimer?.unref?.();
  }

  async function refreshSocketAccountState() {
    if (socketRefreshRequest) return socketRefreshRequest;
    socketRefreshRequest = fetchAccountState()
      .then(async (result) => {
        await clearSocketRefreshWarning();
        return result;
      })
      .finally(() => {
        socketRefreshRequest = null;
      });
    return socketRefreshRequest;
  }

  async function clearSocketRefreshWarning() {
    const stored = read('nativeSocketStatus').nativeSocketStatus || {};
    if (!stored.refreshFailed && !stored.refreshError && !stored.refreshFailedAt) return;
    await write({
      nativeSocketStatus: {
        ...stored,
        refreshFailed: false,
        refreshError: null,
        refreshFailedAt: null,
        updatedAt: new Date(now()).toISOString(),
      },
    });
  }

  async function recordSocket(phase, extra = {}) {
    const value = {
      phase,
      native: true,
      updatedAt: new Date(now()).toISOString(),
      reconnectAttempt,
      ...extra,
    };
    await write({
      socketState: phase === 'connected',
      nativeSocketStatus: value,
    });
    scheduleAccountChange();
    return value;
  }

  function socketSend(value, target = socket) {
    try {
      if (!target || target.readyState !== 1) return false;
      target.send(JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function scheduleReconnect(generation, reason) {
    if (disposed || explicitlyStopped || generation !== socketGeneration || reconnectTimer !== null) return;
    const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    reconnectAttempt += 1;
    void recordSocket('reconnecting', { message: publicError(reason), retryInMs: delay }).catch(() => {});
    reconnectTimer = setTimeoutImpl(() => {
      reconnectTimer = null;
      if (!disposed && !explicitlyStopped && generation === socketGeneration) void openSocket().catch(() => {});
    }, delay);
    reconnectTimer?.unref?.();
  }

  function handleSocketPayload(raw, generation) {
    if (generation !== socketGeneration || disposed || explicitlyStopped) return;
    const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw?.data ?? raw ?? '');
    if (!text || Buffer.byteLength(text) > MAX_SOCKET_MESSAGE_BYTES) return;
    let message;
    try { message = JSON.parse(text); } catch { return; }
    const channel = String(message?.channel || '');
    if (channel === 'pong' || channel === 'subscriptionResponse') {
      void touchSocketMessage();
      return;
    }
    if (channel === 'allMids') {
      const nextMids = sanitizeMids(message?.data?.mids || message?.data || {});
      if (Object.keys(nextMids).length) {
        mids = nextMids;
        void write({ currentSymbolPrices: mapSymbolPrices(mids), symbolPricesLastUpdated: now() }).then(scheduleAccountChange).catch(() => {});
      }
    } else if (channel === 'clearinghouseState') {
      const state = message?.data?.clearinghouseState || message?.data;
      if (state && typeof state === 'object') void persistClearinghouseUpdate(state).catch(() => {});
    } else if (channel === 'openOrders') {
      const orders = message?.data?.orders || message?.data;
      if (Array.isArray(orders)) void write({ openOrders: orders.map(normalizeOpenOrder).filter(Boolean), positionsLastUpdated: now() }).then(scheduleAccountChange).catch(() => {});
    } else if (channel === 'userFills') {
      const fills = message?.data?.fills || [];
      if (Array.isArray(fills) && fills.length) void mergeFillUpdates(fills).catch(() => {});
    }
    void touchSocketMessage();
  }

  async function touchSocketMessage() {
    const stored = read('nativeSocketStatus').nativeSocketStatus || {};
    // recordSocket() only publishes `socketState` on phase transitions, so a
    // stray write from any other component would otherwise leave the reviewed
    // status indicator wrong until the next reconnect. Re-assert it on every
    // live message; native storage skips unchanged values, so this costs
    // nothing once the flag is correct.
    const connected = !!socket && socket.readyState === 1;
    await write({
      ...(connected ? { socketState: true } : {}),
      nativeSocketStatus: {
        ...stored,
        lastMessageAt: new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString(),
        refreshFailed: false,
        refreshError: null,
        refreshFailedAt: null,
      },
    });
    scheduleAccountChange();
  }

  async function persistClearinghouseUpdate(state) {
    const stored = read(['openOrders', 'cortexHyperliquidAccountMode', 'currentBalance', 'cortexHyperliquidBalanceSource', 'cortexHyperliquidCollateral']);
    const accountMode = normalizeStoredAccountMode(stored.cortexHyperliquidAccountMode);
    const currentOrders = Array.isArray(stored.openOrders)
      ? stored.openOrders.map((order) => order?.info || order)
      : [];
    const normalized = normalizeAccountState(state, currentOrders, mids, {
      accountMode,
      previousBalance: stored.currentBalance,
      previousBalanceSource: stored.cortexHyperliquidBalanceSource,
      previousCollateral: stored.cortexHyperliquidCollateral,
    });
    const refreshedAt = now();
    await write({
      currentBalance: normalized.balance,
      currentPositions: normalized.positions,
      currentSymbolPrices: normalized.symbolPrices,
      cortexHyperliquidAccountMode: normalized.accountMode,
      cortexHyperliquidBalanceSource: normalized.balanceSource,
      cortexHyperliquidAccountStateRevision: normalized.accountStateRevision,
      cortexHyperliquidCollateral: normalized.collateral,
      balanceLastUpdated: refreshedAt,
      positionsLastUpdated: refreshedAt,
      symbolPricesLastUpdated: refreshedAt,
    });
    recordMonitorEquity(normalized.balance, refreshedAt);
    scheduleAccountChange();
  }

  async function mergeFillUpdates(fills) {
    const stored = read('myTrades').myTrades;
    const next = fills.filter((fill) => /close/i.test(String(fill?.dir || ''))).map(normalizeFill).filter(Boolean);
    const byId = new Map([...(Array.isArray(stored) ? stored : []), ...next].map((trade) => [String(trade.id), trade]));
    await write({ myTrades: [...byId.values()].sort((a, b) => Number(b.timestamp) - Number(a.timestamp)).slice(0, 2_000), myTradesLastUpdated: now() });
    scheduleAccountChange();
  }

  async function openSocket() {
    if (disposed || explicitlyStopped) return { connected: false, stopped: true };
    if (typeof WebSocketImpl !== 'function') {
      await recordSocket('unavailable', { message: 'This Electron runtime does not provide WebSocket support.' });
      throw nativeError('AI_TRADER_SOCKET_UNAVAILABLE', 'The native Hyperliquid WebSocket runtime is unavailable.', 503);
    }
    const context = connectionContext();
    const generation = socketGeneration;
    const current = socket;
    if (current && (current.readyState === 0 || current.readyState === 1)) return { connected: current.readyState === 1, connecting: current.readyState === 0 };
    await recordSocket('connecting', { network: context.network });
    const next = new WebSocketImpl(context.endpoints.websocket, { maxPayload: MAX_SOCKET_MESSAGE_BYTES });
    socket = next;
    const onOpen = async () => {
      if (generation !== socketGeneration || socket !== next || explicitlyStopped || disposed) return;
      reconnectAttempt = 0;
      const subscriptions = [
        { type: 'allMids' },
        { type: 'clearinghouseState', user: context.queryAddress },
        { type: 'openOrders', user: context.queryAddress },
        { type: 'userFills', user: context.queryAddress, aggregateByTime: true },
      ];
      for (const subscription of subscriptions) socketSend({ method: 'subscribe', subscription }, next);
      heartbeatTimer = setIntervalImpl(() => socketSend({ method: 'ping' }, next), HEARTBEAT_MS);
      heartbeatTimer?.unref?.();
      await recordSocket('connected', {
        network: context.network,
        connectedAt: new Date(now()).toISOString(),
        lastMessageAt: null,
        refreshFailed: false,
        refreshError: null,
        refreshFailedAt: null,
      });
      await write({ cortexHyperliquidConnectedAt: now() });
      await clearNativeConnectionError();
      startSocketRefreshTimer(generation);
      void refreshSocketAccountState().catch((error) => scheduleRefreshReconnect(error, next));
    };
    const onMessage = (event) => handleSocketPayload(event, generation);
    const onClose = (event) => {
      if (socket === next) socket = null;
      if (heartbeatTimer !== null) clearIntervalImpl(heartbeatTimer);
      if (socketRefreshTimer !== null) clearIntervalImpl(socketRefreshTimer);
      heartbeatTimer = null;
      socketRefreshTimer = null;
      scheduleReconnect(generation, event?.reason || `WebSocket closed (${event?.code || 'unknown'}).`);
    };
    const onError = (error) => {
      const stored = read('nativeSocketStatus').nativeSocketStatus || {};
      const updatedAt = new Date(now()).toISOString();
      void write({
        nativeSocketStatus: {
          ...stored,
          phase: socket?.readyState === 1 ? 'connected' : stored.phase || 'connected',
          native: true,
          updatedAt,
          message: publicError(error),
          socketError: true,
          socketErrorAt: updatedAt,
        },
      }).catch(() => {});
    };
    attachWebSocketListener(next, 'open', onOpen);
    attachWebSocketListener(next, 'message', onMessage);
    attachWebSocketListener(next, 'close', onClose);
    attachWebSocketListener(next, 'error', onError);
    return { connected: false, connecting: true, network: context.network };
  }

  async function reloadSocket() {
    await destroySocket({ permanent: false });
    explicitlyStopped = false;
    socketGeneration += 1;
    reconnectAttempt = 0;
    return openSocket();
  }

  async function destroySocket({ permanent = false } = {}) {
    explicitlyStopped = true;
    socketGeneration += 1;
    clearSocketTimers();
    const current = socket;
    socket = null;
    if (current) {
      try { current.close(1000, 'Cortex native AI Trader socket stopped'); } catch {}
    }
    await recordSocket(permanent ? 'disposed' : 'stopped', { stoppedAt: new Date(now()).toISOString() });
    return { success: true, native: true };
  }

  async function connect(input) {
    const candidate = normalizeConnection(input);
    const existing = read('keys').keys || {};
    const accountChanged = String(existing.api || '').toLowerCase() !== candidate.accountAddress.toLowerCase()
      || String(existing.vaultAddress || '').toLowerCase() !== String(candidate.vaultAddress || '').toLowerCase();
    const privateKey = candidate.privateKey || (
      String(existing.exChangeType || '').toLowerCase() === 'hyperliquid'
      && String(existing.api || '').toLowerCase() === candidate.accountAddress.toLowerCase()
        ? String(existing.secret || '').trim()
        : ''
    );
    if (!PRIVATE_KEY.test(privateKey)) throw nativeError('AI_TRADER_SIGNER_INVALID', 'Hyperliquid API wallet private key is invalid.', 400);
    const keys = {
      exChangeType: 'hyperliquid',
      api: candidate.accountAddress,
      secret: privateKey,
      uid: '',
      password: '',
      walletAddress: candidate.accountAddress,
      ...(candidate.vaultAddress ? { vaultAddress: candidate.vaultAddress } : {}),
    };
    const previous = read(['keys', 'cortexHyperliquidNetwork']);
    if (accountChanged) resetMonitorEquityHistory();
    await write({ keys, cortexHyperliquidNetwork: candidate.network });
    try {
      await Promise.all([fetchAccountState(), fetchSupportedPairs()]);
    } catch (error) {
      if (previous.keys) await write({ keys: previous.keys, cortexHyperliquidNetwork: previous.cortexHyperliquidNetwork || 'mainnet' });
      else await remove(['keys', 'cortexHyperliquidNetwork']);
      throw error;
    }
    await reloadSocket();
    return connectionStatus();
  }

  async function disconnect() {
    await destroySocket();
    resetMonitorEquityHistory();
    await remove([
      'keys', 'currentBalance', 'currentPositions', 'openOrders', 'supportedPairs',
      'currentSymbolPrices', 'symbolPricesLastUpdated', 'balanceLastUpdated',
      'positionsLastUpdated', 'lastPairsUpdate', 'cortexHyperliquidConnectedAt',
      'latestSocketId', 'myTrades', 'myTradesLastUpdated', 'cachedOrderHistory',
      'cortexHyperliquidAccountMode', 'cortexHyperliquidBalanceSource',
      'cortexHyperliquidAccountStateRevision', 'cortexHyperliquidCollateral',
      'cortexHyperliquidCollateralToken',
    ]);
    scheduleAccountChange();
    return connectionStatus();
  }

  function connectionStatus() {
    const stored = read([
      'keys', 'currentBalance', 'currentPositions', 'openOrders', 'supportedPairs',
      'balanceLastUpdated', 'cortexHyperliquidNetwork', 'tradingError', 'nativeSocketStatus',
      'cortexHyperliquidAccountMode', 'cortexHyperliquidBalanceSource',
      'cortexHyperliquidAccountStateRevision', 'cortexHyperliquidCollateral',
    ]);
    const keys = stored.keys || {};
    const configured = String(keys.exChangeType || '').toLowerCase() === 'hyperliquid'
      && EVM_ADDRESS.test(String(keys.api || ''))
      && PRIVATE_KEY.test(String(keys.secret || ''));
    const liveSocketStatus = socket && socket.readyState === 1
      ? { phase: 'connected', native: true }
      : socket && socket.readyState === 0
        ? { phase: 'connecting', native: true }
        : reconnectTimer !== null
          ? { phase: 'reconnecting', native: true }
          : { phase: 'stopped', native: true };
    return {
      venue: 'hyperliquid',
      phase: configured ? 'connected' : 'disconnected',
      configured,
      network: stored.cortexHyperliquidNetwork === 'testnet' ? 'testnet' : 'mainnet',
      accountAddress: configured ? String(keys.api) : null,
      vaultAddress: configured && keys.vaultAddress ? String(keys.vaultAddress) : null,
      signerFingerprint: null,
      accountMode: normalizeStoredAccountMode(stored.cortexHyperliquidAccountMode),
      balanceSource: normalizeStoredBalanceSource(stored.cortexHyperliquidBalanceSource),
      accountStateRevision: typeof stored.cortexHyperliquidAccountStateRevision === 'string' ? stored.cortexHyperliquidAccountStateRevision : null,
      collateral: normalizeStoredCollateral(stored.cortexHyperliquidCollateral),
      balance: normalizeStoredBalance(stored.currentBalance),
      positionCount: Array.isArray(stored.currentPositions) ? stored.currentPositions.length : 0,
      openOrderCount: Array.isArray(stored.openOrders) ? stored.openOrders.length : 0,
      supportedPairCount: Array.isArray(stored.supportedPairs) ? stored.supportedPairs.length : 0,
      supportedPairs: Array.isArray(stored.supportedPairs) ? stored.supportedPairs : [],
      checkedAt: stored.balanceLastUpdated ? new Date(stored.balanceLastUpdated).toISOString() : null,
      socket: liveSocketStatus,
      errorCode: null,
      message: typeof stored.tradingError === 'string' && stored.tradingError ? publicError(stored.tradingError) : null,
    };
  }

  function accountSnapshot() {
    const stored = read([
      'keys', 'currentBalance', 'currentPositions', 'openOrders', 'balanceLastUpdated',
      'positionsLastUpdated', 'cortexHyperliquidNetwork', 'tradingError', 'nativeSocketStatus',
      'cortexHyperliquidAccountMode', 'cortexHyperliquidBalanceSource',
      'cortexHyperliquidAccountStateRevision', 'cortexHyperliquidCollateral', 'myTrades', 'myTradesLastUpdated',
    ]);
    const keys = stored.keys || {};
    const configured = String(keys.exChangeType || '').toLowerCase() === 'hyperliquid'
      && EVM_ADDRESS.test(String(keys.api || ''))
      && PRIVATE_KEY.test(String(keys.secret || ''));
    const socketStatus = stored.nativeSocketStatus && typeof stored.nativeSocketStatus === 'object'
      ? stored.nativeSocketStatus
      : {};
    const allClosedFills = Array.isArray(stored.myTrades)
      ? stored.myTrades.map(snapshotMonitorFill).filter(Boolean).sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))
      : [];
    const lastRefreshedAt = latestIsoTimestamp(stored.balanceLastUpdated, stored.positionsLastUpdated);
    const lastSocketMessageAt = isoTimestamp(socketStatus.lastMessageAt);
    return {
      version: 1,
      configured,
      readOnly: true,
      venue: 'hyperliquid',
      network: stored.cortexHyperliquidNetwork === 'testnet' ? 'testnet' : 'mainnet',
      address: configured ? maskAddress(String(keys.api)) : null,
      accountMode: normalizeStoredAccountMode(stored.cortexHyperliquidAccountMode),
      balanceSource: normalizeStoredBalanceSource(stored.cortexHyperliquidBalanceSource),
      accountStateRevision: typeof stored.cortexHyperliquidAccountStateRevision === 'string'
        ? stored.cortexHyperliquidAccountStateRevision.slice(0, 128)
        : null,
      balance: normalizeStoredBalance(stored.currentBalance),
      collateral: normalizeStoredCollateral(stored.cortexHyperliquidCollateral),
      positions: Array.isArray(stored.currentPositions)
        ? stored.currentPositions.slice(0, 200).map(snapshotMonitorPosition)
        : [],
      openOrders: Array.isArray(stored.openOrders)
        ? stored.openOrders.slice(0, 200).map(snapshotMonitorOrder)
        : [],
      recentClosedFills: allClosedFills.slice(0, MONITOR_RECENT_FILLS_LIMIT),
      coinStats: summarizeMonitorCoinStats(allClosedFills).slice(0, MONITOR_COIN_STATS_LIMIT),
      equityHistory: monitorEquityHistory.map((sample) => ({ ...sample })),
      lastFillsUpdatedAt: isoTimestamp(stored.myTradesLastUpdated),
      lastRefreshedAt,
      monitorStatus: monitorFreshness({ configured, lastRefreshedAt, lastSocketMessageAt, now: now() }),
      socket: {
        phase: normalizeMonitorSocketPhase(socketStatus.phase),
        connectedAt: isoTimestamp(socketStatus.connectedAt),
        lastMessageAt: lastSocketMessageAt,
      },
      lastError: typeof stored.tradingError === 'string' && stored.tradingError
        ? publicError(stored.tradingError)
        : typeof socketStatus.message === 'string' && socketStatus.message
          ? publicError(socketStatus.message)
          : null,
    };
  }

  function recordMonitorEquity(balance, sampledAt) {
    const value = finiteNumber(balance?.total, null);
    const timestamp = Number(sampledAt);
    if (value === null || !Number.isFinite(timestamp) || timestamp <= 0) return;
    if (lastMonitorEquitySampleAt && timestamp - lastMonitorEquitySampleAt < MONITOR_EQUITY_SAMPLE_INTERVAL_MS) return;
    monitorEquityHistory = [...monitorEquityHistory, {
      timestamp: new Date(timestamp).toISOString(),
      value,
    }].slice(-MONITOR_EQUITY_HISTORY_LIMIT);
    lastMonitorEquitySampleAt = timestamp;
  }

  function resetMonitorEquityHistory() {
    monitorEquityHistory = [];
    lastMonitorEquitySampleAt = 0;
  }

  async function status() {
    const stored = read([
      'keys', 'currentBalance', 'currentPositions', 'openOrders', 'jobQueueState',
      'startPageFormData', 'startPageSelectedSymbols', 'supportedPairs', 'tradingError',
      'cortexHyperliquidNetwork', 'cortexRiskPolicy', 'nativeSocketStatus',
      'cortexHyperliquidAccountMode', 'cortexHyperliquidBalanceSource',
      'cortexHyperliquidAccountStateRevision', 'cortexHyperliquidCollateral', 'cortexControlAuditLog',
    ]);
    const rawForm = stored.startPageFormData;
    const config = rawForm?.data?.data || rawForm?.data || rawForm || {};
    const selectedRaw = stored.startPageSelectedSymbols;
    const selectedSymbols = selectedRaw?.data?.data || selectedRaw?.data || selectedRaw || [];
    const jobs = Array.isArray(stored.jobQueueState?.jobs)
      ? stored.jobQueueState.jobs
      : Object.values(stored.jobQueueState?.jobs || {});
    const connection = connectionStatus();
    return {
      analysisProvider: 'cortex-session',
      aiApiKeyRequired: false,
      exchange: connection.configured ? 'hyperliquid' : null,
      network: connection.network,
      accountAddress: connection.accountAddress,
      vaultAddress: connection.vaultAddress,
      accountMode: connection.accountMode,
      balanceSource: connection.balanceSource,
      accountStateRevision: connection.accountStateRevision,
      collateral: connection.collateral,
      exchangeConfigured: connection.configured,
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
      balance: connection.balance,
      positions: Array.isArray(stored.currentPositions) ? stored.currentPositions : [],
      openOrders: Array.isArray(stored.openOrders) ? stored.openOrders : [],
      jobs: jobs.map(sanitizeJob),
      supportedPairs: connection.supportedPairs,
      riskPolicy: stored.cortexRiskPolicy || null,
      controlAuditLog: Array.isArray(stored.cortexControlAuditLog) ? stored.cortexControlAuditLog.slice(-20) : [],
      socket: connection.socket,
      lastError: connection.message,
    };
  }

  return {
    accountSnapshot,
    connect,
    connectionStatus,
    createAnalysisSnapshot,
    destroySocket,
    disconnect,
    fetchAccountState,
    fetchMyTrades,
    fetchOrderReadback,
    fetchOrderHistory,
    fetchSupportedPairs,
    refreshAll,
    reloadSocket,
    setCoinList,
    setRiskPolicy,
    status,
    async dispose() {
      disposed = true;
      if (accountChangeTimer !== null) clearTimeoutImpl(accountChangeTimer);
      accountChangeTimer = null;
      await destroySocket({ permanent: true });
    },
  };
}

function resolveWebSocket() {
  try { return require('ws'); } catch {}
  if (typeof globalThis.WebSocket === 'function') return globalThis.WebSocket;
  return null;
}

function attachWebSocketListener(socket, event, listener) {
  if (typeof socket.addEventListener === 'function') socket.addEventListener(event, listener);
  else if (typeof socket.on === 'function') socket.on(event, listener);
  else socket[`on${event}`] = listener;
}

function normalizeConnection(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw nativeError('AI_TRADER_CONNECTION_INVALID', 'Invalid Hyperliquid connection input.', 400);
  const accountAddress = String(input.accountAddress || '').trim();
  const privateKey = String(input.privateKey || '').trim();
  const vaultAddress = String(input.vaultAddress || '').trim();
  const network = input.network === 'testnet' ? 'testnet' : input.network === 'mainnet' ? 'mainnet' : '';
  if (!EVM_ADDRESS.test(accountAddress)) throw nativeError('AI_TRADER_ACCOUNT_INVALID', 'Hyperliquid master account address is invalid.', 400);
  if (privateKey && !PRIVATE_KEY.test(privateKey)) throw nativeError('AI_TRADER_SIGNER_INVALID', 'Hyperliquid API wallet private key is invalid.', 400);
  if (vaultAddress && !EVM_ADDRESS.test(vaultAddress)) throw nativeError('AI_TRADER_VAULT_INVALID', 'Hyperliquid vault address is invalid.', 400);
  if (!network) throw nativeError('AI_TRADER_NETWORK_INVALID', 'Choose Hyperliquid mainnet or testnet.', 400);
  return { accountAddress, privateKey, vaultAddress, network };
}

function publicConnectionContext(context) {
  return {
    accountAddress: context.accountAddress,
    queryAddress: context.queryAddress,
    vaultAddress: context.vaultAddress,
    network: context.network,
  };
}

function normalizeAccountMode(value) {
  const mode = String(
    typeof value === 'string'
      ? value
      : value?.mode ?? value?.accountMode ?? value?.abstraction ?? value?.userAbstraction ?? value?.type ?? value?.value ?? '',
  ).trim().replace(/[-_\s]+/g, '').toLowerCase();
  if (value?.unified === true || mode === 'unified' || mode === 'unifiedaccount') return 'unified';
  if (value?.portfolioMargin === true || mode === 'portfolio' || mode === 'portfoliomargin' || mode === 'portfolioaccount') return 'portfolio_margin';
  if (mode === 'standard' || mode === 'default' || mode === 'classic' || mode === 'normal') return 'standard';
  return 'unknown';
}

function normalizeStoredAccountMode(value) {
  const mode = String(value || '');
  return SUPPORTED_ACCOUNT_MODES.has(mode) ? mode : 'unknown';
}

function normalizeStoredBalanceSource(value) {
  return value === 'spotClearinghouseState' || value === 'clearinghouseState' ? value : 'unavailable';
}

function normalizeAccountState(clearinghouse, rawOrders, rawMids, options = {}) {
  const accountMode = normalizeStoredAccountMode(options.accountMode || 'unknown');
  const spotCollateral = normalizeSpotCollateral(options.spotState);
  const summary = clearinghouse.marginSummary || {};
  const standardBalance = {
    free: finiteNumber(clearinghouse.withdrawable, 0),
    total: finiteNumber(summary.accountValue, 0),
    used: finiteNumber(summary.totalMarginUsed, 0),
  };
  const useSpotBalance = (accountMode === 'unified' || accountMode === 'portfolio_margin') && spotCollateral;
  const previousBalance = normalizeStoredBalance(options.previousBalance);
  const balance = useSpotBalance
    ? {
        free: spotCollateral.available,
        total: spotCollateral.total,
        used: spotCollateral.hold,
      }
    : (accountMode === 'unified' || accountMode === 'portfolio_margin') && previousBalance && options.previousBalanceSource === 'spotClearinghouseState'
      ? previousBalance
      : standardBalance;
  const collateral = useSpotBalance
    ? spotCollateral
    : normalizeStoredCollateral(options.previousCollateral) || {
        token: 'USDC',
        total: balance.total,
        hold: balance.used,
        available: balance.free,
        source: 'clearinghouseState',
      };
  const balanceSource = useSpotBalance
    ? 'spotClearinghouseState'
    : (accountMode === 'unified' || accountMode === 'portfolio_margin') && previousBalance && options.previousBalanceSource === 'spotClearinghouseState'
      ? 'spotClearinghouseState'
      : 'clearinghouseState';
  const positions = (Array.isArray(clearinghouse.assetPositions) ? clearinghouse.assetPositions : [])
    .map((entry) => normalizePosition(entry, rawMids))
    .filter(Boolean);
  const openOrders = (Array.isArray(rawOrders) ? rawOrders : []).map(normalizeOpenOrder).filter(Boolean);
  const accountStateRevision = revisionDigest({
    accountMode,
    balanceSource,
    collateral: collateral ? { token: collateral.token, source: collateral.source } : null,
    positions: positions.map((position) => ({
      symbol: position.symbol,
      side: position.side,
      contracts: position.contracts,
      entryPrice: position.entryPrice,
      leverage: position.leverage,
    })),
    openOrders: openOrders.map(snapshotOrder),
  });
  return { accountMode, balanceSource, accountStateRevision, collateral, balance, positions, openOrders, symbolPrices: mapSymbolPrices(rawMids) };
}

function normalizeSpotCollateral(spotState) {
  const balances = Array.isArray(spotState?.balances) ? spotState.balances : [];
  const usdc = balances.find((balance) => String(balance?.coin || '').toUpperCase() === 'USDC' || Number(balance?.token) === 0);
  if (!usdc) return null;
  const total = finiteNumber(usdc.total, NaN);
  const hold = finiteNumber(usdc.hold, 0);
  if (!Number.isFinite(total)) return null;
  return {
    token: 'USDC',
    total,
    hold,
    available: Math.max(0, total - Math.max(0, hold)),
    source: 'spotClearinghouseState',
  };
}

function normalizePosition(entry, rawMids) {
  const position = entry?.position || entry;
  const coin = String(position?.coin || '').trim().toUpperCase();
  const size = finiteNumber(position?.szi, NaN);
  const entryPrice = finiteNumber(position?.entryPx, NaN);
  if (!coin || !Number.isFinite(size) || size === 0 || !(entryPrice > 0)) return null;
  const markPrice = finiteNumber(rawMids?.[coin], entryPrice);
  const marginUsed = finiteNumber(position?.marginUsed, 0);
  const unrealizedPnl = finiteNumber(position?.unrealizedPnl, 0);
  return {
    info: entry,
    symbol: `${coin}/USDC:USDC`,
    side: size < 0 ? 'short' : 'long',
    contracts: Math.abs(size),
    contractSize: 1,
    entryPrice,
    markPrice,
    notional: finiteNumber(position?.positionValue, Math.abs(size) * markPrice),
    leverage: finiteNumber(position?.leverage?.value, null),
    collateral: marginUsed,
    initialMargin: marginUsed,
    unrealizedPnl,
    liquidationPrice: finiteNumber(position?.liquidationPx, null),
    marginMode: String(position?.leverage?.type || ''),
    isolated: position?.leverage?.type === 'isolated',
    percentage: marginUsed > 0 ? unrealizedPnl / marginUsed * 100 : 0,
  };
}

function normalizeOpenOrder(order) {
  const coin = String(order?.coin || '').trim().toUpperCase();
  const id = order?.oid;
  if (!coin || id === undefined || id === null) return null;
  const timestamp = finiteNumber(order?.timestamp, 0);
  const type = String(order?.orderType || (order?.triggerPx && Number(order.triggerPx) > 0 ? 'trigger' : 'limit')).toLowerCase();
  const side = String(order?.side || '').toUpperCase() === 'B' ? 'buy' : 'sell';
  const price = finiteNumber(order?.limitPx, null);
  const amount = finiteNumber(order?.sz ?? order?.origSz, 0);
  return {
    info: order,
    id: String(id),
    timestamp,
    datetime: timestamp > 0 ? new Date(timestamp).toISOString() : null,
    symbol: `${coin}/USDC:USDC`,
    type,
    reduceOnly: order?.reduceOnly === true,
    side,
    price,
    triggerPrice: finiteNumber(order?.triggerPx, 0),
    amount,
    cost: price && amount ? price * amount : 0,
    filled: 0,
    remaining: amount,
    status: 'open',
    stopPrice: finiteNumber(order?.triggerPx, null),
    isTpSlOrder: /take profit|stop/i.test(type),
    isTP: /take profit/i.test(type),
  };
}

function normalizeFill(fill) {
  const coin = String(fill?.coin || '').trim().toUpperCase();
  const timestamp = finiteNumber(fill?.time, 0);
  if (!coin || !timestamp) return null;
  const price = finiteNumber(fill?.px, 0);
  const amount = finiteNumber(fill?.sz, 0);
  return {
    id: `${String(fill?.oid ?? '')}:${String(fill?.tid ?? '')}:${timestamp}`,
    order: String(fill?.oid ?? ''),
    timestamp,
    datetime: new Date(timestamp).toISOString(),
    symbol: `${coin}/USDC:USDC`,
    side: String(fill?.side || '').toUpperCase() === 'B' ? 'buy' : 'sell',
    price,
    amount,
    cost: price * amount,
    fee: { cost: finiteNumber(fill?.fee, 0), currency: String(fill?.feeToken || 'USDC') },
    realizedPnl: finiteNumber(fill?.closedPnl, 0),
    profitInPercent: 0,
    info: fill,
  };
}

function normalizeHistoricalOrder(entry) {
  const order = normalizeOpenOrder(entry?.order || entry);
  return order ? { ...order, status: String(entry?.status || 'unknown').toLowerCase(), statusTimestamp: finiteNumber(entry?.statusTimestamp, null), info: entry } : null;
}

function sanitizeMids(value) {
  const result = Object.create(null);
  for (const [coin, price] of Object.entries(value || {})) {
    if (!/^[A-Za-z0-9@._:-]{1,80}$/.test(coin)) continue;
    const number = Number(price);
    if (Number.isFinite(number) && number > 0) result[coin] = number;
  }
  return result;
}

function mapSymbolPrices(rawMids) {
  return Object.fromEntries(Object.entries(rawMids || {}).filter(([coin]) => !coin.includes('@')).map(([coin, price]) => [coin, finiteNumber(price, 0)]));
}

function normalizeStoredBalance(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    total: finiteNumber(value.total, null),
    free: finiteNumber(value.free, null),
    used: finiteNumber(value.used, null),
  };
}

function normalizeStoredCollateral(value) {
  if (!value || typeof value !== 'object') return null;
  const token = String(value.token || 'USDC').toUpperCase();
  return {
    token: token === 'USDC' ? 'USDC' : token.slice(0, 24),
    total: finiteNumber(value.total, null),
    hold: finiteNumber(value.hold, null),
    available: finiteNumber(value.available, null),
    source: normalizeStoredBalanceSource(value.source),
  };
}

function normalizeOrderStatus(value) {
  if (!value || typeof value !== 'object' || value.unavailable) {
    return value?.unavailable ? { status: 'unavailable', message: publicError(value.message) } : null;
  }
  const envelopeStatus = String(value.status || '').trim();
  const row = value.order?.order || value.order || value;
  const detailStatus = String(value.order?.status || row.status || value.orderStatus || '').trim();
  const status = detailStatus || envelopeStatus;
  const oid = row.oid ?? row.id ?? value.oid ?? null;
  return {
    id: oid === null || oid === undefined ? null : String(oid),
    status: status || 'unknown',
    rawStatus: envelopeStatus || status || null,
  };
}

function matchesOrderReadback(row, { oid, symbol, submittedAtMs } = {}) {
  if (!row) return false;
  if (symbol && row.symbol !== symbol) return false;
  if (oid) {
    const ids = [row.id, row.order, row.info?.oid, row.info?.cloid].map((value) => String(value ?? ''));
    if (ids.includes(String(oid))) return true;
    if (submittedAtMs) return false;
  }
  if (submittedAtMs && Number(row.timestamp) >= submittedAtMs - 5_000) return true;
  return !oid && !!symbol;
}

function snapshotFill(fill) {
  return {
    id: String(fill?.id || ''),
    order: String(fill?.order || ''),
    symbol: String(fill?.symbol || ''),
    side: fill?.side === 'sell' ? 'sell' : 'buy',
    price: finiteNumber(fill?.price, 0),
    amount: finiteNumber(fill?.amount, 0),
    cost: finiteNumber(fill?.cost, 0),
    timestamp: finiteNumber(fill?.timestamp, 0),
    datetime: fill?.datetime || null,
  };
}

function revisionDigest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}

function sanitizeJob(job) {
  return {
    id: job?.id,
    symbol: job?.symbol,
    status: job?.status,
    amount: job?.amount,
    leverage: job?.leverage,
    isLimitOrder: job?.isLimitOrder === true,
    lastClosedType: job?.lastClosedType,
    updatedAt: job?.updatedAt,
  };
}

function normalizeSymbol(value) {
  const symbol = String(value || '').trim().toUpperCase();
  if (!/^[A-Z0-9._-]{1,24}\/USDC:USDC$/.test(symbol)) throw nativeError('AI_TRADER_SYMBOL_INVALID', 'Invalid Hyperliquid symbol.', 400);
  return symbol;
}

function normalizeSymbolList(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) {
    throw nativeError('AI_TRADER_SYMBOLS_INVALID', 'Choose between 1 and 8 symbols.', 400);
  }
  const symbols = value.map(normalizeSymbol);
  if (new Set(symbols).size !== symbols.length) {
    throw nativeError('AI_TRADER_SYMBOLS_INVALID', 'The symbol list contains duplicates.', 400);
  }
  return symbols;
}

function bestBookPrice(levels, side) {
  if (!Array.isArray(levels)) return null;
  const prices = levels.map((level) => finiteNumber(level?.px, NaN)).filter((price) => price > 0);
  if (!prices.length) return null;
  return side === 'bid' ? Math.max(...prices) : Math.min(...prices);
}

function snapshotPosition(position) {
  return {
    symbol: String(position?.symbol || ''),
    side: position?.side === 'short' ? 'short' : 'long',
    contracts: finiteNumber(position?.contracts, 0),
    entryPrice: finiteNumber(position?.entryPrice, 0),
    markPrice: finiteNumber(position?.markPrice, 0),
    unrealizedPnl: finiteNumber(position?.unrealizedPnl, 0),
    leverage: finiteNumber(position?.leverage, null),
  };
}

function snapshotOrder(order) {
  return {
    id: String(order?.id || ''),
    symbol: String(order?.symbol || ''),
    side: order?.side === 'sell' ? 'sell' : 'buy',
    type: String(order?.type || 'unknown'),
    amount: finiteNumber(order?.amount, 0),
    price: finiteNumber(order?.price, null),
    reduceOnly: order?.reduceOnly === true,
    status: String(order?.status || 'unknown'),
  };
}

function snapshotMonitorPosition(position) {
  return {
    symbol: String(position?.symbol || '').slice(0, 80),
    side: position?.side === 'short' ? 'short' : 'long',
    contracts: finiteNumber(position?.contracts, 0),
    entryPrice: finiteNumber(position?.entryPrice, null),
    markPrice: finiteNumber(position?.markPrice, null),
    notional: finiteNumber(position?.notional, null),
    leverage: finiteNumber(position?.leverage, null),
    collateral: finiteNumber(position?.collateral, null),
    unrealizedPnl: finiteNumber(position?.unrealizedPnl, 0),
    percentage: finiteNumber(position?.percentage, null),
    liquidationPrice: finiteNumber(position?.liquidationPrice, null),
    marginMode: String(position?.marginMode || '').slice(0, 32) || null,
    isolated: position?.isolated === true,
  };
}

function snapshotMonitorOrder(order) {
  return {
    id: String(order?.id || '').slice(0, 120),
    symbol: String(order?.symbol || '').slice(0, 80),
    side: order?.side === 'sell' ? 'sell' : 'buy',
    type: String(order?.type || 'unknown').slice(0, 40),
    price: finiteNumber(order?.price, null),
    amount: finiteNumber(order?.amount, 0),
    filled: finiteNumber(order?.filled, 0),
    reduceOnly: order?.reduceOnly === true,
    timestamp: isoTimestamp(order?.timestamp),
  };
}

function snapshotMonitorFill(fill) {
  const id = String(fill?.id || '').slice(0, 160);
  const symbol = String(fill?.symbol || '').slice(0, 80);
  const timestamp = isoTimestamp(fill?.timestamp || fill?.datetime);
  if (!id || !symbol || !timestamp) return null;
  const fee = finiteNumber(fill?.fee?.cost, 0);
  const realizedPnl = finiteNumber(fill?.realizedPnl, 0);
  return {
    id,
    symbol,
    side: fill?.side === 'sell' ? 'sell' : 'buy',
    price: finiteNumber(fill?.price, null),
    amount: finiteNumber(fill?.amount, 0),
    fee,
    realizedPnl,
    netPnl: realizedPnl - fee,
    timestamp,
  };
}

function summarizeMonitorCoinStats(fills) {
  const statsBySymbol = new Map();
  for (const fill of fills) {
    const existing = statsBySymbol.get(fill.symbol) || {
      symbol: fill.symbol,
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
    };
    const netPnl = finiteNumber(fill.netPnl, 0);
    existing.trades += 1;
    if (netPnl > 0) existing.wins += 1;
    if (netPnl < 0) existing.losses += 1;
    existing.netPnl += netPnl;
    statsBySymbol.set(fill.symbol, existing);
  }
  return [...statsBySymbol.values()].sort((left, right) => right.trades - left.trades || right.netPnl - left.netPnl || left.symbol.localeCompare(right.symbol));
}

function monitorFreshness({ configured, lastRefreshedAt, lastSocketMessageAt, now }) {
  if (!configured) return 'not_connected';
  const timestamps = [lastRefreshedAt, lastSocketMessageAt]
    .map((value) => Date.parse(String(value || '')))
    .filter(Number.isFinite);
  if (!timestamps.length) return 'starting';
  const latest = Math.max(...timestamps);
  return now - latest <= SOCKET_REFRESH_INTERVAL_MS ? 'live' : 'stale';
}

function maskAddress(value) {
  const address = String(value || '');
  return /^0x[0-9a-fA-F]{40}$/.test(address) ? `${address.slice(0, 6)}…${address.slice(-4)}` : null;
}

function normalizeMonitorSocketPhase(value) {
  return ['connected', 'connecting', 'reconnecting', 'stopped', 'disposed', 'unavailable'].includes(String(value))
    ? String(value)
    : 'stopped';
}

function isoTimestamp(value) {
  const timestamp = typeof value === 'number' ? value : Date.parse(String(value || ''));
  return Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp).toISOString() : null;
}

function latestIsoTimestamp(...values) {
  const timestamps = values
    .map((value) => isoTimestamp(value))
    .filter(Boolean)
    .map((value) => Date.parse(value));
  return timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function assertRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw nativeError('AI_TRADER_EXCHANGE_RESPONSE_INVALID', `${label} is invalid.`, 502);
}

function publicError(error) {
  return String(error?.message || error || 'AI Trader native runtime failed')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);
}

function nativeError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status, operationId: randomUUID() });
}

module.exports = {
  createAiTraderNativeRuntime,
  __testUtils: {
    HYPERLIQUID_ENDPOINTS,
    normalizeAccountState,
    normalizeFill,
    normalizeHistoricalOrder,
    normalizeOpenOrder,
    normalizePosition,
    normalizeSymbolList,
    publicError,
    sanitizeMids,
  },
};

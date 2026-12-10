import { createHash } from 'crypto';
import { AiTraderInferenceError } from './errors';
import type {
  HyperliquidAnalysisSnapshot,
  HyperliquidDecision,
  HyperliquidDecisionBatch,
  HyperliquidInferenceAttachment,
  HyperliquidInferenceRequest,
} from './types';

const SYMBOL_RE = /^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/;
export const MAX_AI_TRADER_INPUT_BYTES = 12 * 1024 * 1024;
export const MAX_AI_TRADER_IMAGE_BYTES = 2 * 1024 * 1024;

const holdDecisionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['symbol', 'action', 'confidence', 'rationale'],
  properties: {
    symbol: { type: 'string', pattern: SYMBOL_RE.source },
    action: { type: 'string', const: 'hold' },
    confidence: { type: 'integer', minimum: 0, maximum: 100 },
    rationale: { type: 'string', minLength: 1, maxLength: 800 },
  },
};

const tradeDecisionSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'symbol', 'action', 'confidence', 'requestedNotionalPct', 'requestedLeverage',
    'orderType', 'limitPrice', 'stopLossPrice', 'takeProfitPrice', 'rationale',
  ],
  properties: {
    symbol: { type: 'string', pattern: SYMBOL_RE.source },
    action: { enum: ['open_long', 'open_short'] },
    confidence: { type: 'integer', minimum: 0, maximum: 100 },
    requestedNotionalPct: { type: 'number', exclusiveMinimum: 0, maximum: 100 },
    requestedLeverage: { type: 'integer', minimum: 1, maximum: 100 },
    orderType: { enum: ['market', 'limit'] },
    limitPrice: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }] },
    stopLossPrice: { type: 'number', exclusiveMinimum: 0 },
    takeProfitPrice: { type: 'number', exclusiveMinimum: 0 },
    rationale: { type: 'string', minLength: 1, maxLength: 800 },
  },
};

export const HYPERLIQUID_DECISION_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'requestId', 'snapshotId', 'decisions'],
  properties: {
    schemaVersion: { type: 'integer', const: 1 },
    requestId: { type: 'string', minLength: 1, maxLength: 100 },
    snapshotId: { type: 'string', minLength: 1, maxLength: 100 },
    decisions: {
      type: 'array',
      minItems: 1,
      maxItems: 8,
      items: { oneOf: [holdDecisionSchema, tradeDecisionSchema] },
    },
  },
} as const;

export const PROVIDER_TEST_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'nonce', 'status'],
  properties: {
    schemaVersion: { type: 'integer', const: 1 },
    nonce: { type: 'string' },
    status: { type: 'string', const: 'ok' },
  },
} as const;

export function validateProviderTestOutput(value: unknown, nonce: string): void {
  const row = requireRecord(value, 'Provider test output');
  requireExactKeys(row, ['schemaVersion', 'nonce', 'status'], 'Provider test output');
  if (row.schemaVersion !== 1 || row.nonce !== nonce || row.status !== 'ok') {
    throw new AiTraderInferenceError('invalid_output', 'Provider test output did not match the request nonce and schema.');
  }
}

export function validateInferenceRequest(value: unknown): HyperliquidInferenceRequest {
  const request = requireRecord(value, 'Inference request');
  requireExactKeys(request, ['requestId', 'snapshot', 'attachments'], 'Inference request');
  const requestId = requireShortString(request.requestId, 'requestId', 100);
  const snapshot = validateSnapshot(request.snapshot);
  const attachments = validateAttachments(request.attachments, snapshot);
  const serializedBytes = Buffer.byteLength(JSON.stringify({ requestId, snapshot }))
    + attachments.reduce((sum, item) => sum + Math.ceil(item.data.length * 0.75), 0);
  if (serializedBytes > MAX_AI_TRADER_INPUT_BYTES) {
    throw new AiTraderInferenceError('input_too_large', 'The selected coin batch and chart images exceed the inference input limit.');
  }
  return { requestId, snapshot, attachments };
}

export function validateSnapshot(value: unknown): HyperliquidAnalysisSnapshot {
  const row = requireRecord(value, 'Hyperliquid snapshot');
  requireExactKeys(row, [
    'schemaVersion', 'snapshotId', 'venue', 'network', 'accountAddress', 'vaultAddress',
    'collectedAt', 'expiresAt', 'symbols', 'markets', 'account', 'policy', 'charts', 'ohlcvContexts',
  ], 'Hyperliquid snapshot');
  if (row.schemaVersion !== 1 || row.venue !== 'hyperliquid') throw invalid('Unsupported Hyperliquid snapshot schema.');
  if (row.network !== 'mainnet' && row.network !== 'testnet') throw invalid('Invalid Hyperliquid network.');
  const collectedAt = requireIso(row.collectedAt, 'collectedAt');
  const expiresAt = requireIso(row.expiresAt, 'expiresAt');
  const collectedMs = Date.parse(collectedAt);
  const expiresMs = Date.parse(expiresAt);
  if (collectedMs > Date.now() + 5_000 || Date.now() - collectedMs > 30_000) throw new AiTraderInferenceError('invalid_output', 'The Hyperliquid snapshot is stale.');
  if (Date.parse(expiresAt) <= Date.now()) throw new AiTraderInferenceError('invalid_output', 'The Hyperliquid snapshot is stale.');
  if (expiresMs <= collectedMs || expiresMs - collectedMs > 31_000) throw invalid('Snapshot expiry must follow collection time within the freshness budget.');
  const symbols = validateSymbols(row.symbols);
  if (!Array.isArray(row.markets) || row.markets.length !== symbols.length) throw invalid('Snapshot must contain one market row per symbol.');
  const markets = row.markets.map((market, index) => {
    const item = requireRecord(market, 'Market row');
    requireExactKeys(item, [
      'symbol', 'markPrice', 'referencePrice', 'bid', 'ask', 'spreadBps', 'fundingRate',
      'openInterest', 'volume24h', 'change24hPct', 'priceUpdatedAt',
    ], 'Market row');
    if (item.symbol !== symbols[index]) throw invalid('Market rows must match symbol order.');
    const markPrice = positiveNumber(item.markPrice, 'markPrice');
    const priceUpdatedAt = requireIso(item.priceUpdatedAt, 'priceUpdatedAt');
    const priceAge = collectedMs - Date.parse(priceUpdatedAt);
    if (priceAge < -5_000 || priceAge > 30_000) throw invalid('Market price timestamp is outside the snapshot freshness budget.');
    return {
      symbol: item.symbol as string,
      markPrice,
      referencePrice: nullablePositiveNumber(item.referencePrice),
      bid: nullablePositiveNumber(item.bid),
      ask: nullablePositiveNumber(item.ask),
      spreadBps: nullableNonnegativeNumber(item.spreadBps),
      fundingRate: nullableNumber(item.fundingRate),
      openInterest: nullableNonnegativeNumber(item.openInterest),
      volume24h: nullableNonnegativeNumber(item.volume24h),
      change24hPct: nullableNumber(item.change24hPct),
      priceUpdatedAt,
    };
  });
  const account = validateAccount(row.account);
  const policy = validatePolicy(row.policy);
  const charts = Array.isArray(row.charts) ? row.charts.map((chart) => {
    const item = requireRecord(chart, 'Chart reference');
    requireExactKeys(item, ['id', 'symbol', 'mimeType', 'capturedAt', 'width', 'height', 'byteLength', 'sha256'], 'Chart reference');
    if (!symbols.includes(String(item.symbol)) || item.mimeType !== 'image/jpeg') throw invalid('Invalid chart reference.');
    const capturedAt = requireIso(item.capturedAt, 'chart.capturedAt');
    const chartAge = collectedMs - Date.parse(capturedAt);
    if (chartAge < -30_000 || chartAge > 5 * 60_000) throw invalid('Chart timestamp is outside the allowed capture budget.');
    return {
      id: requireShortString(item.id, 'chart.id', 100),
      symbol: String(item.symbol),
      mimeType: 'image/jpeg' as const,
      capturedAt,
      width: boundedInteger(item.width, 0, 16_384, 'chart.width'),
      height: boundedInteger(item.height, 0, 16_384, 'chart.height'),
      byteLength: boundedInteger(item.byteLength, 1, MAX_AI_TRADER_IMAGE_BYTES, 'chart.byteLength'),
      sha256: requirePatternString(item.sha256, /^[a-f0-9]{64}$/, 'chart.sha256'),
    };
  }) : (() => { throw invalid('charts must be an array.'); })();
  const ohlcvContexts = Array.isArray(row.ohlcvContexts) ? row.ohlcvContexts.map((context, index) => {
    const item = requireRecord(context, 'OHLCV context');
    requireExactKeys(item, ['id', 'symbol', 'timeframe', 'capturedAt', 'barCount', 'totalAvailable', 'source', 'bars'], 'OHLCV context');
    if (item.symbol !== symbols[index]) throw invalid('OHLCV contexts must match symbol order.');
    const capturedAt = requireIso(item.capturedAt, 'ohlcv.capturedAt');
    const contextAge = collectedMs - Date.parse(capturedAt);
    if (contextAge < -30_000 || contextAge > 5 * 60_000) throw invalid('OHLCV timestamp is outside the allowed capture budget.');
    const timeframe = item.timeframe === null ? null : requireShortString(item.timeframe, 'ohlcv.timeframe', 20);
    const barCount = boundedInteger(item.barCount, 1, 500, 'ohlcv.barCount');
    if (!Array.isArray(item.bars) || item.bars.length !== barCount) throw invalid('OHLCV context must contain one bar array per reported bar.');
    const bars = item.bars.map((bar, barIndex) => {
      const barItem = requireRecord(bar, `OHLCV bar ${barIndex + 1}`);
      requireExactKeys(barItem, ['time', 'open', 'high', 'low', 'close', 'volume'], 'OHLCV bar');
      return {
        time: finiteNumber(barItem.time, 'ohlcv.time'),
        open: positiveNumber(barItem.open, 'ohlcv.open'),
        high: positiveNumber(barItem.high, 'ohlcv.high'),
        low: positiveNumber(barItem.low, 'ohlcv.low'),
        close: positiveNumber(barItem.close, 'ohlcv.close'),
        volume: nonnegativeNumber(barItem.volume, 'ohlcv.volume'),
      };
    });
    const totalAvailable = item.totalAvailable === null
      ? null
      : boundedInteger(item.totalAvailable, barCount, Number.MAX_SAFE_INTEGER, 'ohlcv.totalAvailable');
    return {
      id: requireShortString(item.id, 'ohlcv.id', 100),
      symbol: String(item.symbol),
      timeframe,
      capturedAt,
      barCount,
      totalAvailable,
      source: (() => {
        const source = requireShortString(item.source, 'ohlcv.source', 100);
        if (source !== 'hyperliquid' && source !== 'tradingview-mcp') {
          throw invalid('OHLCV context source must be hyperliquid or tradingview-mcp.');
        }
        return source as 'hyperliquid' | 'tradingview-mcp';
      })(),
      bars,
    };
  }) : (() => { throw invalid('ohlcvContexts must be an array.'); })();
  if (charts.length !== 0 && charts.length !== symbols.length) throw invalid('Chart references must either be empty or match symbol order.');
  if (ohlcvContexts.length !== 0 && ohlcvContexts.length !== symbols.length) throw invalid('OHLCV contexts must either be empty or match symbol order.');
  return {
    schemaVersion: 1,
    snapshotId: requireShortString(row.snapshotId, 'snapshotId', 100),
    venue: 'hyperliquid',
    network: row.network,
    accountAddress: requirePatternString(row.accountAddress, /^0x[0-9a-fA-F]{40}$/, 'accountAddress'),
    vaultAddress: row.vaultAddress === null ? null : requirePatternString(row.vaultAddress, /^0x[0-9a-fA-F]{40}$/, 'vaultAddress'),
    collectedAt,
    expiresAt,
    symbols,
    markets,
    account,
    policy,
    charts,
    ohlcvContexts,
  };
}

export function validateDecisionBatch(
  value: unknown,
  request: HyperliquidInferenceRequest,
): HyperliquidDecisionBatch {
  const row = requireRecord(value, 'Decision batch');
  requireExactKeys(row, ['schemaVersion', 'requestId', 'snapshotId', 'decisions'], 'Decision batch');
  if (row.schemaVersion !== 1 || row.requestId !== request.requestId || row.snapshotId !== request.snapshot.snapshotId) {
    throw invalid('Decision result does not match the inference request.');
  }
  if (!Array.isArray(row.decisions) || row.decisions.length !== request.snapshot.symbols.length) {
    throw invalid('Decision result must contain exactly one row per requested symbol.');
  }
  const decisions = row.decisions.map((value, index) => validateDecision(value, request.snapshot.symbols[index]));
  return { schemaVersion: 1, requestId: request.requestId, snapshotId: request.snapshot.snapshotId, decisions };
}

function validateDecision(value: unknown, expectedSymbol: string): HyperliquidDecision {
  const row = requireRecord(value, 'Decision');
  if (row.symbol !== expectedSymbol) throw invalid('Decision symbols must match the requested order.');
  const confidence = boundedInteger(row.confidence, 0, 100, 'confidence');
  const rationale = requireShortString(row.rationale, 'rationale', 800);
  if (row.action === 'hold') {
    requireExactKeys(row, ['symbol', 'action', 'confidence', 'rationale'], 'HOLD decision');
    return { symbol: expectedSymbol, action: 'hold', confidence, rationale };
  }
  requireExactKeys(row, [
    'symbol', 'action', 'confidence', 'requestedNotionalPct', 'requestedLeverage', 'orderType',
    'limitPrice', 'stopLossPrice', 'takeProfitPrice', 'rationale',
  ], 'Trade decision');
  if (row.action !== 'open_long' && row.action !== 'open_short') throw invalid('Unsupported trade action.');
  if (row.orderType !== 'market' && row.orderType !== 'limit') throw invalid('Unsupported order type.');
  const limitPrice = row.limitPrice === null ? null : positiveNumber(row.limitPrice, 'limitPrice');
  if (row.orderType === 'market' && limitPrice !== null) throw invalid('Market decisions require a null limit price.');
  if (row.orderType === 'limit' && limitPrice === null) throw invalid('Limit decisions require a positive limit price.');
  return {
    symbol: expectedSymbol,
    action: row.action,
    confidence,
    requestedNotionalPct: boundedNumber(row.requestedNotionalPct, Number.EPSILON, 100, 'requestedNotionalPct'),
    requestedLeverage: boundedInteger(row.requestedLeverage, 1, 100, 'requestedLeverage'),
    orderType: row.orderType,
    limitPrice,
    stopLossPrice: positiveNumber(row.stopLossPrice, 'stopLossPrice'),
    takeProfitPrice: positiveNumber(row.takeProfitPrice, 'takeProfitPrice'),
    rationale,
  };
}

function validateSymbols(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) throw invalid('Choose between 1 and 8 symbols.');
  const symbols = value.map((item) => requirePatternString(item, SYMBOL_RE, 'symbol'));
  if (new Set(symbols).size !== symbols.length) throw invalid('Symbols must be unique.');
  return symbols;
}

function validateAttachments(value: unknown, snapshot: HyperliquidAnalysisSnapshot): HyperliquidInferenceAttachment[] {
  if (!Array.isArray(value)) throw invalid('attachments must be an array.');
  if (value.length !== snapshot.charts.length) throw invalid('Every chart reference requires exactly one attachment.');
  const chartById = new Map(snapshot.charts.map((chart) => [chart.id, chart]));
  const seen = new Set<string>();
  return value.map((attachment) => {
    const row = requireRecord(attachment, 'Attachment');
    requireExactKeys(row, ['id', 'symbol', 'mimeType', 'data'], 'Attachment');
    const id = requireShortString(row.id, 'attachment.id', 100);
    const chart = chartById.get(id);
    if (!chart || seen.has(id) || row.mimeType !== 'image/jpeg' || row.symbol !== chart.symbol) {
      throw invalid('Attachment does not match snapshot chart metadata.');
    }
    seen.add(id);
    const data = requireShortString(row.data, 'attachment.data', Math.ceil(MAX_AI_TRADER_IMAGE_BYTES * 4 / 3) + 4);
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
      throw invalid('Chart attachment data must be canonical base64.');
    }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length < 4 || bytes.length > MAX_AI_TRADER_IMAGE_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      throw invalid('Chart attachment must be a bounded JPEG image.');
    }
    if (bytes.length !== chart.byteLength || createHash('sha256').update(bytes).digest('hex') !== chart.sha256) {
      throw invalid('Chart attachment digest does not match its snapshot reference.');
    }
    return { id, symbol: String(row.symbol), mimeType: 'image/jpeg', data };
  });
}

function validateAccount(value: unknown): HyperliquidAnalysisSnapshot['account'] {
  const row = requireRecord(value, 'Account snapshot');
  requireExactKeys(row, ['accountMode', 'balanceSource', 'accountStateRevision', 'collateral', 'balance', 'positions', 'openOrders'], 'Account snapshot');
  if (!['standard', 'unified', 'portfolio_margin', 'unknown'].includes(String(row.accountMode))) throw invalid('Invalid account mode.');
  if (!['clearinghouseState', 'spotClearinghouseState', 'unavailable'].includes(String(row.balanceSource))) throw invalid('Invalid balance source.');
  const collateral = row.collateral === null ? null : validateCollateral(row.collateral);
  const balance = requireRecord(row.balance, 'Balance');
  requireExactKeys(balance, ['total', 'free', 'used'], 'Balance');
  const positions = Array.isArray(row.positions) ? row.positions.map((value) => {
    const item = requireRecord(value, 'Position');
    requireExactKeys(item, ['symbol', 'side', 'contracts', 'entryPrice', 'markPrice', 'unrealizedPnl', 'leverage'], 'Position');
    if (item.side !== 'long' && item.side !== 'short') throw invalid('Invalid position side.');
    return {
      symbol: requirePatternString(item.symbol, SYMBOL_RE, 'position.symbol'),
      side: item.side as 'long' | 'short',
      contracts: nonnegativeNumber(item.contracts, 'position.contracts'),
      entryPrice: positiveNumber(item.entryPrice, 'position.entryPrice'),
      markPrice: positiveNumber(item.markPrice, 'position.markPrice'),
      unrealizedPnl: finiteNumber(item.unrealizedPnl, 'position.unrealizedPnl'),
      leverage: item.leverage === null ? null : nonnegativeNumber(item.leverage, 'position.leverage'),
    };
  }) : (() => { throw invalid('positions must be an array.'); })();
  const openOrders = Array.isArray(row.openOrders) ? row.openOrders.map((value) => {
    const item = requireRecord(value, 'Open order');
    requireExactKeys(item, ['id', 'symbol', 'side', 'type', 'amount', 'price', 'reduceOnly', 'status'], 'Open order');
    if (item.side !== 'buy' && item.side !== 'sell') throw invalid('Invalid order side.');
    return {
      id: requireShortString(item.id, 'order.id', 200),
      symbol: requirePatternString(item.symbol, SYMBOL_RE, 'order.symbol'),
      side: item.side as 'buy' | 'sell',
      type: requireShortString(item.type, 'order.type', 100),
      amount: nonnegativeNumber(item.amount, 'order.amount'),
      price: item.price === null ? null : nonnegativeNumber(item.price, 'order.price'),
      reduceOnly: item.reduceOnly === true,
      status: requireShortString(item.status, 'order.status', 100),
    };
  }) : (() => { throw invalid('openOrders must be an array.'); })();
  return {
    accountMode: row.accountMode as HyperliquidAnalysisSnapshot['account']['accountMode'],
    balanceSource: row.balanceSource as HyperliquidAnalysisSnapshot['account']['balanceSource'],
    accountStateRevision: requirePatternString(row.accountStateRevision, /^[a-f0-9]{16,64}$/, 'accountStateRevision'),
    collateral,
    balance: {
      total: nullableNonnegativeNumber(balance.total),
      free: nullableNonnegativeNumber(balance.free),
      used: nullableNonnegativeNumber(balance.used),
    },
    positions,
    openOrders,
  };
}

function validateCollateral(value: unknown): NonNullable<HyperliquidAnalysisSnapshot['account']['collateral']> {
  const row = requireRecord(value, 'Collateral snapshot');
  requireExactKeys(row, ['token', 'total', 'hold', 'available', 'source'], 'Collateral snapshot');
  if (!['clearinghouseState', 'spotClearinghouseState', 'unavailable'].includes(String(row.source))) throw invalid('Invalid collateral source.');
  return {
    token: requirePatternString(row.token, /^[A-Z0-9._-]{1,24}$/, 'collateral.token'),
    total: nullableNonnegativeNumber(row.total),
    hold: nullableNonnegativeNumber(row.hold),
    available: nullableNonnegativeNumber(row.available),
    source: row.source as NonNullable<HyperliquidAnalysisSnapshot['account']['collateral']>['source'],
  };
}

function validatePolicy(value: unknown): HyperliquidAnalysisSnapshot['policy'] {
  const row = requireRecord(value, 'Risk policy');
  requireExactKeys(row, [
    'allowedActions', 'minimumConfidence', 'maxLeverage', 'maxNotionalUsdPerSymbol',
    'maxTotalNotionalUsd', 'maxPositionPctOfFreeBalance', 'maxSlippageBps', 'orderType',
    'requireStopLoss', 'requireTakeProfit', 'executionMode', 'riskRevision',
  ], 'Risk policy');
  if (
    !Array.isArray(row.allowedActions)
    || row.allowedActions.length < 1
    || new Set(row.allowedActions).size !== row.allowedActions.length
    || !row.allowedActions.includes('hold')
    || row.allowedActions.some((action) => !['hold', 'open_long', 'open_short'].includes(String(action)))
  ) {
    throw invalid('Invalid allowed actions.');
  }
  if (row.orderType !== 'market' && row.orderType !== 'limit') throw invalid('Invalid policy order type.');
  if (row.executionMode !== 'analysis_only' && row.executionMode !== 'confirm_each_trade') throw invalid('Invalid execution mode.');
  if (row.requireStopLoss !== true || row.requireTakeProfit !== true) throw invalid('TP and SL are required.');
  return {
    allowedActions: row.allowedActions as HyperliquidAnalysisSnapshot['policy']['allowedActions'],
    minimumConfidence: boundedNumber(row.minimumConfidence, 0, 100, 'minimumConfidence'),
    maxLeverage: boundedNumber(row.maxLeverage, 1, 100, 'maxLeverage'),
    maxNotionalUsdPerSymbol: positiveNumber(row.maxNotionalUsdPerSymbol, 'maxNotionalUsdPerSymbol'),
    maxTotalNotionalUsd: positiveNumber(row.maxTotalNotionalUsd, 'maxTotalNotionalUsd'),
    maxPositionPctOfFreeBalance: boundedNumber(row.maxPositionPctOfFreeBalance, Number.EPSILON, 100, 'maxPositionPctOfFreeBalance'),
    maxSlippageBps: boundedNumber(row.maxSlippageBps, 0, 10_000, 'maxSlippageBps'),
    orderType: row.orderType,
    requireStopLoss: true,
    requireTakeProfit: true,
    executionMode: row.executionMode,
    riskRevision: requireShortString(row.riskRevision, 'riskRevision', 100),
  };
}

function invalid(message: string): AiTraderInferenceError {
  return new AiTraderInferenceError('invalid_output', message);
}
function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function requireExactKeys(row: Record<string, unknown>, keys: string[], label: string): void {
  const allowed = new Set(keys);
  if (keys.some((key) => !(key in row)) || Object.keys(row).some((key) => !allowed.has(key))) {
    throw invalid(`${label} has missing or unsupported fields.`);
  }
}
function requireShortString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw invalid(`${label} must be a non-empty bounded string.`);
  return value.trim();
}
function requirePatternString(value: unknown, pattern: RegExp, label: string): string {
  const text = requireShortString(value, label, 200);
  if (!pattern.test(text)) throw invalid(`Invalid ${label}.`);
  return text;
}
function requireIso(value: unknown, label: string): string {
  const text = requireShortString(value, label, 100);
  if (!Number.isFinite(Date.parse(text))) throw invalid(`${label} must be an ISO timestamp.`);
  return new Date(text).toISOString();
}
function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(`${label} must be finite.`);
  return value;
}
function positiveNumber(value: unknown, label: string): number {
  const number = finiteNumber(value, label);
  if (!(number > 0)) throw invalid(`${label} must be positive.`);
  return number;
}
function nonnegativeNumber(value: unknown, label: string): number {
  const number = finiteNumber(value, label);
  if (number < 0) throw invalid(`${label} must be non-negative.`);
  return number;
}
function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : finiteNumber(value, 'numeric field');
}
function nullablePositiveNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : positiveNumber(value, 'numeric field');
}
function nullableNonnegativeNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : nonnegativeNumber(value, 'numeric field');
}
function boundedNumber(value: unknown, min: number, max: number, label: string): number {
  const number = finiteNumber(value, label);
  if (number < min || number > max) throw invalid(`${label} is outside its allowed range.`);
  return number;
}
function boundedInteger(value: unknown, min: number, max: number, label: string): number {
  const number = boundedNumber(value, min, max, label);
  if (!Number.isInteger(number)) throw invalid(`${label} must be an integer.`);
  return number;
}

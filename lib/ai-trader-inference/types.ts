import type { AgentModelOption } from '@/lib/agent-config';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';

export const AI_TRADER_PROVIDER_KINDS = [
  'claude',
  'codex',
  'antigravity',
  'grok',
] as const satisfies readonly EngineKind[];

export type AiTraderProviderState =
  | 'ready'
  | 'missing'
  | 'signed_out'
  | 'timeout'
  | 'catalog_unavailable'
  | 'quota_exhausted'
  | 'needs_capability_fixture'
  | 'unsupported'
  | 'error';

export type AiTraderInferenceCapability = 'strict_one_shot' | 'unsupported';

export interface ProviderReadiness {
  provider: EngineKind;
  label: string;
  state: AiTraderProviderState;
  installed: boolean;
  authenticated: boolean;
  catalogState: 'live' | 'unavailable' | 'not_checked';
  inferenceCapability: AiTraderInferenceCapability;
  usable: boolean;
  modelCount: number | null;
  message: string | null;
  loginCommand: string | null;
  checkedAt: string;
  cacheExpiresAt: string;
  lastInferenceStatus: 'untested' | 'ok' | 'signed_out' | 'quota_exhausted' | 'timeout' | 'error';
  lastInferenceAt: string | null;
  version: string | null;
}

export interface StrictModelCatalog {
  provider: EngineKind;
  source: 'provider';
  models: AgentModelOption[];
  activeModel: string;
  activeReasoning: ReasoningLevel;
  fetchedAt: string;
  expiresAt: string;
}

export interface AiTraderInferenceSettings {
  inferenceSource: 'api_key' | 'cortex_cli';
  provider: EngineKind | null;
  modelByProvider: Partial<Record<EngineKind, string>>;
  reasoningByProvider: Partial<Record<EngineKind, ReasoningLevel>>;
  timeoutMs: number;
  includeCharts: boolean;
  includeOhlcv: boolean;
  ohlcvSource: 'hyperliquid' | 'tradingview_mcp';
  executionMode: 'analysis_only' | 'confirm_each_trade';
  providerDisclosureAcceptedAt: string | null;
  providerDisclosureVersion: number;
}

export interface AiTraderConfig extends AiTraderInferenceSettings {
  selectedModel: string | null;
  selectedReasoning: ReasoningLevel | null;
}

export interface ProviderTestResult {
  provider: EngineKind;
  model: string;
  status: 'ok' | 'signed_out' | 'quota_exhausted' | 'timeout' | 'tool_attempted' | 'error';
  latencyMs: number;
  testedAt: string;
  message: string;
}

export interface HyperliquidMarketSnapshot {
  symbol: string;
  markPrice: number;
  referencePrice: number | null;
  bid: number | null;
  ask: number | null;
  spreadBps: number | null;
  fundingRate: number | null;
  openInterest: number | null;
  volume24h: number | null;
  change24hPct: number | null;
  priceUpdatedAt: string;
}

export interface HyperliquidAccountSnapshot {
  accountMode: 'standard' | 'unified' | 'portfolio_margin' | 'unknown';
  balanceSource: 'clearinghouseState' | 'spotClearinghouseState' | 'unavailable';
  accountStateRevision: string;
  collateral: {
    token: string;
    total: number | null;
    hold: number | null;
    available: number | null;
    source: 'clearinghouseState' | 'spotClearinghouseState' | 'unavailable';
  } | null;
  balance: { total: number | null; free: number | null; used: number | null };
  positions: Array<{
    symbol: string;
    side: 'long' | 'short';
    contracts: number;
    entryPrice: number;
    markPrice: number;
    unrealizedPnl: number;
    leverage: number | null;
  }>;
  openOrders: Array<{
    id: string;
    symbol: string;
    side: 'buy' | 'sell';
    type: string;
    amount: number;
    price: number | null;
    reduceOnly: boolean;
    status: string;
  }>;
}

export interface HyperliquidPolicySnapshot {
  allowedActions: Array<'hold' | 'open_long' | 'open_short'>;
  minimumConfidence: number;
  maxLeverage: number;
  maxNotionalUsdPerSymbol: number;
  maxTotalNotionalUsd: number;
  maxPositionPctOfFreeBalance: number;
  maxSlippageBps: number;
  orderType: 'market' | 'limit';
  requireStopLoss: true;
  requireTakeProfit: true;
  executionMode: 'analysis_only' | 'confirm_each_trade';
  riskRevision: string;
}

export interface HyperliquidChartRef {
  id: string;
  symbol: string;
  mimeType: 'image/jpeg';
  capturedAt: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
}

export interface HyperliquidOhlcvBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface HyperliquidOhlcvContext {
  id: string;
  symbol: string;
  timeframe: string | null;
  capturedAt: string;
  barCount: number;
  totalAvailable: number | null;
  source: 'hyperliquid' | 'tradingview-mcp';
  bars: HyperliquidOhlcvBar[];
}

export interface HyperliquidAnalysisSnapshot {
  schemaVersion: 1;
  snapshotId: string;
  venue: 'hyperliquid';
  network: 'mainnet' | 'testnet';
  accountAddress: string;
  vaultAddress: string | null;
  collectedAt: string;
  expiresAt: string;
  symbols: string[];
  markets: HyperliquidMarketSnapshot[];
  account: HyperliquidAccountSnapshot;
  policy: HyperliquidPolicySnapshot;
  charts: HyperliquidChartRef[];
  ohlcvContexts: HyperliquidOhlcvContext[];
}

export interface HyperliquidInferenceAttachment {
  id: string;
  symbol: string;
  mimeType: 'image/jpeg';
  data: string;
}

export interface AiTraderStructuredAttachment {
  mimeType: 'image/jpeg' | 'image/png';
  data: string;
}

export interface HyperliquidInferenceRequest {
  requestId: string;
  snapshot: HyperliquidAnalysisSnapshot;
  attachments: HyperliquidInferenceAttachment[];
}

export type HyperliquidDecision =
  | { symbol: string; action: 'hold'; confidence: number; rationale: string }
  | {
      symbol: string;
      action: 'open_long' | 'open_short';
      confidence: number;
      requestedNotionalPct: number;
      requestedLeverage: number;
      orderType: 'market' | 'limit';
      limitPrice: number | null;
      stopLossPrice: number;
      takeProfitPrice: number;
      rationale: string;
    };

export interface HyperliquidDecisionBatch {
  schemaVersion: 1;
  requestId: string;
  snapshotId: string;
  decisions: HyperliquidDecision[];
}

export type AiTraderHoldCode =
  | 'provider_not_ready'
  | 'model_not_live'
  | 'provider_timeout'
  | 'provider_error'
  | 'quota_exhausted'
  | 'tool_attempted'
  | 'input_too_large'
  | 'invalid_output'
  | 'snapshot_invalid'
  | 'snapshot_stale'
  | 'risk_rejected'
  | 'cancelled';

export type AiTraderAnalysisResult =
  | {
      status: 'decision';
      analysisId: string;
      requestId: string;
      snapshotId: string;
      provider: EngineKind;
      model: string;
      decisions: HyperliquidDecision[];
      createdAt: string;
      expiresAt: string;
      latencyMs: number;
    }
  | {
      status: 'hold';
      analysisId: string;
      requestId: string;
      snapshotId: string | null;
      provider: EngineKind | null;
      model: string | null;
      code: AiTraderHoldCode;
      message: string;
      createdAt: string;
      retryable: boolean;
    };

export interface AiTraderInferenceProvider {
  readonly provider: EngineKind;
  readonly capability: AiTraderInferenceCapability;
  test(input: { model: string; nonce: string }, signal: AbortSignal): Promise<unknown>;
  analyzeHyperliquid(
    input: HyperliquidInferenceRequest & { model: string; reasoning: ReasoningLevel },
    signal: AbortSignal,
  ): Promise<unknown>;
}

export interface AiTraderInferenceAudit {
  requestId: string;
  snapshotId: string;
  provider: EngineKind;
  model: string;
  status: 'decision' | 'hold';
  holdCode?: AiTraderHoldCode;
  symbolCount: number;
  hadCharts: boolean;
  startedAt: string;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  forbiddenEvent?: string;
}

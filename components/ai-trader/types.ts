import type { AgentModelOption } from '@/lib/agent-config';
import type {
  AiTraderAnalysisResult,
  AiTraderConfig,
  ProviderReadiness,
  ProviderTestResult,
  StrictModelCatalog,
} from '@/lib/ai-trader-inference/types';

export type { AiTraderAnalysisResult, AiTraderConfig, ProviderReadiness, ProviderTestResult, StrictModelCatalog };

export interface HyperliquidConnectionStatus {
  venue: 'hyperliquid';
  phase: 'connected' | 'disconnected';
  configured: boolean;
  network: 'mainnet' | 'testnet';
  accountAddress: string | null;
  vaultAddress: string | null;
  signerFingerprint: string | null;
  accountMode: 'standard' | 'unified' | 'portfolio_margin' | 'unknown';
  balanceSource: 'clearinghouseState' | 'spotClearinghouseState' | 'unavailable';
  accountStateRevision: string | null;
  collateral: {
    token: string;
    total: number | null;
    hold: number | null;
    available: number | null;
    source: 'clearinghouseState' | 'spotClearinghouseState' | 'unavailable';
  } | null;
  balance: { total: number | null; free: number | null; used: number | null } | null;
  positionCount: number;
  openOrderCount: number;
  supportedPairCount: number;
  supportedPairs: string[];
  checkedAt: string | null;
  socket: {
    phase: string;
    native: boolean;
    message?: string | null;
    retryInMs?: number | null;
    connectedAt?: string | null;
    lastMessageAt?: string | null;
    refreshFailed?: boolean;
    refreshError?: string | null;
    refreshFailedAt?: string | null;
    [key: string]: unknown;
  };
  message: string | null;
  cancelled?: boolean;
}

export interface RiskPolicy {
  minimumConfidence: number;
  maxLeverage: number;
  maxNotionalUsdPerSymbol: number;
  maxTotalNotionalUsd: number;
  maxPositionPctOfFreeBalance: number;
  maxSlippageBps: number;
  orderType: 'market' | 'limit';
  riskRevision?: string;
}

export interface WorkerStatus {
  selectedSymbols: string[];
  supportedPairs: string[];
  riskPolicy: RiskPolicy | null;
  positions: unknown[];
  openOrders: unknown[];
  jobs: unknown[];
  lastError: string | null;
}

export interface AiTraderBootstrap {
  config: AiTraderConfig;
  providers: ProviderReadiness[];
  connection: HyperliquidConnectionStatus;
  worker: WorkerStatus;
  product: {
    installed: boolean;
    open: boolean;
    version: string;
    inferenceEnabled: boolean;
    executionEnabled: boolean;
    mainnetEnabled: boolean;
  };
}

export interface PreparedDecision {
  symbol: string;
  side: 'buy' | 'sell';
  amount: number;
  leverage: number;
  entryPrice: number;
  takeProfitPrice: number;
  stopLossPrice: number;
  confidence: number;
  rationale: string;
  requestedNotionalUsd: number;
  normalizedNotionalUsd: number;
}

export interface PreparedPlan {
  planToken: string;
  planDigest: string;
  expiresAt: string;
  network: 'mainnet' | 'testnet';
  accountAddress: string;
  decisions: PreparedDecision[];
  executeRequirement: 'EXECUTE_REAL_TRADES';
}

export interface TradeExecutionResult {
  state: 'acknowledged' | 'submission_unknown';
  planDigest: string;
  message?: string;
  submission?: { results?: Array<Record<string, unknown>> };
  readback?: WorkerStatus | Record<string, unknown>;
}

export interface AiTraderBridge {
  getBootstrap(): Promise<AiTraderBootstrap>;
  listProviders(options?: { force?: boolean }): Promise<ProviderReadiness[]>;
  listModels(provider: ProviderReadiness['provider'], options?: { force?: boolean }): Promise<StrictModelCatalog>;
  testProvider(provider: ProviderReadiness['provider'], model: string): Promise<ProviderTestResult>;
  updateConfig(patch: Record<string, unknown>): Promise<AiTraderConfig>;
  getHyperliquidStatus(): Promise<HyperliquidConnectionStatus>;
  connectHyperliquid(input: { accountAddress: string; privateKey: string; vaultAddress: string; network: 'mainnet' | 'testnet' }): Promise<HyperliquidConnectionStatus>;
  disconnectHyperliquid(): Promise<HyperliquidConnectionStatus>;
  setCoins(input: { symbols: string[]; openCharts: boolean }): Promise<{ selectedSymbols: string[]; chartsOpened: boolean }>;
  updateRiskPolicy(input: RiskPolicy): Promise<RiskPolicy>;
  analyze(input: { symbols: string[] }): Promise<AiTraderAnalysisResult>;
  prepare(input: { analysisId: string }): Promise<PreparedPlan>;
  execute(input: { planToken: string; acknowledgement: 'EXECUTE_REAL_TRADES' }): Promise<TradeExecutionResult>;
  stop(): Promise<{ stopped: boolean }>;
  onStatus(callback: (event: { kind: string; phase: string; message?: string }) => void): () => void;
}

export type ModelChoice = AgentModelOption;

declare global {
  interface Window {
    cortexAiTrader?: AiTraderBridge;
  }
}

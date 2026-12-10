export type UsageProvider = 'claude' | 'codex' | 'meta' | 'antigravity';

export interface UsageTokenBuckets {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface UsageEvent {
  provider: UsageProvider;
  model: string;
  timestamp: string;
  cwd: string;
  sessionId: string;
  tokens: UsageTokenBuckets;
  dedupKey?: string;
}

export interface UsageSessionTitle {
  sessionId: string;
  title: string;
}

export interface UsageQuotaWindow {
  usedPercent: number;
  windowMinutes: number;
  resetsAt: number;
}

export interface UsageQuotaSnapshot {
  provider: 'codex';
  timestamp: string;
  primary?: UsageQuotaWindow;
  secondary?: UsageQuotaWindow;
  planType?: string | null;
  limitName?: string | null;
  limitId?: string | null;
  additionalLimits?: UsageQuotaBucket[];
}

export interface UsageQuotaBucket {
  limitId: string;
  limitName?: string | null;
  timestamp: string;
  primary?: UsageQuotaWindow;
  secondary?: UsageQuotaWindow;
}

export interface UsageFileSummary {
  provider: UsageProvider;
  filePath: string;
  mtimeMs: number;
  size: number;
  parserVersion?: number;
  events: UsageEvent[];
  sessionTitles?: UsageSessionTitle[];
  quota?: UsageQuotaSnapshot;
  warnings?: string[];
}

export interface UsageScanIndex {
  scannedAt: string;
  files: Record<string, UsageFileSummary>;
}

export interface UsageScanProgress {
  pct: number;
  processed: number;
  total: number;
}

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface UsageTokensForApi extends UsageTokenBuckets {
  cacheWrite: number;
  total: number;
}

export interface UsageSeriesPoint {
  day: string;
  costUsd: number | null;
  unpricedTokens: number;
  tokens: UsageTokensForApi;
  providers: Array<{
    provider: UsageProvider;
    costUsd: number | null;
    unpricedTokens: number;
    tokens: UsageTokensForApi;
  }>;
}

export interface UsageSummarySeries {
  key: string;
  label: string;
  provider?: UsageProvider | 'mixed';
  points: UsageSeriesPoint[];
  costUsd: number | null;
  unpricedTokens: number;
  tokens: UsageTokensForApi;
}

export interface UsageSummaryRow {
  project: string;
  projectLabel: string;
  provider: UsageProvider;
  model: string;
  tokens: UsageTokensForApi;
  costUsd: number | null;
  unpricedTokens: number;
  sessions: number;
  percentOfTotal: number;
}

export interface UsageSummaryResponse {
  scanning?: UsageScanProgress;
  range: { from: string; to: string };
  totals: {
    costUsd: number | null;
    unpricedTokens: number;
    tokens: UsageTokensForApi;
    sessions: number;
    projects: number;
  };
  series: UsageSummarySeries[];
  rows: UsageSummaryRow[];
}

export interface UsageSessionRow {
  id: string;
  title: string | null;
  project: string;
  projectLabel: string;
  provider: UsageProvider;
  model: string;
  day: string;
  tokens: UsageTokensForApi;
  costUsd: number | null;
  unpricedTokens: number;
  events: number;
}

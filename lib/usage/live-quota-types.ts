import type { UsageQuotaBucket, UsageQuotaWindow } from './types';

export type LiveQuotaProvider = 'claude' | 'codex' | 'meta';

/** Provider-reported account limits only; never inferred from transcript tokens. */
export interface LiveQuotaSnapshot {
  asOf: string;
  primary?: UsageQuotaWindow;
  secondary?: UsageQuotaWindow;
  additionalLimits?: UsageQuotaBucket[];
}

export interface LiveQuotaResponse {
  provider: LiveQuotaProvider;
  quota: LiveQuotaSnapshot | null;
}

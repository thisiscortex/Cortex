import type { EngineKind } from '@/lib/engines/types';
import { beginAppInstallRecord } from '@/lib/self-debug/app-install';
import { currentAppRecord, featureStage, finishFeatureRecord, readFeatureRecord } from '@/lib/self-debug/feature-store';
import type { FeatureRecord } from '@/lib/self-debug/features';

export type AppMcpFailureCode = 'mcp_startup_failed' | 'mcp_runtime_failed';

export function recordAppMcpFailure(appId: string, provider: EngineKind, code: AppMcpFailureCode): FeatureRecord {
  const record = beginAppInstallRecord(appId, 'mcp-runtime');
  featureStage(record, 'health', { source: 'app_mcp', provider, code });
  finishFeatureRecord(record, 'failed', { source: 'app_mcp', provider, code });
  return record;
}

export function currentAppMcpFailure(appId: string, since: number): FeatureRecord | null {
  const record = currentAppRecord(appId);
  if (!record || record.state !== 'failed' || record.capturedAt < since
    || !record.timeline.some((stage) => stage.facts.source === 'app_mcp')) return null;
  return readFeatureRecord(record);
}

import { logInstallRejection } from '@/lib/install-log';
import { readAppInstallState } from '@/lib/appstore/state';
import { beginFeatureRecord, currentAppRecord, featureStage, finishFeatureRecord, setCurrentAppRecord } from './feature-store';
import { FEATURE_DIAGNOSTIC_HEADER, FEATURE_TARGET_HEADER, featureIdentity, featureJson, operationStage, type FeatureRecord } from './features';

export function appInstallReadback(appId: string): Record<string, unknown> {
  const state = readAppInstallState(appId);
  if (state.status === 'absent') return { source: 'manifest_receipt_unavailable' };
  return { installedStatus: state.status, installedVersion: state.version, packageTrust: state.packageTrust,
    manifestSha256: state.manifestSha256, archiveSha256: state.packageArchiveSha256, receiptCount: state.receiptPaths.length, code: state.lastError?.code };
}

export function beginAppInstallRecord(appId: string, action: string): FeatureRecord {
  const record = beginFeatureRecord({ feature: 'app-install', appId }, action);
  setCurrentAppRecord(record); return record;
}

export function appInstallProgress(record: FeatureRecord, progress: number, phase: string): void {
  featureStage(record, operationStage(phase), { progress });
}

export function appInstallErrorCode(value: unknown): string {
  const message = typeof value === 'string' ? value : '';
  const codes: Record<string, RegExp> = {
    dependency_missing: /not installed|not on.*PATH|missing.*dependenc/i,
    dependency_stopped: /docker.*not running|engine.*not running/i,
    service_busy: /service.*busy|active work|still running/i,
    integrity_rejected: /signature|checksum|sha.?256|hash.*mismatch|integrity/i,
    rollback_failed: /rollback|restor.*fail/i,
    download_failed: /download|fetch failed|network|ECONN|ENOTFOUND/i,
    operation_unverified: /timed? out|timeout|interrupted|unverified/i,
  };
  return Object.keys(codes).find(code => codes[code].test(message)) ?? 'operation_failed';
}

/** Observe JSON lifecycle responses without changing their installation authority. */
export async function withAppInstallDiagnostics(request: Request, read: () => Promise<Response>): Promise<Response> {
  let appId: string | null = null, action = 'status';
  try {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.clone().json() : null;
    appId = featureIdentity(body?.productId ?? url.searchParams.get('productId'));
    action = typeof body?.action === 'string' ? body.action : 'status';
  } catch { /* Invalid request still follows the owner's original error path. */ }
  if (!appId) return read();
  const previous = currentAppRecord(appId)?.incidentId;
  let response: Response;
  try { response = await read(); } catch (error) {
    if (request.method === 'POST') logInstallRejection(appId, action, 500, { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  const data = await featureJson(response);
  if (request.method === 'POST' && !response.ok) logInstallRejection(appId, action, response.status, data);
  const status = data?.operation && typeof data.operation === 'object' ? data.operation : data;
  let record = currentAppRecord(appId);
  const reported = typeof status?.state === 'string' ? status.state : '';
  // A POST rejection is its own attempt; never overwrite an active install.
  if (!response.ok || !record || request.method === 'POST' && record.incidentId === previous) {
    record = !response.ok ? beginFeatureRecord({ feature: 'app-install', appId }, action) : beginAppInstallRecord(appId, action);
  }
  featureStage(record, 'http_response', { status: response.status, source: 'appstore_route' });
  if (status) appInstallProgress(record, Number(status.progress) || 0, String(status.phase ?? status.message ?? ''));
  if (!response.ok || ['error', 'failed', 'recovery_required'].includes(reported)) {
    finishFeatureRecord(record, 'failed', { code: typeof status?.code === 'string' ? status.code : status?.error?.code ?? appInstallErrorCode(status?.error?.message ?? status?.error), status: response.status });
  } else if (reported === 'success') finishFeatureRecord(record, 'succeeded');
  else if (reported === 'cancelled') finishFeatureRecord(record, 'cancelled');
  else if (!['running', 'installing', 'uninstalling'].includes(reported)) finishFeatureRecord(record, 'unknown');
  response.headers.set(FEATURE_DIAGNOSTIC_HEADER, record.incidentId);
  response.headers.set(FEATURE_TARGET_HEADER, JSON.stringify(record.target));
  return response;
}

import crypto from 'node:crypto';
import { appendInstallLog, installLogActionFor } from '@/lib/install-log';
import { beginAppInstallRecord } from '@/lib/self-debug/app-install';
import { featureStage, finishFeatureRecord, readFeatureRecord } from '@/lib/self-debug/feature-store';
import type { FeatureRecord } from '@/lib/self-debug/features';
import { AppStoreLifecycleError, publicLifecycleError, type AppStoreJob, type AppStoreLifecycleAction } from './lifecycle-contract';

const root = globalThis as typeof globalThis & { __cortexAppStoreLifecycleJobs?: Map<string, AppStoreJob>; __cortexAppStoreJobDiagnostics?: WeakMap<AppStoreJob, FeatureRecord> };
const jobs = root.__cortexAppStoreLifecycleJobs ??= new Map();
const diagnostics = root.__cortexAppStoreJobDiagnostics ??= new WeakMap();
const pending = (job: AppStoreJob) => ['awaiting_approval', 'running', 'unknown'].includes(job.state);

export function createLifecycleJob(appId: string, action: AppStoreLifecycleAction): AppStoreJob {
  for (const job of jobs.values()) {
    if (!pending(job) && Date.now() - job.updatedAt > 86_400_000) jobs.delete(job.id);
    if (job.appId === appId && pending(job)) throw new AppStoreLifecycleError('operation_in_progress', `An operation for this app is unresolved. Read appstore_status with operationId ${job.id}.`, 409);
  }
  if (jobs.size >= 128) {
    const oldest = [...jobs.values()].filter((job) => !pending(job)).sort((a, b) => a.updatedAt - b.updatedAt)[0];
    if (!oldest) throw new AppStoreLifecycleError('operation_in_progress', 'Too many App Store operations are active.', 409);
    jobs.delete(oldest.id);
  }
  const now = Date.now();
  const job: AppStoreJob = { id: crypto.randomUUID(), appId, action, state: 'awaiting_approval', progress: 0, createdAt: now, updatedAt: now, error: null, restartRequired: false };
  jobs.set(job.id, job);
  appendInstallLog(appId, installLogActionFor(action), `agent request ${job.id}: awaiting approval`);
  const diagnostic = beginAppInstallRecord(appId, action);
  diagnostics.set(job, diagnostic);
  featureStage(diagnostic, 'approval_pending', { operationId: job.id, source: 'appstore_mcp' });
  return job;
}

export function readLifecycleJob(appId: string, operationId?: string): AppStoreJob | null {
  const job = operationId ? jobs.get(operationId) : [...jobs.values()].filter((item) => item.appId === appId).at(-1);
  if (operationId && (!job || job.appId !== appId)) throw new AppStoreLifecycleError('operation_not_found', 'This operation is unavailable, possibly after a Cortex restart. Read current app status; do not infer success.', 404);
  const diagnostic = job && diagnostics.get(job);
  return job ? { ...job, error: job.error ? { ...job.error } : null,
    ...(diagnostic ? { diagnosticContext: readFeatureRecord(diagnostic) ?? undefined } : {}) } : null;
}

export function updateLifecycleJob(job: AppStoreJob, patch: Partial<AppStoreJob>): void {
  Object.assign(job, patch, { updatedAt: Math.max(Date.now(), job.updatedAt + 1) });
  const diagnostic = diagnostics.get(job);
  if (diagnostic) {
    featureStage(diagnostic, 'job_status', { progress: job.progress, code: job.error?.code, operationId: job.id });
    if (['succeeded', 'failed', 'unknown'].includes(job.state)) finishFeatureRecord(diagnostic, job.state, { code: job.error?.code });
  }
}

export function failLifecycleJob(job: AppStoreJob, error: unknown): void {
  const safe = publicLifecycleError(error);
  // Approval and entitlement refusals end here without ever reaching an installer.
  appendInstallLog(job.appId, installLogActionFor(job.action), `agent request ${job.id} failed [${safe.code}]: ${safe.message}`);
  updateLifecycleJob(job, { state: safe.code === 'operation_unverified' ? 'unknown' : 'failed', error: safe });
}

export async function waitForLifecycleJob(appId: string, operationId: string, waitMs: number): Promise<void> {
  const initial = readLifecycleJob(appId, operationId)!;
  const until = Date.now() + waitMs;
  while (pending(initial) && initial.state !== 'unknown' && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, until - Date.now())));
    if (readLifecycleJob(appId, operationId)?.updatedAt !== initial.updatedAt) return;
  }
}

import { diagnosticId } from './schema';

export const FEATURE_DIAGNOSTIC_HEADER = 'x-cortex-feature-incident';
export const FEATURE_TARGET_HEADER = 'x-cortex-feature-target';
export type FeatureName = 'app-install' | 'browser-use' | 'session-operation' | 'cli-update' | 'council-run' | 'computer-use-preview' | 'read-aloud' | 'mcp-operation';
export type FeatureTarget = { feature: 'app-install'; appId: string }
  | { feature: 'browser-use'; pageId: string; epoch: number | null }
  | { feature: 'session-operation'; operationId: string; provider: string; slug: string; sessionId: string }
  | { feature: 'cli-update'; operationId: string; provider: string }
  | { feature: 'council-run'; operationId: string }
  | { feature: 'computer-use-preview'; operationId: string }
  | { feature: 'read-aloud'; operationId: string }
  | { feature: 'mcp-operation'; operationId: string; provider: string };
export type FeatureIncident = { version: 2; incidentId: string; target: FeatureTarget; capturedAt: number };
export type FeatureStage = { at: number; stage: string; facts: Record<string, string | number | boolean | null> };
export type FeatureRecord = FeatureIncident & { action: string; state: string; timeline: FeatureStage[] };

export function featureIdentity(value: unknown): string | null {
  return typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(value) ? value : null;
}

export function normalizeFeatureTarget(value: unknown): FeatureTarget | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  if (input.feature === 'app-install' && featureIdentity(input.appId)) return { feature: 'app-install', appId: input.appId as string };
  if (input.feature === 'browser-use' && featureIdentity(input.pageId)
    && (input.epoch === null || Number.isSafeInteger(input.epoch) && (input.epoch as number) >= 0)) {
    return { feature: 'browser-use', pageId: input.pageId as string, epoch: input.epoch as number | null };
  }
  if (input.feature === 'session-operation' && diagnosticId(input.operationId)
    && typeof input.provider === 'string' && ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'].includes(input.provider)
    && sessionIdentity(input.slug) && sessionIdentity(input.sessionId)) {
    return { feature: 'session-operation', operationId: input.operationId as string, provider: input.provider,
      slug: input.slug as string, sessionId: input.sessionId as string };
  }
  if (input.feature === 'cli-update' && diagnosticId(input.operationId)
    && typeof input.provider === 'string' && ['claude', 'codex', 'meta', 'antigravity', 'grok', 'kimi'].includes(input.provider)) {
    return { feature: 'cli-update', operationId: input.operationId as string, provider: input.provider };
  }
  if (input.feature === 'council-run' && diagnosticId(input.operationId)) {
    return { feature: 'council-run', operationId: input.operationId as string };
  }
  if (input.feature === 'computer-use-preview' && diagnosticId(input.operationId)) {
    return { feature: 'computer-use-preview', operationId: input.operationId as string };
  }
  if (input.feature === 'read-aloud' && diagnosticId(input.operationId)) {
    return { feature: 'read-aloud', operationId: input.operationId as string };
  }
  if (input.feature === 'mcp-operation' && diagnosticId(input.operationId)
    && typeof input.provider === 'string' && ['claude', 'codex', 'meta', 'antigravity'].includes(input.provider)) {
    return { feature: 'mcp-operation', operationId: input.operationId as string, provider: input.provider };
  }
  return null;
}

function sessionIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
    && !/[\s\x00-\x1f\x7f/\\?#]/.test(value);
}

export function normalizeFeatureIncident(value: unknown): FeatureIncident | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as FeatureIncident;
  const target = normalizeFeatureTarget(input.target);
  return input.version === 2 && diagnosticId(input.incidentId) && target
    ? { version: 2, incidentId: input.incidentId, target, capturedAt: Date.now() } : null;
}

export function sameFeatureTarget(a: FeatureTarget, b: FeatureTarget): boolean {
  if (a.feature !== b.feature) return false;
  if (a.feature === 'app-install' && b.feature === 'app-install') return a.appId === b.appId;
  if (a.feature === 'browser-use' && b.feature === 'browser-use') return a.pageId === b.pageId && a.epoch === b.epoch;
  if (a.feature === 'session-operation' && b.feature === 'session-operation') {
    return a.operationId === b.operationId && a.provider === b.provider && a.slug === b.slug && a.sessionId === b.sessionId;
  }
  if (a.feature === 'cli-update' && b.feature === 'cli-update') return a.operationId === b.operationId && a.provider === b.provider;
  if (a.feature === 'council-run' && b.feature === 'council-run') return a.operationId === b.operationId;
  if (a.feature === 'computer-use-preview' && b.feature === 'computer-use-preview') return a.operationId === b.operationId;
  if (a.feature === 'read-aloud' && b.feature === 'read-aloud') return a.operationId === b.operationId;
  return a.feature === 'mcp-operation' && b.feature === 'mcp-operation'
    && a.operationId === b.operationId && a.provider === b.provider;
}

const FACT_KEYS = new Set(['progress', 'status', 'code', 'installedStatus', 'installedVersion', 'targetVersion',
  'packageTrust', 'manifestSha256', 'archiveSha256', 'receiptCount', 'platform', 'architecture', 'source',
  'pageId', 'epoch', 'afterEpoch', 'navigationChanged', 'running', 'origin', 'method', 'resourceType',
  'networkCount', 'consoleCount', 'level', 'requestId', 'scopeChanged', 'durationMs', 'operationId',
  'provider', 'targetProvider', 'surface', 'mode', 'accepted', 'action', 'mimeType', 'byteLength',
  'resultShape', 'hasImage', 'cached', 'phase', 'transport', 'audioReceived', 'fallback']);

/** A strict metadata projection. No log lines, page text, selectors or bodies. */
export function featureFacts(input: Record<string, unknown>): FeatureStage['facts'] {
  const output: FeatureStage['facts'] = {};
  for (const [key, value] of Object.entries(input)) {
    if (!FACT_KEYS.has(key)) continue;
    if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) output[key] = value;
    else if (typeof value === 'string' && value.length <= 256 && /^[\p{L}\p{N}_.:/-]*$/u.test(value)
      && !/token|secret|password|bearer|cookie/i.test(value)) output[key] = value;
  }
  return output;
}

export function operationStage(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  const stages: Record<string, RegExp> = { rollback: /rollback|restor/i, verify: /verif|hash|signature|checksum/i,
    download: /download|fetch/i, extract: /extract|unpack/i, activate: /activat|replac|swap/i,
    health: /health|ready|probe/i, preflight: /preflight|dependenc|docker|disk/i, install: /install|build|compil/i };
  return Object.keys(stages).find(key => stages[key].test(text)) ?? 'operation';
}

export async function featureJson(response: Response): Promise<Record<string, any> | null> {
  const reader = response.clone().body?.getReader();
  if (!reader) return null;
  let size = 0; let text = ''; const decoder = new TextDecoder();
  try {
    for (;;) { const item = await reader.read(); if (item.done) break;
      size += item.value.byteLength; if (size > 256 * 1024) return null;
      text += decoder.decode(item.value, { stream: true }); }
    const value = JSON.parse(text + decoder.decode());
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
  finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

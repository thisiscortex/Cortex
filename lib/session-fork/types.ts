import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';

export type SessionForkNativeMode = 'disabled' | 'unknown' | 'qualified';
export type SessionForkPortableMode = 'unavailable' | 'available';

export interface SessionForkOmissionSummary {
  readonly version: 1;
  readonly policy: 'visible_text_only';
  readonly imageAssets: number;
  readonly toolUses: number;
  readonly reasoningMessages: number;
  readonly usageMessages: number;
  readonly schedules: number;
  readonly changeSummaries: number;
  readonly presentationMetadataMessages: number;
}

const OMISSION_COUNT_KEYS = [
  'imageAssets',
  'toolUses',
  'reasoningMessages',
  'usageMessages',
  'schedules',
  'changeSummaries',
  'presentationMetadataMessages',
] as const;

export function isSessionForkOmissionSummary(value: unknown): value is SessionForkOmissionSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const summary = value as Record<string, unknown>;
  return summary.version === 1
    && summary.policy === 'visible_text_only'
    && OMISSION_COUNT_KEYS.every((key) => Number.isSafeInteger(summary[key]) && (summary[key] as number) >= 0);
}

export function sessionForkOmissionDescription(summary: SessionForkOmissionSummary | undefined): string | null {
  if (!summary) return null;
  const parts = [
    summary.imageAssets ? `${summary.imageAssets} image asset(s)` : '',
    summary.toolUses ? `${summary.toolUses} tool call(s)` : '',
    summary.reasoningMessages ? `${summary.reasoningMessages} reasoning message(s)` : '',
    summary.usageMessages ? `${summary.usageMessages} usage record(s)` : '',
    summary.schedules ? `${summary.schedules} schedule(s)` : '',
    summary.changeSummaries ? `${summary.changeSummaries} change summary(s)` : '',
    summary.presentationMetadataMessages ? `${summary.presentationMetadataMessages} presentation-metadata message(s)` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

/** Server-derived source identity; request payloads never supply a home path. */
export interface SessionForkSourceRef {
  readonly provider: EngineKind;
  readonly providerHomeKey: string;
  readonly sessionId: string;
  readonly slug: string;
}

/** Exact completed cutoff. The UI ordinal is intentionally absent. */
export interface SessionForkBoundary {
  readonly version: 1;
  readonly source: SessionForkSourceRef;
  readonly sourceRevision: string;
  readonly prefixDigest: string;
  readonly completed: true;
  readonly providerTurnId?: string;
  readonly recordStartByte?: number;
  readonly recordEndByte?: number;
}

export interface SessionForkCapabilities {
  readonly sourceSnapshot: SessionForkPortableMode;
  readonly portableTarget: SessionForkPortableMode;
  readonly native: SessionForkNativeMode;
  readonly reason: string;
}

export type SessionForkCapabilityRecord = Readonly<Record<EngineKind, SessionForkCapabilities>>;

/**
 * Every engine has an explicit default. Native support begins disabled until a
 * binary-specific child/cutoff/persistence certificate is recorded.
 */
export function createSessionForkCapabilityRecord(
  overrides: Partial<Record<EngineKind, Partial<SessionForkCapabilities>>> = {},
): SessionForkCapabilityRecord {
  const base: SessionForkCapabilities = {
    sourceSnapshot: 'unavailable',
    portableTarget: 'unavailable',
    native: 'disabled',
    reason: 'Fork capability has not been qualified.',
  };
  return Object.freeze(Object.fromEntries(ENGINE_KINDS.map((provider) => [
    provider,
    Object.freeze({ ...base, ...overrides[provider] }),
  ])) as Record<EngineKind, SessionForkCapabilities>);
}

export function isSessionForkBoundary(value: unknown): value is SessionForkBoundary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const boundary = value as Record<string, unknown>;
  const source = boundary.source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
  const sourceRef = source as Record<string, unknown>;
  return boundary.version === 1
    && boundary.completed === true
    && typeof boundary.sourceRevision === 'string' && boundary.sourceRevision.length > 0 && boundary.sourceRevision.length <= 512
    && typeof boundary.prefixDigest === 'string' && /^[a-f0-9]{64}$/.test(boundary.prefixDigest)
    && ENGINE_KINDS.includes(sourceRef.provider as EngineKind)
    && [sourceRef.providerHomeKey, sourceRef.sessionId, sourceRef.slug].every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 512)
    && (boundary.providerTurnId === undefined || typeof boundary.providerTurnId === 'string')
    && (boundary.recordStartByte === undefined || (Number.isSafeInteger(boundary.recordStartByte) && (boundary.recordStartByte as number) >= 0))
    && (boundary.recordEndByte === undefined || (Number.isSafeInteger(boundary.recordEndByte) && (boundary.recordEndByte as number) >= (boundary.recordStartByte as number ?? 0)));
}

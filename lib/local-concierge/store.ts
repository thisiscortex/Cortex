import fs from 'node:fs';
import path from 'node:path';
import {
  LOCAL_CONCIERGE_DIR,
} from '@/lib/paths';
import {
  assertAbsoluteManagedRoot,
  assertManagedPath,
  atomicWriteJson,
  ensureManagedDirectory,
  fsyncDirectory,
  readBoundedRegularFile,
  resolveInside,
} from './fs';
import { parseLocalConciergeJson } from './json';
import { containsUnmaskedPhoneLikeValue } from './places/normalize';
import { isValidLocalConciergeInstant, parseCampaignSpec } from './schema';
import type {
  AttemptStatus,
  AuthorityStatus,
  CampaignStatus,
  LocalConciergeCampaign,
  LocalConciergeEvent,
  PublicCampaignSnapshot,
} from './types';
import { toPublicCampaignSnapshot } from './types';

const MAX_CAMPAIGN_BYTES = 512 * 1024;
const MAX_EVENT_BYTES = 16 * 1024;
const MAX_EVENT_LOG_BYTES = 2 * 1024 * 1024;
const MAX_EVENT_COUNT = 4_000;
const MAX_CANDIDATES = 20;
const MAX_ATTEMPTS = 128;
const MAX_BLOCKERS = 32;
const CAMPAIGN_ID = /^[a-f0-9]{8}-[a-f0-9-]{27,64}$/i;
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const CAMPAIGN_STATUSES = new Set<CampaignStatus>([
  'draft', 'needs_input', 'searchable', 'searching', 'candidates_ready',
  'awaiting_call_authority', 'running', 'awaiting_commit_decision',
  'handoff_dispatched', 'confirmed', 'exhausted', 'stopped', 'failed', 'recovery_required',
]);
const ATTEMPT_STATUSES = new Set<AttemptStatus>([
  'planned', 'preparing_audio', 'dialing', 'ringing', 'connected',
  'conversing', 'ending', 'evaluating', 'external_handoff_dispatched', 'confirmed',
  'available_needs_commit', 'unavailable', 'no_answer', 'busy',
  'ivr_blocked', 'wrong_number', 'language_mismatch',
  'declined_automation', 'terms_outside_authority', 'transport_error',
  'inconclusive', 'interrupted_unknown', 'external_handoff_dispatched', 'stopped', 'failed',
]);
const ATTEMPT_DISPOSITIONS = new Set([
  'confirmed', 'available_needs_commit', 'unavailable', 'no_answer', 'busy',
  'ivr_blocked', 'wrong_number', 'language_mismatch',
  'declined_automation', 'terms_outside_authority', 'transport_error',
  'inconclusive', 'interrupted_unknown', 'external_handoff_dispatched', 'stopped', 'failed',
]);
const AUTHORITY_STATUSES = new Set<AuthorityStatus>(['active', 'consumed', 'revoked', 'expired']);
const PENDING_STATUSES = new Set(['pending', 'approved', 'declined', 'expired', 'superseded']);
const PROHIBITED_DIAGNOSTIC_KEY = /(?:audio|callback|caller|card|credential|cvv|email|guest|location|name|national.?id|otp|pass(?:word|code)?|phone|pin|recording|secret|transcript)/i;
const PROHIBITED_TEXT = /(?:\+?\d[\d\s().-]{7,}\d|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b(?:cvv|cvc|otp|one[ -]?time(?:[ -]?pass(?:word|code))?|password|passcode|pin|passport|national[ -]?id|social[ -]?security)\b|\b(?:\d[ -]*?){13,19}\b)/i;
const RANDOM_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OPAQUE_AUDIT_ID_KEYS = new Set(['proposal_id', 'authority_id']);

export class LocalConciergeStoreError extends Error {
  constructor(message: string, readonly code = 'local_concierge_store_error') {
    super(message);
    this.name = 'LocalConciergeStoreError';
  }
}

function storeError(message: string, code?: string): never {
  throw new LocalConciergeStoreError(message, code);
}

function requireCampaignId(campaignId: string): string {
  if (!CAMPAIGN_ID.test(campaignId)) storeError('The local concierge campaign id is invalid.', 'local_concierge_campaign_not_found');
  return campaignId;
}

function rootPath(input?: string): string {
  const root = path.resolve(input || LOCAL_CONCIERGE_DIR);
  // LOCAL_CONCIERGE_DIR itself is a narrow child of STATE_DIR. Passing an
  // arbitrary broad directory to this factory is refused using the hardened
  // CapForge root guard.
  return assertAbsoluteManagedRoot(root);
}

function campaignDir(root: string, campaignId: string): string {
  return resolveInside(root, 'campaigns', requireCampaignId(campaignId));
}

function snapshotPath(root: string, campaignId: string): string {
  return resolveInside(campaignDir(root, campaignId), 'campaign.json');
}

function eventPath(root: string, campaignId: string): string {
  return resolveInside(campaignDir(root, campaignId), 'events.jsonl');
}

function lockPath(root: string, campaignId: string): string {
  return resolveInside(campaignDir(root, campaignId), '.campaign.lock');
}

function quarantinePath(root: string, campaignId: string, suffix: string): string {
  return resolveInside(root, 'quarantine', `${requireCampaignId(campaignId)}.${Date.now()}.${suffix}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function hasAllKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 20 && value.length <= 48 && isValidLocalConciergeInstant(value);
}

function isOpaqueId(value: unknown, maximum = 511): value is string {
  return typeof value === 'string' && value.length <= maximum && OPAQUE_ID.test(value);
}

/** Candidate identifiers eventually cross the renderer/MCP boundary. */
function isSafeCandidateIdentifier(value: unknown, maximum = 511): value is string {
  return isOpaqueId(value, maximum) && !containsUnmaskedPhoneLikeValue(value);
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX.test(value);
}

function isIntegerIn(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function isFiniteIn(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
}

/**
 * Make arbitrary call text storable under this module's own redaction policy.
 *
 * Conversation content is the answer the user asked for, so it is kept — but
 * a contact number, card-shaped digit run, email, or credential word spoken
 * aloud must never land in campaign state. Control characters, including the
 * newlines a transcript naturally contains, are folded to spaces because
 * `isSafeText` rejects them.
 */
export function redactProhibitedText(value: string, maximum: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(new RegExp(PROHIBITED_TEXT.source, 'gi'), '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maximum);
}

function isSafeText(value: unknown, maximum: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximum
    && !/[\u0000-\u001f\u007f]/.test(value)
    && !PROHIBITED_TEXT.test(value);
}

function isNullableSafeText(value: unknown, maximum: number): value is string | null {
  return value === null || isSafeText(value, maximum);
}

function isHttpUrl(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== 'string' || value.length < 8 || value.length > 2_048) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && !parsed.username && !parsed.password
      && !containsUnmaskedPhoneLikeValue(value);
  } catch {
    return false;
  }
}

function isMaskedPhone(value: unknown): value is string | null {
  // This exact form is produced by `maskedPhone()` from a normalized E.164
  // value. Permitting arbitrary interleaved bullets would allow a malicious
  // state record to encode every digit while appearing visually redacted.
  return value === null || (typeof value === 'string' && /^\+\d{2}••••\d{4}$/.test(value));
}

function validOwner(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['provider', 'sessionId']) || !hasAllKeys(value, ['provider', 'sessionId'])) return false;
  return typeof value.provider === 'string'
    && ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'].includes(value.provider)
    && isOpaqueId(value.sessionId, 512);
}

function validMoney(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['amountMinor', 'currency']) || !hasAllKeys(value, ['amountMinor', 'currency'])) return false;
  return isIntegerIn(value.amountMinor, 0, 9_999_999_999)
    && typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency);
}

function validCandidate(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const required = [
    'id', 'provider', 'providerPlaceId', 'displayName', 'formattedAddress',
    'primaryType', 'businessStatus', 'openingConfidence', 'websiteUrl',
    'mapsUrl', 'rating', 'ratingCount', 'priceLevel', 'phoneMasked',
    'phoneHash', 'distanceMeters', 'rankScore', 'rankReasons', 'attribution',
  ];
  if (!hasOnlyKeys(value, required) || !hasAllKeys(value, required)
    || !isSafeCandidateIdentifier(value.id) || !isSafeCandidateIdentifier(value.providerPlaceId)
    || !isSafeText(value.displayName, 512) || !isNullableSafeText(value.formattedAddress, 1_024)
    || !isNullableSafeText(value.primaryType, 128)
    || !['google_places', 'fixture', 'direct_number'].includes(String(value.provider))
    || !['operational', 'temporarily_closed', 'permanently_closed', 'unknown'].includes(String(value.businessStatus))
    || !['open', 'closed', 'unknown'].includes(String(value.openingConfidence))
    || !isHttpUrl(value.websiteUrl) || !isHttpUrl(value.mapsUrl)
    || !(value.rating === null || isFiniteIn(value.rating, 0, 5))
    || !(value.ratingCount === null || isIntegerIn(value.ratingCount, 0, 10_000_000))
    || !(value.priceLevel === null || isIntegerIn(value.priceLevel, 0, 4))
    || !isMaskedPhone(value.phoneMasked)
    || !(value.phoneHash === null || isDigest(value.phoneHash))
    || !(value.distanceMeters === null || isFiniteIn(value.distanceMeters, 0, 2_000_000))
    || !isFiniteIn(value.rankScore, -10_000, 10_000)
    || !Array.isArray(value.rankReasons) || value.rankReasons.length > 16
    || value.rankReasons.some((reason) => !isSafeCandidateIdentifier(reason, 64))
    || !isRecord(value.attribution)
    || !hasOnlyKeys(value.attribution, ['provider', 'text', 'termsUrl'])
    || !hasAllKeys(value.attribution, ['provider', 'text', 'termsUrl'])
    || !['google_places', 'fixture', 'direct_number'].includes(String(value.attribution.provider))
    || value.attribution.provider !== value.provider
    || !isSafeText(value.attribution.text, 512)
    || !isHttpUrl(value.attribution.termsUrl)) return false;
  if (value.provider === 'direct_number') {
    // A direct target is a deliberately neutral redacted shell. It must not
    // masquerade as a Places result or carry a recipient label, location, URL,
    // ranking rationale, or anything that could encode the raw purpose.
    if (!String(value.providerPlaceId).startsWith('direct-target-')
      || value.displayName !== 'Direct user-supplied number'
      || value.formattedAddress !== null
      || value.primaryType !== 'direct_number'
      || value.businessStatus !== 'operational'
      || value.openingConfidence !== 'unknown'
      || value.websiteUrl !== null
      || value.mapsUrl !== null
      || value.rating !== null
      || value.ratingCount !== null
      || value.priceLevel !== null
      || value.distanceMeters !== null
      || value.rankScore !== 100
      || JSON.stringify(value.rankReasons) !== JSON.stringify(['direct_number'])
      || value.phoneMasked === null
      || !isDigest(value.phoneHash)
      || value.attribution.provider !== 'direct_number'
      || value.attribution.text !== 'Direct number supplied by the user; no directory search was performed.'
      || value.attribution.termsUrl !== 'https://example.invalid/local-concierge-direct-number') return false;
  }
  return true;
}

function validAttemptFacts(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 32) return false;
  const allowed = new Set([
    'availability', 'price_minor', 'currency', 'deposit_minor',
    'cancellation_deadline', 'confirmation_code', 'staff_name',
    'reservation_acknowledged', 'unknown_accepted',
  ]);
  const seen = new Set<string>();
  return value.every((entry) => {
    if (!isRecord(entry) || !hasOnlyKeys(entry, ['key', 'value']) || !hasAllKeys(entry, ['key', 'value'])
      || typeof entry.key !== 'string' || !allowed.has(entry.key) || seen.has(entry.key)) return false;
    seen.add(entry.key);
    switch (entry.key) {
      case 'availability':
      case 'reservation_acknowledged':
      case 'unknown_accepted':
        return typeof entry.value === 'boolean';
      case 'price_minor':
      case 'deposit_minor':
        return isIntegerIn(entry.value, 0, 9_999_999_999);
      case 'currency':
        return typeof entry.value === 'string' && /^[A-Z]{3}$/.test(entry.value);
      case 'cancellation_deadline':
        return isIso(entry.value);
      case 'confirmation_code':
        // Confirmation codes are retained evidence, not arbitrary prose. A
        // numeric code can look phone-like, so constrain its syntax instead
        // of applying the general phone heuristic here.
        return typeof entry.value === 'string'
          && /^[A-Za-z0-9_-]{1,128}$/.test(entry.value)
          && !PROHIBITED_TEXT.test(entry.value.replace(/\d/g, ''));
      case 'staff_name':
        return isSafeText(entry.value, 120);
      default:
        return false;
    }
  });
}

function validAttempt(value: unknown, campaignId: string): boolean {
  if (!isRecord(value)) return false;
  const keys = ['id', 'campaignId', 'candidateId', 'phoneHash', 'status', 'startedAt', 'endedAt', 'facts', 'summary', 'nativeOperationId', 'disposition'];
  return hasOnlyKeys(value, keys) && hasAllKeys(value, keys)
    && isSafeCandidateIdentifier(value.id) && value.campaignId === campaignId && isSafeCandidateIdentifier(value.candidateId)
    && isDigest(value.phoneHash) && typeof value.status === 'string' && ATTEMPT_STATUSES.has(value.status as AttemptStatus)
    && (value.startedAt === null || isIso(value.startedAt))
    && (value.endedAt === null || isIso(value.endedAt))
    && validAttemptFacts(value.facts)
    && (value.summary === null || isSafeText(value.summary, 800))
    && (value.nativeOperationId === null || isOpaqueId(value.nativeOperationId))
    && (value.disposition === null || (typeof value.disposition === 'string' && ATTEMPT_DISPOSITIONS.has(value.disposition)));
}

function validIntentEvidence(value: unknown, campaignId: string, owner: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ['id', 'campaignId', 'owner', 'turnId', 'messageDigest', 'createdAt', 'explicitCallConsent'];
  return hasOnlyKeys(value, keys) && hasAllKeys(value, keys)
    && isOpaqueId(value.id) && value.campaignId === campaignId
    && validOwner(value.owner) && JSON.stringify(value.owner) === JSON.stringify(owner)
    && isOpaqueId(value.turnId, 128) && isDigest(value.messageDigest)
    && isIso(value.createdAt) && typeof value.explicitCallConsent === 'boolean';
}

function validPermittedPiiKeys(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 3) return false;
  const allowed = new Set(['caller.displayName', 'caller.callbackNumber', 'template.guestName']);
  return value.every((key) => typeof key === 'string' && allowed.has(key)) && new Set(value).size === value.length;
}

function validCallAuthority(value: unknown, campaignId: string, owner: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ['id', 'campaignId', 'owner', 'intentEvidenceDigest', 'candidateSetVersion', 'candidateIds', 'maxAttempts', 'maxTotalCallDurationMs', 'disclosureMode', 'permittedPiiKeys', 'termsHash', 'createdAt', 'expiresAt', 'status', 'consumedAt', 'revokedAt'];
  return hasOnlyKeys(value, keys) && hasAllKeys(value, keys)
    && isOpaqueId(value.id, 128) && value.campaignId === campaignId
    && validOwner(value.owner) && JSON.stringify(value.owner) === JSON.stringify(owner)
    && isDigest(value.intentEvidenceDigest) && isIntegerIn(value.candidateSetVersion, 0, 1_000_000)
    && Array.isArray(value.candidateIds) && value.candidateIds.length > 0 && value.candidateIds.length <= 10 && value.candidateIds.every((id) => isOpaqueId(id, 128)) && new Set(value.candidateIds).size === value.candidateIds.length
    && isIntegerIn(value.maxAttempts, 1, 10)
    && isIntegerIn(value.maxTotalCallDurationMs, 30_000, 1_800_000)
    && (value.disclosureMode === 'automation_disclosed' || value.disclosureMode === 'human_assisted')
    && validPermittedPiiKeys(value.permittedPiiKeys) && isDigest(value.termsHash)
    && isIso(value.createdAt) && isIso(value.expiresAt)
    && typeof value.status === 'string' && AUTHORITY_STATUSES.has(value.status as AuthorityStatus)
    && (value.consumedAt === null || isIso(value.consumedAt))
    && (value.revokedAt === null || isIso(value.revokedAt));
}

function validPendingCallAuthority(value: unknown, campaignId: string, owner: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ['id', 'campaignId', 'owner', 'intentEvidenceDigest', 'candidateSetVersion', 'candidateIds', 'maxAttempts', 'maxTotalCallDurationMs', 'disclosureMode', 'permittedPiiKeys', 'termsHash', 'createdAt', 'expiresAt', 'status', 'approvalEvidenceDigest'];
  return hasOnlyKeys(value, keys) && hasAllKeys(value, keys)
    && isOpaqueId(value.id, 128) && value.campaignId === campaignId
    && validOwner(value.owner) && JSON.stringify(value.owner) === JSON.stringify(owner)
    && isDigest(value.intentEvidenceDigest) && isIntegerIn(value.candidateSetVersion, 0, 1_000_000)
    && Array.isArray(value.candidateIds) && value.candidateIds.length > 0 && value.candidateIds.length <= 10 && value.candidateIds.every((id) => isOpaqueId(id, 128)) && new Set(value.candidateIds).size === value.candidateIds.length
    && isIntegerIn(value.maxAttempts, 1, 10)
    && isIntegerIn(value.maxTotalCallDurationMs, 30_000, 1_800_000)
    && (value.disclosureMode === 'automation_disclosed' || value.disclosureMode === 'human_assisted')
    && validPermittedPiiKeys(value.permittedPiiKeys) && isDigest(value.termsHash)
    && isIso(value.createdAt) && isIso(value.expiresAt)
    && typeof value.status === 'string' && PENDING_STATUSES.has(value.status)
    && (value.approvalEvidenceDigest === null || isDigest(value.approvalEvidenceDigest));
}

function validCommitAuthority(value: unknown, campaignId: string, owner: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ['id', 'campaignId', 'owner', 'candidateId', 'termsHash', 'allowedTotal', 'allowedDeposit', 'cancellationDeadline', 'permittedPiiKeys', 'createdAt', 'expiresAt', 'status', 'consumedAt', 'revokedAt'];
  return hasOnlyKeys(value, keys) && hasAllKeys(value, keys)
    && isOpaqueId(value.id, 128) && value.campaignId === campaignId
    && validOwner(value.owner) && JSON.stringify(value.owner) === JSON.stringify(owner)
    && isOpaqueId(value.candidateId, 128) && isDigest(value.termsHash)
    && (value.allowedTotal === null || validMoney(value.allowedTotal))
    && (value.allowedDeposit === null || validMoney(value.allowedDeposit))
    && (value.cancellationDeadline === null || isIso(value.cancellationDeadline))
    && validPermittedPiiKeys(value.permittedPiiKeys) && isIso(value.createdAt) && isIso(value.expiresAt)
    && typeof value.status === 'string' && AUTHORITY_STATUSES.has(value.status as AuthorityStatus)
    && (value.consumedAt === null || isIso(value.consumedAt))
    && (value.revokedAt === null || isIso(value.revokedAt));
}

function validPendingCommitDecision(value: unknown, campaignId: string): boolean {
  if (!isRecord(value)) return false;
  const keys = ['id', 'campaignId', 'candidateId', 'termsHash', 'createdAt', 'expiresAt', 'status', 'decisionEvidenceDigest'];
  return hasOnlyKeys(value, keys) && hasAllKeys(value, keys)
    && isOpaqueId(value.id, 128) && value.campaignId === campaignId && isOpaqueId(value.candidateId, 128)
    && isDigest(value.termsHash) && isIso(value.createdAt) && isIso(value.expiresAt)
    && typeof value.status === 'string' && PENDING_STATUSES.has(value.status)
    && (value.decisionEvidenceDigest === null || isDigest(value.decisionEvidenceDigest));
}

function validPersistedSpec(value: unknown): boolean {
  try {
    // The domain parser rejects unknown/nonnormalized settings. Persistence is
    // intentionally even narrower: caller and reservation identity values are
    // not durable state, including empty placeholders that could become a
    // future accidental carrier for PII.
    const spec = parseCampaignSpec(value);
    if (Object.prototype.hasOwnProperty.call(spec, 'caller')) return false;
    if ((spec.template.kind === 'hotel' || spec.template.kind === 'restaurant')
      && (Object.prototype.hasOwnProperty.call(spec.template, 'guestName')
        || Object.prototype.hasOwnProperty.call(spec.template, 'callbackNumber'))) return false;

    const textLeaves: string[] = [];
    if (spec.location.kind === 'explicit_area') textLeaves.push(spec.location.label);
    if (spec.location.kind === 'coordinates' && spec.location.label) textLeaves.push(spec.location.label);
    switch (spec.template.kind) {
      case 'hotel':
        textLeaves.push(...spec.template.requiredAmenities, ...spec.template.preferredAmenities);
        break;
      case 'restaurant':
        textLeaves.push(...spec.template.dietaryRequirements);
        break;
      case 'gas_service':
      case 'vehicle_service':
        textLeaves.push(spec.template.service, ...spec.template.questions.map((question) => question.prompt), ...spec.template.successCriteria.map((criterion) => criterion.description));
        break;
      case 'generic_verification':
        textLeaves.push(...spec.template.questions.map((question) => question.prompt), ...spec.template.successCriteria.map((criterion) => criterion.description));
        break;
    }
    return textLeaves.every((text) => isSafeText(text, 256));
  } catch {
    return false;
  }
}

function validCampaign(value: unknown): value is LocalConciergeCampaign {
  if (!isRecord(value)) return false;
  const campaign = value as Partial<LocalConciergeCampaign>;
  const keys = [
    'schemaVersion', 'id', 'owner', 'targetKind', 'spec', 'status', 'revision',
    'candidateSetVersion', 'candidates', 'attempts', 'protectedContext',
    'intentEvidence', 'pendingCallAuthority', 'callAuthority',
    'commitAuthority', 'pendingCommitDecision', 'blockers', 'createdAt',
    'updatedAt', 'terminalAt', 'nextEventSequence',
  ];
  const legacyKeys = keys.filter((key) => key !== 'targetKind');
  const usesTargetKind = Object.prototype.hasOwnProperty.call(value, 'targetKind');
  if (!hasOnlyKeys(value, keys) || !hasAllKeys(value, usesTargetKind ? keys : legacyKeys)
    || campaign.schemaVersion !== 1 || typeof campaign.id !== 'string' || !CAMPAIGN_ID.test(campaign.id)) return false;
  const campaignId = campaign.id;
  const targetKind = campaign.targetKind === undefined ? 'places_discovery' : campaign.targetKind;
  if (!validOwner(campaign.owner) || typeof campaign.status !== 'string' || !CAMPAIGN_STATUSES.has(campaign.status as CampaignStatus)
    || (targetKind !== 'places_discovery' && targetKind !== 'direct_number')
    || !isIntegerIn(campaign.revision, 0, Number.MAX_SAFE_INTEGER)
    || !isIntegerIn(campaign.candidateSetVersion, 0, 1_000_000)
    || !Array.isArray(campaign.candidates) || campaign.candidates.length > MAX_CANDIDATES || !campaign.candidates.every(validCandidate)
    || !Array.isArray(campaign.attempts) || campaign.attempts.length > MAX_ATTEMPTS || !campaign.attempts.every((attempt) => validAttempt(attempt, campaignId))
    || !isRecord(campaign.protectedContext)
    || !hasOnlyKeys(campaign.protectedContext, ['hasCallerDisplayName', 'hasCallerCallbackNumber', 'hasTemplateGuestName', 'hasTemplateCallbackNumber'])
    || !hasAllKeys(campaign.protectedContext, ['hasCallerDisplayName', 'hasCallerCallbackNumber', 'hasTemplateGuestName', 'hasTemplateCallbackNumber'])
    || Object.values(campaign.protectedContext).some((entry) => typeof entry !== 'boolean')
    || !validIntentEvidence(campaign.intentEvidence, campaignId, campaign.owner)
    || !(campaign.pendingCallAuthority === null || validPendingCallAuthority(campaign.pendingCallAuthority, campaignId, campaign.owner))
    || !(campaign.callAuthority === null || validCallAuthority(campaign.callAuthority, campaignId, campaign.owner))
    || !(campaign.commitAuthority === null || validCommitAuthority(campaign.commitAuthority, campaignId, campaign.owner))
    || !(campaign.pendingCommitDecision === null || validPendingCommitDecision(campaign.pendingCommitDecision, campaignId))
    || !Array.isArray(campaign.blockers) || campaign.blockers.length > MAX_BLOCKERS
    || campaign.blockers.some((blocker) => !isRecord(blocker) || !hasOnlyKeys(blocker, ['code', 'message']) || !hasAllKeys(blocker, ['code', 'message']) || !isOpaqueId(blocker.code, 96) || !isSafeText(blocker.message, 512))
    || !isIso(campaign.createdAt) || !isIso(campaign.updatedAt) || !(campaign.terminalAt === null || isIso(campaign.terminalAt))
    || !isIntegerIn(campaign.nextEventSequence, 1, MAX_EVENT_COUNT + 1)) return false;

  if (!validPersistedSpec(campaign.spec)) return false;

  const persisted = campaign as LocalConciergeCampaign;
  const candidateIds = new Set(persisted.candidates.map((candidate) => candidate.id));
  const phoneHashes = persisted.candidates.map((candidate) => candidate.phoneHash).filter((hash): hash is string => hash !== null);
  const directCandidate = persisted.candidates[0];
  const validDirectShape = targetKind !== 'direct_number'
    ? persisted.candidates.every((candidate) => candidate.provider !== 'direct_number')
    : persisted.spec.category === 'generic_verification'
      && persisted.spec.intent === 'verification'
      && persisted.candidates.length === 1
      && persisted.candidateSetVersion === 1
      && directCandidate?.provider === 'direct_number'
      && directCandidate.id.startsWith('direct-candidate-')
      && persisted.attempts.every((attempt) => attempt.candidateId === directCandidate.id);
  return validDirectShape
    && candidateIds.size === persisted.candidates.length
    && new Set(phoneHashes).size === phoneHashes.length
    && persisted.attempts.every((attempt) => candidateIds.has(attempt.candidateId));
}

function validEvent(value: unknown, campaignId: string): value is LocalConciergeEvent {
  if (!isRecord(value)) return false;
  const event = value as Partial<LocalConciergeEvent>;
  if (!hasOnlyKeys(value, ['schemaVersion', 'campaignId', 'sequence', 'type', 'at', 'status', 'revision', 'data'])
    || !hasAllKeys(value, ['schemaVersion', 'campaignId', 'sequence', 'type', 'at', 'status', 'revision', 'data'])
    || event.schemaVersion !== 1 || event.campaignId !== campaignId
    || !isIntegerIn(event.sequence, 1, MAX_EVENT_COUNT)
    || typeof event.type !== 'string' || !/^campaign\.[a-z][a-z0-9._-]{0,70}$/.test(event.type)
    || !isIso(event.at) || typeof event.status !== 'string' || !CAMPAIGN_STATUSES.has(event.status as CampaignStatus)
    || !isIntegerIn(event.revision, 0, Number.MAX_SAFE_INTEGER) || !isRecord(event.data)) return false;
  try {
    const normalized = safeEventData(event.data);
    const keys = Object.keys(normalized);
    return keys.length === Object.keys(event.data).length
      && keys.every((key) => Object.is(normalized[key], event.data![key]));
  } catch {
    return false;
  }
}

function safeEventData(value: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const output: Record<string, string | number | boolean | null> = {};
  const entries = Object.entries(value);
  if (entries.length > 24) storeError('The local concierge event has too many fields.', 'local_concierge_event_invalid');
  for (const [key, raw] of entries) {
    if (!/^[a-z][a-z0-9._-]{0,63}$/.test(key) || PROHIBITED_DIAGNOSTIC_KEY.test(key)) {
      storeError('The local concierge event field is invalid.', 'local_concierge_event_invalid');
    }
    if (raw === null || typeof raw === 'boolean' || (typeof raw === 'number' && Number.isFinite(raw))) {
      output[key] = raw;
    } else if (typeof raw === 'string') {
      const clean = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
      // `randomUUID()` can very rarely consist of enough numeric nibbles to
      // resemble a card/phone under the broad text heuristic. These two
      // identifiers are coordinator-generated audit references, not text
      // supplied by a caller or provider, so accept only their canonical v4
      // form. All other strings still take the strict PII/card rejection.
      const trustedOpaqueAuditId = OPAQUE_AUDIT_ID_KEYS.has(key) && RANDOM_UUID_V4.test(clean);
      if (!clean || clean.length > 512 || (!trustedOpaqueAuditId && PROHIBITED_TEXT.test(clean))) {
        storeError('The local concierge event contains protected data.', 'local_concierge_event_protected_data');
      }
      output[key] = clean;
    } else {
      storeError('The local concierge event value is invalid.', 'local_concierge_event_invalid');
    }
  }
  return output;
}

/**
 * State files contain redacted but still private campaign material. Repair a
 * too-permissive mode when the current process owns the file; otherwise fail
 * closed rather than serving it to a route/MCP response.
 */
function assertOwnerOnlyRegularFile(root: string, target: string): void {
  assertManagedPath(root, target);
  const before = fs.lstatSync(target);
  if (!before.isFile() || before.isSymbolicLink()) {
    storeError('A local concierge state file is unsafe.', 'local_concierge_state_file_unsafe');
  }
  if (process.platform === 'win32') return;
  const getuid = process.getuid;
  if (typeof getuid === 'function' && before.uid !== getuid()) {
    storeError('A local concierge state file is not owned by this user.', 'local_concierge_state_file_unsafe');
  }
  if ((before.mode & 0o077) !== 0) {
    fs.chmodSync(target, 0o600);
    const repaired = fs.lstatSync(target);
    if (!repaired.isFile() || repaired.isSymbolicLink() || (repaired.mode & 0o077) !== 0) {
      storeError('A local concierge state file is not owner-only.', 'local_concierge_state_file_unsafe');
    }
  }
}

/**
 * A small cross-process ownership guard around a single campaign write. Node
 * has no portable advisory lock primitive, so use an owner-only O_EXCL lease
 * whose lifetime is just this synchronous durable transaction. A stale lock
 * fails closed rather than letting two coordinators race a dial transition.
 */
function withCampaignLock<T>(root: string, campaignId: string, action: () => T): T {
  const target = lockPath(root, campaignId);
  assertManagedPath(root, target);
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
      storeError('The campaign is being updated by another coordinator.', 'local_concierge_campaign_busy');
    }
    throw error;
  }
  try {
    fs.writeFileSync(descriptor, `${process.pid}\n`, 'utf8');
    fs.fsyncSync(descriptor);
    return action();
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    // We created this exact opaque file under a path that was checked above;
    // unlink only that file and sync its owner directory. If removal fails,
    // future work stops safely with campaign_busy until an operator recovers.
    try {
      const stat = fs.lstatSync(target);
      if (stat.isFile() && !stat.isSymbolicLink()) fs.unlinkSync(target);
      fsyncDirectory(path.dirname(target));
    } catch {
      // Do not mask a successful durable write. The stale lock is fail-closed.
    }
  }
}

function appendFsynced(root: string, filePath: string, line: string): void {
  assertManagedPath(root, filePath);
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(filePath, fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), 0o600);
    if (process.platform !== 'win32') fs.fchmodSync(descriptor, 0o600);
    fs.writeFileSync(descriptor, line, 'utf8');
    fs.fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  fsyncDirectory(path.dirname(filePath));
}

/** Rewind only bytes appended by the transaction that still owns the lock. */
function rollbackEventAppend(root: string, filePath: string, previousSize: number): void {
  if (!Number.isSafeInteger(previousSize) || previousSize < 0) return;
  let descriptor: number | undefined;
  try {
    assertManagedPath(root, filePath);
    descriptor = fs.openSync(filePath, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size < previousSize) return;
    fs.ftruncateSync(descriptor, previousSize);
    fs.fsyncSync(descriptor);
  } catch {
    // If this cannot be proven safe, leave the campaign fail-closed for
    // recovery rather than attempting a broader cleanup.
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* no safe retry is available */ }
    }
  }
  fsyncDirectory(path.dirname(filePath));
}

function revokePersistedAuthority<T extends { status: string; revokedAt: string | null }>(authority: T | null, at: string): T | null {
  if (!authority || authority.status !== 'active') return authority;
  return { ...authority, status: 'revoked', revokedAt: at } as T;
}

function supersedePending<T extends { status: string }>(pending: T | null): T | null {
  if (!pending || (pending.status !== 'pending' && pending.status !== 'approved')) return pending;
  return { ...pending, status: 'superseded' } as T;
}

/**
 * A stop, terminal result, or process recovery is a hard authority boundary.
 * In particular, a persisted proposal is never treated as fresh approval on a
 * later process lifetime. This normalizer runs at every durable write so a
 * buggy future caller cannot leave a live capability attached to an inert
 * campaign state.
 */
function clearTransientAuthority(campaign: LocalConciergeCampaign, at: string): LocalConciergeCampaign {
  if (!['confirmed', 'exhausted', 'stopped', 'failed', 'recovery_required'].includes(campaign.status)) return campaign;
  return {
    ...campaign,
    callAuthority: revokePersistedAuthority(campaign.callAuthority, at),
    commitAuthority: revokePersistedAuthority(campaign.commitAuthority, at),
    pendingCallAuthority: supersedePending(campaign.pendingCallAuthority),
    pendingCommitDecision: supersedePending(campaign.pendingCommitDecision),
  };
}

function authorityStateChanged(left: LocalConciergeCampaign, right: LocalConciergeCampaign): boolean {
  return JSON.stringify({
    pendingCallAuthority: left.pendingCallAuthority,
    callAuthority: left.callAuthority,
    commitAuthority: left.commitAuthority,
    pendingCommitDecision: left.pendingCommitDecision,
  }) !== JSON.stringify({
    pendingCallAuthority: right.pendingCallAuthority,
    callAuthority: right.callAuthority,
    commitAuthority: right.commitAuthority,
    pendingCommitDecision: right.pendingCommitDecision,
  });
}

function quarantineCorrupt(root: string, campaignId: string, target: string, suffix: string): void {
  try {
    const destination = quarantinePath(root, campaignId, suffix);
    ensureManagedDirectory(root, path.dirname(destination));
    assertManagedPath(root, target);
    fs.renameSync(target, destination);
    fsyncDirectory(path.dirname(target));
    fsyncDirectory(path.dirname(destination));
  } catch {
    // A corrupt file must never block recovery with a second throw. The next
    // load returns recovery_required; diagnostics can inspect quarantine.
  }
}

export interface LocalConciergeStore {
  root: string;
  create(campaign: LocalConciergeCampaign): void;
  read(campaignId: string): LocalConciergeCampaign | null;
  readPublic(campaignId: string): PublicCampaignSnapshot | null;
  write(campaign: LocalConciergeCampaign, event: Omit<LocalConciergeEvent, 'schemaVersion' | 'campaignId' | 'sequence' | 'revision' | 'status'>): LocalConciergeCampaign;
  events(campaignId: string, afterSequence?: number): LocalConciergeEvent[];
  listOwned(owner: LocalConciergeCampaign['owner']): PublicCampaignSnapshot[];
  recover(): LocalConciergeCampaign[];
}

/**
 * A narrowly scoped, owner-only, append-event store. Coordinator is the only
 * caller meant to write it; routes/MCP receive public snapshots only.
 */
export function createLocalConciergeStore(options: { root?: string } = {}): LocalConciergeStore {
  const root = rootPath(options.root);
  ensureManagedDirectory(root, root);
  ensureManagedDirectory(root, resolveInside(root, 'campaigns'));
  ensureManagedDirectory(root, resolveInside(root, 'quarantine'));

  const read = (campaignId: string): LocalConciergeCampaign | null => {
    const target = snapshotPath(root, campaignId);
    try {
      assertOwnerOnlyRegularFile(root, target);
      const evidence = readBoundedRegularFile(target, MAX_CAMPAIGN_BYTES);
      const parsed = parseLocalConciergeJson(evidence.bytes.toString('utf8'), MAX_CAMPAIGN_BYTES);
      if (!validCampaign(parsed) || parsed.id !== campaignId) {
        quarantineCorrupt(root, campaignId, target, 'snapshot.invalid.json');
        return null;
      }
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      quarantineCorrupt(root, campaignId, target, 'snapshot.corrupt.json');
      return null;
    }
  };

  const create = (campaign: LocalConciergeCampaign): void => {
    const persisted = clearTransientAuthority(campaign, campaign.updatedAt);
    if (!validCampaign(persisted)) storeError('The campaign snapshot is invalid.', 'local_concierge_campaign_invalid');
    const directory = campaignDir(root, persisted.id);
    ensureManagedDirectory(root, directory);
    withCampaignLock(root, persisted.id, () => {
      const target = snapshotPath(root, persisted.id);
      if (fs.existsSync(target)) storeError('The campaign already exists.', 'local_concierge_campaign_exists');
      atomicWriteJson(target, persisted, 0o600);
      assertOwnerOnlyRegularFile(root, target);
    });
  };

  const write = (
    campaign: LocalConciergeCampaign,
    event: Omit<LocalConciergeEvent, 'schemaVersion' | 'campaignId' | 'sequence' | 'revision' | 'status'>,
  ): LocalConciergeCampaign => {
    const requested = clearTransientAuthority(campaign, campaign.updatedAt);
    if (!validCampaign(requested)) storeError('The campaign snapshot is invalid.', 'local_concierge_campaign_invalid');
    return withCampaignLock(root, requested.id, () => {
      const previous = read(requested.id);
      if (!previous) storeError('The campaign does not exist.', 'local_concierge_campaign_not_found');
      if (previous.revision !== requested.revision - 1) {
        storeError('The campaign revision is stale.', 'local_concierge_campaign_revision_conflict');
      }
      if (requested.nextEventSequence !== previous.nextEventSequence) {
        storeError('The campaign event sequence is stale.', 'local_concierge_campaign_revision_conflict');
      }
      if (previous.nextEventSequence > MAX_EVENT_COUNT) {
        storeError('The campaign event log has reached its bounded limit.', 'local_concierge_event_log_limit');
      }
      const persisted: LocalConciergeCampaign = {
        ...requested,
        nextEventSequence: previous.nextEventSequence + 1,
      };
      const normalizedEvent: LocalConciergeEvent = {
        schemaVersion: 1,
        campaignId: requested.id,
        sequence: previous.nextEventSequence,
        type: typeof event.type === 'string' && /^campaign\.[a-z][a-z0-9._-]{0,70}$/.test(event.type)
          ? event.type
          : (() => storeError('The campaign event type is invalid.', 'local_concierge_event_invalid'))(),
        at: isIso(event.at) ? event.at : (() => storeError('The campaign event time is invalid.', 'local_concierge_event_invalid'))(),
        status: persisted.status,
        revision: persisted.revision,
        data: safeEventData(event.data),
      };
      const serialized = `${JSON.stringify(normalizedEvent)}\n`;
      if (Buffer.byteLength(serialized, 'utf8') > MAX_EVENT_BYTES) storeError('The campaign event is too large.', 'local_concierge_event_too_large');
      const log = eventPath(root, requested.id);
      let previousLogSize = 0;
      try {
        const stat = fs.lstatSync(log);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size + Buffer.byteLength(serialized, 'utf8') > MAX_EVENT_LOG_BYTES) {
          storeError('The campaign event log is unavailable.', 'local_concierge_event_log_limit');
        }
        previousLogSize = stat.size;
        assertOwnerOnlyRegularFile(root, log);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
      }
      const snapshot = snapshotPath(root, requested.id);
      let snapshotReplaced = false;
      try {
        // A two-file transaction cannot be atomically renamed as one unit.
        // If appending the durable event fails, restore the old snapshot before
        // returning the error. A process crash between these fsynced steps is
        // still fail-closed by `recover()` and never resumes a call.
        atomicWriteJson(snapshot, persisted, 0o600);
        assertOwnerOnlyRegularFile(root, snapshot);
        snapshotReplaced = true;
        appendFsynced(root, log, serialized);
      } catch (error) {
        if (snapshotReplaced) {
          rollbackEventAppend(root, log, previousLogSize);
          try {
            atomicWriteJson(snapshot, previous, 0o600);
            assertOwnerOnlyRegularFile(root, snapshot);
          } catch {
            // A failed rollback leaves a durable state that recovery will park
            // rather than treating as a permission to continue any call.
          }
        }
        throw error;
      }
      return persisted;
    });
  };

  const events = (campaignId: string, afterSequence = 0): LocalConciergeEvent[] => {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) storeError('The event cursor is invalid.', 'local_concierge_event_invalid');
    const log = eventPath(root, campaignId);
    let evidence;
    try {
      assertOwnerOnlyRegularFile(root, log);
      evidence = readBoundedRegularFile(log, MAX_EVENT_LOG_BYTES);
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
      quarantineCorrupt(root, campaignId, log, 'events.corrupt.jsonl');
      return [];
    }
    const text = evidence.bytes.toString('utf8');
    if (!text.endsWith('\n')) {
      quarantineCorrupt(root, campaignId, log, 'events.truncated.jsonl');
      return [];
    }
    const lines = text.split('\n').filter(Boolean);
    if (lines.length > MAX_EVENT_COUNT) storeError('The campaign event log is too large.', 'local_concierge_event_log_limit');
    const output: LocalConciergeEvent[] = [];
    let prior = 0;
    for (const line of lines) {
      try {
        const item = parseLocalConciergeJson(line, MAX_EVENT_BYTES);
        if (!validEvent(item, campaignId) || item.sequence <= prior) throw new Error('invalid event');
        prior = item.sequence;
        if (item.sequence > afterSequence) output.push(item);
      } catch {
        quarantineCorrupt(root, campaignId, log, 'events.invalid.jsonl');
        return [];
      }
    }
    return output;
  };

  const readPublic = (campaignId: string): PublicCampaignSnapshot | null => {
    const campaign = read(campaignId);
    return campaign ? toPublicCampaignSnapshot(campaign) : null;
  };

  const listOwned = (owner: LocalConciergeCampaign['owner']): PublicCampaignSnapshot[] => {
    const directory = resolveInside(root, 'campaigns');
    const output: PublicCampaignSnapshot[] = [];
    for (const name of fs.readdirSync(directory).sort()) {
      if (!CAMPAIGN_ID.test(name)) continue;
      const campaign = read(name);
      if (campaign && campaign.owner.provider === owner.provider && campaign.owner.sessionId === owner.sessionId) {
        output.push(toPublicCampaignSnapshot(campaign));
      }
    }
    return output;
  };

  const recover = (): LocalConciergeCampaign[] => {
    const recovered: LocalConciergeCampaign[] = [];
    const directory = resolveInside(root, 'campaigns');
    for (const name of fs.readdirSync(directory).sort()) {
      if (!CAMPAIGN_ID.test(name)) continue;
      const campaign = read(name);
      if (!campaign) continue;
      const now = new Date().toISOString();
      const cleared = clearTransientAuthority(campaign, now);
      if (['confirmed', 'exhausted', 'stopped', 'failed'].includes(campaign.status)) {
        if (authorityStateChanged(campaign, cleared)) {
          write({ ...cleared, revision: campaign.revision + 1, updatedAt: now }, {
            type: 'campaign.authority_revoked', at: now, data: { reason: 'terminal_state' },
          });
        }
        continue;
      }
      const attempts = campaign.attempts.map((attempt) => (
        ['dialing', 'ringing', 'connected', 'conversing', 'ending', 'evaluating'].includes(attempt.status)
          ? { ...attempt, status: 'interrupted_unknown' as const, endedAt: now, disposition: 'interrupted_unknown' as const }
          : attempt
      ));
      if (campaign.status === 'recovery_required') {
        const attemptsChanged = JSON.stringify(attempts) !== JSON.stringify(campaign.attempts);
        if (authorityStateChanged(campaign, cleared) || attemptsChanged) {
          recovered.push(write({
            ...cleared,
            attempts,
            revision: campaign.revision + 1,
            updatedAt: now,
            blockers: [{ code: 'recovery_required', message: 'The prior campaign runtime ended before call state could be proven.' }],
          }, { type: 'campaign.recovery_hardened', at: now, data: { reason: 'restart_or_incomplete_event' } }));
        } else {
          recovered.push(campaign);
        }
        continue;
      }
      const next: LocalConciergeCampaign = {
        ...cleared,
        status: 'recovery_required', attempts, revision: campaign.revision + 1,
        updatedAt: now, blockers: [{ code: 'recovery_required', message: 'The prior campaign runtime ended before call state could be proven.' }],
      };
      recovered.push(write(next, { type: 'campaign.recovery_required', at: now, data: { reason: 'restart_or_incomplete_event' } }));
    }
    return recovered;
  };

  return Object.freeze({ root, create, read, readPublic, write, events, listOwned, recover });
}

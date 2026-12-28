import type { EngineKind } from '@/lib/engines/types';
import type { PlaceAttribution } from './places/types';
import { redactPhoneBearingPublicUrl } from './places/normalize';

/**
 * Versioned, host-owned domain types for Local Business Call Concierge.
 *
 * These types intentionally distinguish public campaign readback from the
 * protected values an eventual native bridge needs. Full phone numbers, raw
 * callee text, payment data, device names and desktop selectors are not domain
 * facts and must never appear in a public snapshot, MCP result or event.
 */

export const LOCAL_CONCIERGE_SCHEMA_VERSION = 1 as const;

export type LocalConciergeCategory =
  | 'hotel'
  | 'restaurant'
  | 'vehicle_service'
  | 'gas_service'
  | 'generic_verification';

export type LocalConciergeIntent = 'verification' | 'reservation';
export type LocalConciergeLanguage = 'en' | 'vi';

/**
 * The discovery workflow and a user-supplied direct number share the same
 * reviewed call-authority state machine, but they do not have the same trust
 * source.  Keep that distinction durable and public so a UI/MCP route cannot
 * accidentally treat a personal number as a Places result.
 */
export type LocalConciergeTargetKind = 'places_discovery' | 'direct_number';

export type CampaignStatus =
  | 'draft'
  | 'needs_input'
  | 'searchable'
  | 'searching'
  | 'candidates_ready'
  | 'awaiting_call_authority'
  | 'running'
  /** Cortex requested the macOS Phone/Continuity handoff after final approval.
   * This never proves dialing, ringing, connection, or completion. */
  | 'handoff_dispatched'
  | 'awaiting_commit_decision'
  | 'confirmed'
  | 'exhausted'
  | 'stopped'
  | 'failed'
  | 'recovery_required';

export type AttemptStatus =
  | 'planned'
  | 'preparing_audio'
  | 'dialing'
  | 'ringing'
  | 'connected'
  | 'conversing'
  | 'ending'
  | 'evaluating'
  /** A one-way macOS external-app handoff was dispatched after a final click.
   * Cortex cannot observe the resulting Apple Phone/FaceTime call. */
  | 'external_handoff_dispatched'
  | 'confirmed'
  | 'available_needs_commit'
  | 'unavailable'
  | 'no_answer'
  | 'busy'
  | 'ivr_blocked'
  | 'wrong_number'
  | 'language_mismatch'
  | 'declined_automation'
  | 'terms_outside_authority'
  | 'transport_error'
  | 'inconclusive'
  | 'interrupted_unknown'
  | 'stopped'
  | 'failed';

export type AttemptDisposition = Extract<AttemptStatus,
  | 'confirmed'
  | 'available_needs_commit'
  | 'unavailable'
  | 'no_answer'
  | 'busy'
  | 'ivr_blocked'
  | 'wrong_number'
  | 'language_mismatch'
  | 'declined_automation'
  | 'terms_outside_authority'
  | 'transport_error'
  | 'external_handoff_dispatched'
  | 'inconclusive'
  | 'interrupted_unknown'
  | 'stopped'
  | 'failed'
>;

export interface LocalConciergeCoordinates {
  latitude: number;
  longitude: number;
}

export type CampaignLocation =
  | {
      kind: 'explicit_area';
      label: string;
      countryCode: string;
      coordinates?: LocalConciergeCoordinates;
    }
  | {
      kind: 'coordinates';
      latitude: number;
      longitude: number;
      label?: string;
      countryCode: string;
    }
  | {
      kind: 'approved_current_location';
      approvedAt: number;
      latitude: number;
      longitude: number;
      countryCode: string;
    };

export interface MoneyBound {
  amountMinor: number;
  currency: string;
}

export interface PricePolicy {
  maximumTotal?: MoneyBound;
  taxIncluded?: boolean;
  maximumDeposit?: MoneyBound;
}

export interface CancellationPolicy {
  /** ISO-8601 instant, or `unknown_accepted` only when the user explicitly accepted it. */
  deadline?: string;
  allowUnknown?: boolean;
}

export interface HotelTemplate {
  kind: 'hotel';
  checkInAt: string;
  checkOutAt: string;
  roomCount: number;
  guestCount: number;
  bedRequirement: 'king' | 'queen' | 'double' | 'twin' | 'any';
  requiredAmenities: string[];
  preferredAmenities: string[];
  price: PricePolicy;
  cancellation: CancellationPolicy;
  /** Protected identity, accepted only through a host/UI boundary. */
  guestName?: string;
  /** Protected contact, accepted only through a host/UI boundary. */
  callbackNumber?: string;
}

export interface RestaurantTemplate {
  kind: 'restaurant';
  reservationAt: string;
  partySize: number;
  requiredSeating: 'indoor' | 'outdoor' | 'either';
  preferredSeating?: 'indoor' | 'outdoor';
  dietaryRequirements: string[];
  price: PricePolicy;
  cancellation: CancellationPolicy;
  guestName?: string;
  callbackNumber?: string;
}

export interface VerificationQuestion {
  id: string;
  /** A fixed reviewed question/criterion identifier, never model-authored prose. */
  prompt: string;
  required: boolean;
}

export interface VerificationCriterion {
  id: string;
  description: string;
}

export interface GenericVerificationTemplate {
  kind: 'generic_verification';
  questions: VerificationQuestion[];
  successCriteria: VerificationCriterion[];
}

export interface ServiceVerificationTemplate {
  kind: 'gas_service' | 'vehicle_service';
  service: string;
  questions: VerificationQuestion[];
  successCriteria: VerificationCriterion[];
}

export type CampaignTemplate =
  | HotelTemplate
  | RestaurantTemplate
  | GenericVerificationTemplate
  | ServiceVerificationTemplate;

export interface CampaignSpec {
  schemaVersion: typeof LOCAL_CONCIERGE_SCHEMA_VERSION;
  category: LocalConciergeCategory;
  intent: LocalConciergeIntent;
  timezone: string;
  location: CampaignLocation;
  radiusMeters: number;
  preferredLanguage: LocalConciergeLanguage;
  callBudget: {
    maxAttempts: number;
    maxTotalCallDurationMs: number;
    allowBusyOrNoAnswerRetry: boolean;
  };
  timeBudget: { maxWallClockMs: number };
  contactWindow: { kind: 'anytime' } | { kind: 'local_window'; startMinute: number; endMinute: number };
  /** Host/UI-only caller identity. A provider MCP can never submit it. */
  caller?: { displayName?: string; callbackNumber?: string };
  template: CampaignTemplate;
}

export interface CampaignOwner {
  provider: EngineKind;
  sessionId: string;
}

/** A digest of an actual user message, minted only by a host session route. */
export interface UserIntentEvidence {
  id: string;
  campaignId: string | null;
  owner: CampaignOwner;
  turnId: string;
  messageDigest: string;
  createdAt: string;
  /** Whether the actual text contained a narrow, explicit call instruction. */
  explicitCallConsent: boolean;
}

/**
 * A server-minted record of a deliberate click on one rendered call proposal.
 * This is not user/model prose and is never accepted from an MCP tool or
 * persisted as a raw session identifier. Its opaque digest is the only value
 * retained by the matching authority/proposal pair.
 */
export interface RendererCallApprovalEvidence {
  id: string;
  source: 'renderer_exact_proposal_click';
  campaignId: string;
  proposalId: string;
  owner: CampaignOwner;
  createdAt: string;
  evidenceDigest: string;
}

export type AuthorityStatus = 'active' | 'consumed' | 'revoked' | 'expired';

export interface CallAuthority {
  id: string;
  campaignId: string;
  owner: CampaignOwner;
  intentEvidenceDigest: string;
  candidateSetVersion: number;
  candidateIds: string[];
  maxAttempts: number;
  maxTotalCallDurationMs: number;
  disclosureMode: 'automation_disclosed' | 'human_assisted';
  permittedPiiKeys: Array<'caller.displayName' | 'caller.callbackNumber' | 'template.guestName'>;
  termsHash: string;
  createdAt: string;
  expiresAt: string;
  status: AuthorityStatus;
  consumedAt: string | null;
  revokedAt: string | null;
}

/**
 * A reviewable call proposal. Unlike CallAuthority this record has no power to
 * place a call. It is intentionally persisted so a renderer can show exactly
 * what needs a fresh, explicit user approval after an ordinary provider turn
 * has ended.
 */
export interface PendingCallAuthority {
  id: string;
  campaignId: string;
  owner: CampaignOwner;
  intentEvidenceDigest: string;
  candidateSetVersion: number;
  candidateIds: string[];
  maxAttempts: number;
  maxTotalCallDurationMs: number;
  disclosureMode: CallAuthority['disclosureMode'];
  permittedPiiKeys: CallAuthority['permittedPiiKeys'];
  termsHash: string;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'declined' | 'expired' | 'superseded';
  approvalEvidenceDigest: string | null;
}

export interface CommitAuthority {
  id: string;
  campaignId: string;
  owner: CampaignOwner;
  candidateId: string;
  /** Hash of the exact normalized material terms. */
  termsHash: string;
  allowedTotal: MoneyBound | null;
  allowedDeposit: MoneyBound | null;
  cancellationDeadline: string | null;
  permittedPiiKeys: Array<'caller.displayName' | 'caller.callbackNumber' | 'template.guestName'>;
  createdAt: string;
  expiresAt: string;
  status: AuthorityStatus;
  consumedAt: string | null;
  revokedAt: string | null;
}

export interface PendingCommitDecision {
  id: string;
  campaignId: string;
  candidateId: string;
  termsHash: string;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'declined' | 'expired' | 'superseded';
  decisionEvidenceDigest: string | null;
}

/**
 * Candidate data retained in the owner-only campaign snapshot.
 *
 * `phoneHash` is an opaque, locally salted deduplication fingerprint. It is
 * not a dial target, but it is still unnecessary correlation material for a
 * renderer or provider MCP, so public snapshots deliberately omit it.
 */
export interface StoredCampaignCandidate {
  id: string;
  /** `direct_number` is a host-staged user target, never a directory result. */
  provider: 'google_places' | 'fixture' | 'direct_number';
  providerPlaceId: string;
  displayName: string;
  formattedAddress: string | null;
  primaryType: string | null;
  businessStatus: 'operational' | 'temporarily_closed' | 'permanently_closed' | 'unknown';
  openingConfidence: 'open' | 'closed' | 'unknown';
  websiteUrl: string | null;
  mapsUrl: string | null;
  rating: number | null;
  ratingCount: number | null;
  priceLevel: number | null;
  /** Masked public display only; never a dialable number. */
  phoneMasked: string | null;
  /** HMAC salted in the host; it is never returned by a public snapshot. */
  phoneHash: string | null;
  distanceMeters: number | null;
  rankScore: number;
  rankReasons: string[];
  attribution: PlaceAttribution;
}

/**
 * Candidate data that a renderer/MCP may read. Provider place IDs are useful
 * only to the server-side Places adapter and can be an unreviewed external
 * string, so they are not part of the public capability either.
 */
export type PublicCampaignCandidate = Omit<StoredCampaignCandidate, 'phoneHash' | 'providerPlaceId'>;

export interface ProtectedCampaignCandidate extends StoredCampaignCandidate {
  /** Process-memory only during this foundation. Never written to campaign.json. */
  normalizedPhone: string;
}

export interface SafeAttemptFact {
  key:
    | 'availability'
    | 'price_minor'
    | 'currency'
    | 'deposit_minor'
    | 'cancellation_deadline'
    | 'confirmation_code'
    | 'staff_name'
    | 'reservation_acknowledged'
    | 'unknown_accepted';
  value: string | number | boolean;
}

export interface CampaignAttempt {
  id: string;
  campaignId: string;
  candidateId: string;
  phoneHash: string;
  status: AttemptStatus;
  startedAt: string | null;
  endedAt: string | null;
  facts: SafeAttemptFact[];
  /** Bounded, redacted summary only. */
  summary: string | null;
  nativeOperationId: string | null;
  disposition: AttemptDisposition | null;
}

export interface CampaignBlocker {
  code: string;
  message: string;
}

/**
 * Boolean-only record of identity availability. The actual caller/guest name
 * and callback number are held only by a future authenticated native bridge
 * for the lifetime of one operation; campaign persistence never stores them.
 */
export interface CampaignProtectedContext {
  hasCallerDisplayName: boolean;
  hasCallerCallbackNumber: boolean;
  hasTemplateGuestName: boolean;
  hasTemplateCallbackNumber: boolean;
}

export interface LocalConciergeCampaign {
  schemaVersion: typeof LOCAL_CONCIERGE_SCHEMA_VERSION;
  id: string;
  owner: CampaignOwner;
  /**
   * Optional only for safe reads of pre-target-kind v1 state. Every newly
   * created campaign writes it; a missing legacy value is Places discovery.
   */
  targetKind?: LocalConciergeTargetKind;
  spec: CampaignSpec;
  status: CampaignStatus;
  revision: number;
  candidateSetVersion: number;
  candidates: StoredCampaignCandidate[];
  attempts: CampaignAttempt[];
  protectedContext: CampaignProtectedContext;
  intentEvidence: UserIntentEvidence;
  pendingCallAuthority: PendingCallAuthority | null;
  callAuthority: CallAuthority | null;
  commitAuthority: CommitAuthority | null;
  pendingCommitDecision: PendingCommitDecision | null;
  blockers: CampaignBlocker[];
  createdAt: string;
  updatedAt: string;
  terminalAt: string | null;
  nextEventSequence: number;
}

export interface LocalConciergeEvent {
  schemaVersion: typeof LOCAL_CONCIERGE_SCHEMA_VERSION;
  campaignId: string;
  sequence: number;
  type: string;
  at: string;
  status: CampaignStatus;
  revision: number;
  /** Sanitized, bounded facts only. */
  data: Record<string, string | number | boolean | null>;
}

export interface PublicCampaignSnapshot {
  id: string;
  /** Session ownership remains host-only; public readers only need provider. */
  owner: Pick<CampaignOwner, 'provider'>;
  /** Whether candidates came from Places discovery or one direct user number. */
  targetKind: LocalConciergeTargetKind;
  category: LocalConciergeCategory;
  intent: LocalConciergeIntent;
  status: CampaignStatus;
  revision: number;
  candidateSetVersion: number;
  candidates: PublicCampaignCandidate[];
  attempts: Array<Pick<CampaignAttempt, 'id' | 'candidateId' | 'status' | 'startedAt' | 'endedAt' | 'facts' | 'summary' | 'disposition'>>;
  protectedContext: Pick<CampaignProtectedContext, 'hasCallerDisplayName' | 'hasTemplateGuestName'>;
  blockers: CampaignBlocker[];
  pendingCallAuthority: Pick<PendingCallAuthority, 'id' | 'candidateSetVersion' | 'candidateIds' | 'maxAttempts' | 'maxTotalCallDurationMs' | 'disclosureMode' | 'expiresAt' | 'status'> | null;
  callAuthority: Pick<CallAuthority, 'id' | 'candidateSetVersion' | 'candidateIds' | 'maxAttempts' | 'maxTotalCallDurationMs' | 'expiresAt' | 'status'> | null;
  pendingCommitDecision: Pick<PendingCommitDecision, 'id' | 'candidateId' | 'termsHash' | 'expiresAt' | 'status'> | null;
  createdAt: string;
  updatedAt: string;
  terminalAt: string | null;
  nextEventSequence: number;
}

/**
 * The browser campaign surface has a stricter privacy contract than the
 * generic host/MCP snapshot. In particular it receives neither an attempt
 * summary nor structured facts: a staff name or booking evidence may be safe
 * for the owner-only domain but is unnecessary for status/Stop/proposal UI.
 */
export interface LocalConciergeRendererCampaignSnapshot extends Omit<PublicCampaignSnapshot, 'attempts'> {
  attempts: Array<Pick<CampaignAttempt,
    'id' | 'candidateId' | 'status' | 'startedAt' | 'endedAt' | 'disposition'
  >>;
}

/**
 * Transient, renderer-safe state for the owner-bound business Realtime
 * control. It intentionally does not expose an attempt id, bearer, route,
 * device, call state, or raw media evidence. The optional lifecycle bits are
 * content-free renderer observations used only to distinguish muted startup
 * from an active media route and observed model output energy.
 */
export interface LocalConciergeBusinessRealtimeStatus {
  state: 'unavailable' | 'ready_after_manual_connection' | 'ready_for_automatic_call' | 'starting' | 'active_muted' | 'active' | 'stopping';
  canStart: boolean;
  canStop: boolean;
  muted: boolean;
  /** Present only after the renderer has reported the exact WebRTC media gate. */
  mediaConnected?: boolean;
  /** Present only after the renderer observed non-zero inbound model audio energy. */
  outputEnergyObserved?: boolean;
}

/**
 * Process-local handoff from the host coordinator to the one app-level
 * renderer supervisor. This is deliberately not a campaign projection: the
 * exact owner is present only so the renderer can consume the already-bound
 * media grant. `nativeConnected` is a one-bit host gate, not Phone call-state
 * detail: phone, purpose, attempt, native operation, and device details
 * remain absent.
 */
export interface LocalConciergeAutomaticRealtimePending {
  owner: CampaignOwner;
  campaignId: string;
  /** Native phone surface selected by the Electron host for this process. */
  phonePlatform: 'macos' | 'windows';
  /** Start of the exact, already-authorized native dialing attempt. */
  dialStartedAt: string;
  /** True only after the host observed this exact native Phone operation connected. */
  nativeConnected: boolean;
  /** Set when `nativeConnected` is only the development speech assumption. */
  answerAssumed?: boolean;
  /** Omitted is the established outbound business-call flow. */
  callKind?: 'outbound-business' | 'windows-inbound';
}

export const TERMINAL_CAMPAIGN_STATUSES: ReadonlySet<CampaignStatus> = new Set([
  'confirmed', 'exhausted', 'stopped', 'failed', 'handoff_dispatched',
]);

export const TERMINAL_ATTEMPT_STATUSES: ReadonlySet<AttemptStatus> = new Set([
  'confirmed', 'available_needs_commit', 'unavailable', 'no_answer', 'busy',
  'ivr_blocked', 'wrong_number', 'language_mismatch', 'declined_automation',
  'terms_outside_authority', 'transport_error', 'inconclusive',
  'interrupted_unknown', 'external_handoff_dispatched', 'stopped', 'failed',
]);

export function isTerminalCampaignStatus(status: CampaignStatus): boolean {
  return TERMINAL_CAMPAIGN_STATUSES.has(status);
}

export function toPublicCampaignSnapshot(campaign: LocalConciergeCampaign): PublicCampaignSnapshot {
  return {
    id: campaign.id,
    owner: { provider: campaign.owner.provider },
    targetKind: campaign.targetKind || 'places_discovery',
    category: campaign.spec.category,
    intent: campaign.spec.intent,
    status: campaign.status,
    revision: campaign.revision,
    candidateSetVersion: campaign.candidateSetVersion,
    // Defensive projection rather than returning the stored array by
    // reference: a coordinator may hold a ProtectedCampaignCandidate in an
    // in-memory collection while it prepares an opaque native operation.
    // Structural TypeScript assignment must never turn that process-only phone
    // value into a JSON/MCP/UI leak.
    candidates: campaign.candidates.map((candidate) => ({
      id: candidate.id,
      provider: candidate.provider,
      displayName: candidate.displayName,
      formattedAddress: candidate.formattedAddress,
      primaryType: candidate.primaryType,
      businessStatus: candidate.businessStatus,
      openingConfidence: candidate.openingConfidence,
      // A caller may hand us an in-memory protected candidate (or malformed
      // old state) despite the normal coordinator/store boundary. Redact URLs
      // again at the public projection so they cannot become an alternate raw
      // phone carrier.
      websiteUrl: redactPhoneBearingPublicUrl(candidate.websiteUrl),
      mapsUrl: redactPhoneBearingPublicUrl(candidate.mapsUrl),
      rating: candidate.rating,
      ratingCount: candidate.ratingCount,
      priceLevel: candidate.priceLevel,
      phoneMasked: candidate.phoneMasked,
      distanceMeters: candidate.distanceMeters,
      rankScore: candidate.rankScore,
      rankReasons: [...candidate.rankReasons],
      attribution: { ...candidate.attribution },
    })),
    attempts: campaign.attempts.map(({ id, candidateId, status, startedAt, endedAt, facts, summary, disposition }) => ({
      id, candidateId, status, startedAt, endedAt,
      facts: facts.map((fact) => ({ ...fact })),
      summary, disposition,
    })),
    protectedContext: {
      hasCallerDisplayName: campaign.protectedContext.hasCallerDisplayName,
      hasTemplateGuestName: campaign.protectedContext.hasTemplateGuestName,
    },
    blockers: campaign.blockers.map((blocker) => ({ ...blocker })),
    pendingCallAuthority: campaign.pendingCallAuthority ? {
      id: campaign.pendingCallAuthority.id,
      candidateSetVersion: campaign.pendingCallAuthority.candidateSetVersion,
      candidateIds: [...campaign.pendingCallAuthority.candidateIds],
      maxAttempts: campaign.pendingCallAuthority.maxAttempts,
      maxTotalCallDurationMs: campaign.pendingCallAuthority.maxTotalCallDurationMs,
      disclosureMode: campaign.pendingCallAuthority.disclosureMode,
      expiresAt: campaign.pendingCallAuthority.expiresAt,
      status: campaign.pendingCallAuthority.status,
    } : null,
    callAuthority: campaign.callAuthority ? {
      id: campaign.callAuthority.id,
      candidateSetVersion: campaign.callAuthority.candidateSetVersion,
      candidateIds: [...campaign.callAuthority.candidateIds],
      maxAttempts: campaign.callAuthority.maxAttempts,
      maxTotalCallDurationMs: campaign.callAuthority.maxTotalCallDurationMs,
      expiresAt: campaign.callAuthority.expiresAt,
      status: campaign.callAuthority.status,
    } : null,
    pendingCommitDecision: campaign.pendingCommitDecision ? {
      id: campaign.pendingCommitDecision.id,
      candidateId: campaign.pendingCommitDecision.candidateId,
      termsHash: campaign.pendingCommitDecision.termsHash,
      expiresAt: campaign.pendingCommitDecision.expiresAt,
      status: campaign.pendingCommitDecision.status,
    } : null,
    createdAt: campaign.createdAt,
    updatedAt: campaign.updatedAt,
    terminalAt: campaign.terminalAt,
    nextEventSequence: campaign.nextEventSequence,
  };
}

/**
 * Project a public snapshot once more for the loopback renderer. Keep this
 * reducer close to the canonical public projection so new attempt fields do
 * not accidentally flow into a browser response by structural assignment.
 */
export function toLocalConciergeRendererCampaignSnapshot(
  campaign: PublicCampaignSnapshot,
): LocalConciergeRendererCampaignSnapshot {
  return {
    ...campaign,
    candidates: campaign.candidates.map((candidate) => ({
      ...candidate,
      rankReasons: [...candidate.rankReasons],
      attribution: { ...candidate.attribution },
    })),
    attempts: campaign.attempts.map(({ id, candidateId, status, startedAt, endedAt, disposition }) => ({
      id, candidateId, status, startedAt, endedAt, disposition,
    })),
    blockers: campaign.blockers.map((blocker) => ({ ...blocker })),
    pendingCallAuthority: campaign.pendingCallAuthority ? {
      ...campaign.pendingCallAuthority,
      candidateIds: [...campaign.pendingCallAuthority.candidateIds],
    } : null,
    callAuthority: campaign.callAuthority ? {
      ...campaign.callAuthority,
      candidateIds: [...campaign.callAuthority.candidateIds],
    } : null,
    pendingCommitDecision: campaign.pendingCommitDecision ? { ...campaign.pendingCommitDecision } : null,
  };
}

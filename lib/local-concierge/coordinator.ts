import { randomBytes, randomUUID } from 'node:crypto';
import {
  approvePendingCallAuthority,
  approvePendingCallAuthorityFromRenderer,
  consumeCallAuthority,
  createCallAuthority,
  directCallBriefWithSpeechLanguageContext,
  createPendingCallAuthority,
  createUserIntentEvidence,
  revokeAuthority,
  validateCallAuthority,
} from './authority';
import { logCallFailure } from './call-log';
import { publishLocalConciergeEvent } from './events';
import { localConciergeFeatureFlags } from './feature-flags';
import {
  createLocalConciergeNativeBridge,
  LocalConciergeNativeBridgeError,
  localConciergeNativeBridge,
  type LocalConciergeNativeBridge,
  type LocalConciergeNativeCallStatus,
  type LocalConciergeOpaqueOperation,
} from './native-bridge';
import {
  macosContinuityCapabilityKeyFromEnvironment,
  mintMacosContinuityCapability,
} from './macos-continuity-capability';
import {
  BUSINESS_CALL_REALTIME_ATTEMPT_TOKEN_PREFIX,
  consumeBusinessCallRealtimeAttempt,
  mintBusinessCallRealtimeAttempt,
  revokeBusinessCallRealtimeAttempts,
  type BusinessCallRealtimeAttemptLease,
  type BusinessCallRealtimeAttemptRegistry,
} from './business-realtime-attempt';
import {
  readBusinessCallResult,
  revokeBusinessCallResult,
} from '@/lib/voice/business-call-result';
import {
  assertLocalConciergeSpecAllowed,
  contactWindowAllowsNow,
  hasRequiredReservationIdentity,
} from './policy';
import { resolveCampaignTransition, type CampaignTransitionEvent } from './state-machine';
import type { LocalConciergeStore } from './store';
import {
  LOCAL_CONCIERGE_SCHEMA_VERSION,
  isTerminalCampaignStatus,
  TERMINAL_ATTEMPT_STATUSES,
  toPublicCampaignSnapshot,
  type CallAuthority,
  type CampaignAttempt,
  type CampaignOwner,
  type CampaignSpec,
  type LocalConciergeCampaign,
  type LocalConciergeAutomaticRealtimePending,
  type LocalConciergeBusinessRealtimeStatus,
  type LocalConciergeEvent,
  type PendingCallAuthority,
  type PendingCommitDecision,
  type ProtectedCampaignCandidate,
  type PublicCampaignSnapshot,
  type UserIntentEvidence,
} from './types';
import {
  containsUnmaskedPhoneLikeValue,
  maskedPhone,
  normalizePublicBusinessPhone,
  redactPhoneBearingPublicUrl,
  saltedPhoneHash,
} from './places/normalize';
import { GooglePlacesAdapter, deriveEphemeralPhoneHashSalt, googlePlacesKeyFromEnvironment } from './places/google';
import { DIRECT_NUMBER_ATTRIBUTION, type PlaceCandidate, type PlacesAdapter, type SearchArea } from './places/types';

const MAX_CANDIDATES = 20;
const AUTHORITY_PROPOSAL_LIFETIME_MS = 30 * 60_000;
// A conversing call is observed until it ends. The poll is cheap host status,
// not an accessibility traversal, and the cap only bounds a watcher whose call
// somehow never reports an end.
const CONVERSING_CALL_END_POLL_MS = 2_000;
const CONVERSING_CALL_END_MAX_MS = 20 * 60_000;
const LEASE_KEY = '__cortexLocalConciergeCampaignLease';
const PROTECTED_CANDIDATES_KEY = '__cortexLocalConciergeProtectedCandidates';
const DIRECT_PHONE_NUMBER = /^\+[1-9][0-9]{7,14}$/;
const DIRECT_PURPOSE_UNSAFE = /[\p{Cc}\p{Cf}]/u;
// A direct-number purpose is temporary user text, not a general task prompt.
// Refuse classes that would make a future call materially higher-risk until a
// dedicated reviewed policy exists. The error is intentionally generic.
const DIRECT_PURPOSE_BLOCKED = /(?:\b(?:emergency|ambulance|police|fire|bank|financial|loan|debt|legal|lawyer|court|medical|prescription|government|immigration|password|passcode|pin|otp|one[ -]?time|verification code|card|cvv|cvc|passport|national[ -]?id)\b)/iu;
const DIRECT_PURPOSE_URL = /(?:https?:\/\/|www\.)/iu;
const AUTOMATIC_REALTIME_READY_BLOCKERS: ReadonlySet<string> = new Set([
  'automatic_phone_preanswer_ready',
  'automatic_phone_link_preanswer_ready',
  'automatic_phone_connected',
  'automatic_callee_speech_observed',
]);
const DIRECT_PURPOSE_PHONE = /(?:\+|00)?\d(?:[\s().-]*\d){7,14}/u;
const DIRECT_PURPOSE_EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu;
// A future host may hand the renderer a one-time media bootstrap, but that
// value must remain an opaque base64url-like handle. It is never a route,
// device name, receipt, bearer registry token, or persisted campaign value.
const OPAQUE_MEDIA_BOOTSTRAP = /^[A-Za-z0-9_-]{16,1024}$/;
// The renderer completion notification, the server-held agent-tool handoff,
// and an explicit user Stop can all arrive during the same goodbye tail. Keep
// one mutable terminal flight per owned campaign so they share cleanup. Stop
// upgrades the intent synchronously and therefore wins whenever it arrives
// before the durable terminal transition.
const BUSINESS_CALL_TERMINAL_FLIGHTS_KEY = '__cortexLocalConciergeBusinessCallTerminalFlights';

type LocalConciergePhonePlatform = 'macos' | 'windows';

interface LocalConciergePhonePlatformConfig {
  phoneAppLabel: string;
  automationFlag: 'phoneAutomation' | 'windowsPhoneAutomation';
  nativeUnavailableCode: string;
  nativeUnknownCode: string;
  nativeBusyCode: string;
  notReadyCode: string;
  dialTransport: string;
  dialingBlockerCode: string;
  handoffTransport: string;
  handoffEventPrefix: string;
  handoffUnknownCode: string;
  handoffUnavailableCode: string;
  handoffNotReadyCode: string;
}

const LOCAL_CONCIERGE_PHONE_PLATFORM_CONFIG: Readonly<Record<LocalConciergePhonePlatform, LocalConciergePhonePlatformConfig>> = Object.freeze({
  macos: Object.freeze({
    phoneAppLabel: 'macOS Phone',
    automationFlag: 'phoneAutomation',
    nativeUnavailableCode: 'local_concierge_macos_handoff_unavailable',
    nativeUnknownCode: 'local_concierge_macos_handoff_unknown',
    nativeBusyCode: 'local_concierge_macos_phone_busy',
    notReadyCode: 'local_concierge_macos_handoff_not_ready',
    dialTransport: 'macos_phone_accessibility',
    dialingBlockerCode: 'automatic_phone_dialing',
    handoffTransport: 'macos_continuity',
    handoffEventPrefix: 'campaign.macos_phone_handoff',
    handoffUnknownCode: 'local_concierge_macos_handoff_unknown',
    handoffUnavailableCode: 'local_concierge_macos_handoff_unavailable',
    handoffNotReadyCode: 'local_concierge_macos_handoff_not_ready',
  }),
  windows: Object.freeze({
    phoneAppLabel: 'Windows Phone Link',
    automationFlag: 'windowsPhoneAutomation',
    nativeUnavailableCode: 'local_concierge_phone_link_handoff_unavailable',
    nativeUnknownCode: 'local_concierge_phone_link_handoff_unknown',
    nativeBusyCode: 'local_concierge_phone_link_busy',
    notReadyCode: 'local_concierge_phone_link_handoff_not_ready',
    dialTransport: 'windows_phone_link_automation',
    dialingBlockerCode: 'automatic_phone_link_dialing',
    handoffTransport: 'windows_phone_link',
    handoffEventPrefix: 'campaign.windows_phone_link_handoff',
    handoffUnknownCode: 'local_concierge_phone_link_handoff_unknown',
    handoffUnavailableCode: 'local_concierge_phone_link_handoff_unavailable',
    handoffNotReadyCode: 'local_concierge_phone_link_handoff_not_ready',
  }),
});

function localConciergePhonePlatformForProcess(): LocalConciergePhonePlatform {
  return process.platform === 'win32' ? 'windows' : 'macos';
}

type BusinessCallTerminalIntent = 'completion' | 'stop';

interface BusinessCallTerminalFlight {
  intent: BusinessCallTerminalIntent;
  promise: Promise<PublicCampaignSnapshot> | null;
  /** One exact media-stop/native-hangup sequence, shared by every terminal caller. */
  cleanup: Promise<void> | null;
}

// Do not inline this comparison at every asynchronous boundary. TypeScript
// correctly narrows a direct property check within one turn, but a concurrent
// Stop intentionally mutates this flight while cleanup is awaited.
function businessCallTerminalStopRequested(flight: BusinessCallTerminalFlight): boolean {
  return flight.intent === 'stop';
}

function businessCallTerminalFlights(): Map<string, BusinessCallTerminalFlight> {
  const root = globalThis as typeof globalThis & {
    [BUSINESS_CALL_TERMINAL_FLIGHTS_KEY]?: Map<string, BusinessCallTerminalFlight>;
  };
  root[BUSINESS_CALL_TERMINAL_FLIGHTS_KEY] ||= new Map();
  return root[BUSINESS_CALL_TERMINAL_FLIGHTS_KEY]!;
}

function businessCallTerminalFlightKey(owner: CampaignOwner, campaignId: string): string {
  return `${owner.provider}\u0000${owner.sessionId}\u0000${campaignId}`;
}

interface DirectCallTarget {
  owner: CampaignOwner;
  candidateId: string;
  normalizedPhone: string;
  purpose: string;
  /** Owner-only, process-local text for the one explicit renderer review. */
  reviewPurpose: string;
}

/**
 * Process-local cancellation point for the narrow interval before Electron is
 * asked to open the external Phone surface. Once the host request has started
 * macOS may already display a system UI, so Stop must not falsely claim it
 * closed a call Cortex cannot control.
 */
interface PendingMacosHandoff {
  cancelled: boolean;
  dispatched: boolean;
}

/**
 * Host-only proof returned by a future reviewed call-media host.  Both values
 * are opaque SHA-256 digests; a renderer, campaign record, and event never
 * receive a device id, PCM handle, phone number, route, or receipt.
 */
export interface LocalConciergeBusinessRealtimeRouteProof {
  nativeRouteDigest: string;
  nativeReceiptDigest: string;
}

/** The only opaque scope an eventual Realtime/media host may receive. */
export interface LocalConciergeBusinessRealtimeScope {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
}

/**
 * Deliberately narrow host-only seam. It is not a renderer API and does not
 * route through `/api/voice/realtime`: implementation ownership remains with
 * a future reviewed native/media host. `startMuted` must leave model audio
 * muted until another explicit, separately reviewed user action exists.
 */
export interface LocalConciergeBusinessRealtimeAdapter {
  prepare(input: LocalConciergeBusinessRealtimeScope & { signal: AbortSignal }): Promise<LocalConciergeBusinessRealtimeRouteProof>;
  startMuted(input: {
    lease: BusinessCallRealtimeAttemptLease;
    /**
     * Host-only direct-call purpose, kept in process memory only after the
     * exact external handoff. It is never a renderer/API/store/event field.
     */
    callBrief: string;
    /** Inbound uses the same direction-agnostic media route with a distinct server policy. */
    kind?: 'business' | 'inbound';
    signal: AbortSignal;
  }): Promise<{
    muted: true;
    /** Optional opaque, one-time renderer handoff. Never persist or replay it. */
    mediaBootstrap?: string;
  }>;
  stop(input: LocalConciergeBusinessRealtimeScope): Promise<void>;
}

export interface LocalConciergeBusinessRealtimeStartResult {
  campaign: PublicCampaignSnapshot;
  callAudio: LocalConciergeBusinessRealtimeStatus;
  /** Present only on the first successful adapter start, if the host supplied one. */
  mediaBootstrap?: string;
}

interface ActiveBusinessRealtime {
  scope: LocalConciergeBusinessRealtimeScope;
  phase: 'starting' | 'active_muted' | 'active' | 'stopping';
  abortController: AbortController;
  startInvoked: boolean;
  stopRequested: boolean;
  stopPromise: Promise<void> | null;
  mediaConnected: boolean;
  audioActive: boolean;
  outputEnergyObserved: boolean;
  /** Content-free, process-local proof bound to this exact media scope. */
  firstCalleeSpeechObserved: boolean;
}

export class LocalConciergeCoordinatorError extends Error {
  constructor(message: string, readonly code = 'local_concierge_coordinator_error') {
    super(message);
    this.name = 'LocalConciergeCoordinatorError';
  }
}

function coordinatorError(message: string, code?: string): never {
  throw new LocalConciergeCoordinatorError(message, code);
}

/**
 * Name the readiness rows that are not passing, for a refusal message.
 *
 * Row keys and blocker codes are fixed enums validated by the native bridge, so
 * this carries no target, transcript, or host detail. It is bounded to the first
 * few rows: the point is to say which check to fix, not to dump readiness.
 */
const READINESS_FAILURE_DETAILS: Readonly<Record<string, string>> = Object.freeze({
  windows_call_audio_profile_not_selected:
    'windows_call_audio_profile_not_selected (set CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1)',
  windows_call_audio_engine_bus_readback_failed:
    'windows_call_audio_engine_bus_readback_failed (VoiceMeeter bus routing did not read back as configured)',
});

const AUTOMATIC_DIAL_FAILURE_DETAILS: Readonly<Record<string, string>> = Object.freeze({
  phone_link_window_unavailable: 'Phone Link was unavailable during digit entry.',
  phone_link_focus_failed: 'Phone Link could not receive keyboard focus.',
  phone_link_window_focus_failed: 'Phone Link could not be brought to the foreground.',
  phone_link_keyboard_focus_failed: 'Phone Link did not confirm keyboard focus on the fixed control.',
  phone_link_keyboard_control_unavailable: 'The fixed Phone Link keypad control was unavailable.',
  phone_key_input_failed: 'Phone Link did not accept the fixed keyboard input.',
  phone_keypad_digit_failed: 'A Phone Link keypad digit was unavailable.',
  phone_accumulator_unavailable: 'Phone Link did not expose its dialer accumulator.',
  phone_accumulator_clear_failed: 'Phone Link could not clear the existing dialer input.',
  phone_accumulator_clear_timeout: 'Phone Link did not confirm that the existing dialer input was cleared.',
  phone_accumulator_not_empty: 'Phone Link still reported dialer input after cleanup.',
  phone_accumulator_update_timeout: 'Phone Link did not confirm a keypad digit after keyboard input.',
  phone_accumulator_mismatch: 'Phone Link reported dialer input different from the fixed sequence.',
  phone_call_button_failed: 'Phone Link did not accept the call-control key input.',
});

function automaticDialFailureDetail(code: string | null): string | null {
  return code ? AUTOMATIC_DIAL_FAILURE_DETAILS[code] || null : null;
}

/**
 * Reduce a not-ready readiness to a short, bounded reason. Exported for the
 * verifier: the ranking below is the whole point of the helper, and it
 * regressed silently once. Fixed remediation text is allowed for a known
 * blocker; this never carries a label, target, or device name.
 */
export function readinessFailureSummary(readiness: { currentCall: string; rows: readonly {
  key: string;
  status: string;
  blocker?: { code: string } | null;
}[] }): string {
  const failing = readiness.rows
    .filter((row) => row.status !== 'pass' && row.status !== 'not_applicable');
  // A media- or connectivity-blocked readiness states its diagnosis in the rows
  // that carry a blocker code, while the rows it could not evaluate at all come
  // first in row order. Rank by how much a row actually says before the cap:
  // truncating to the leading `unknown` rows produced a refusal that named
  // nothing, which is how a media-blocked dial got misread as a Phone problem.
  const rank = (row: { status: string; blocker?: { code: string } | null }) => (
    row.blocker?.code ? 0 : row.status === 'fail' ? 1 : 2
  );
  const summarized = [...failing]
    .sort((left, right) => rank(left) - rank(right))
    .slice(0, 4)
    .map((row) => {
      if (!row.blocker?.code) return `${row.key}=${row.status}`;
      return `${row.key}=${READINESS_FAILURE_DETAILS[row.blocker.code] || row.blocker.code}`;
    });
  if (summarized.length === 0) return `current_call=${readiness.currentCall}`;
  return summarized.join(', ');
}

function campaignLease(): { campaignId: string; release: () => void } | null {
  const root = globalThis as typeof globalThis & { [LEASE_KEY]?: string };
  if (root[LEASE_KEY]) return null;
  const campaignId = randomUUID();
  root[LEASE_KEY] = campaignId;
  return {
    campaignId,
    release: () => {
      if (root[LEASE_KEY] === campaignId) delete root[LEASE_KEY];
    },
  };
}

function protectedCandidates(): Map<string, Map<string, ProtectedCampaignCandidate>> {
  const root = globalThis as typeof globalThis & {
    [PROTECTED_CANDIDATES_KEY]?: Map<string, Map<string, ProtectedCampaignCandidate>>;
  };
  root[PROTECTED_CANDIDATES_KEY] ||= new Map<string, Map<string, ProtectedCampaignCandidate>>();
  return root[PROTECTED_CANDIDATES_KEY]!;
}

function ownerEquals(left: CampaignOwner, right: CampaignOwner): boolean {
  return left.provider === right.provider && left.sessionId === right.sessionId;
}

function iso(now: number): string { return new Date(now).toISOString(); }

/**
 * A proposal/decision has no execution power on its own, but leaving an
 * apparently pending record after Stop is misleading and risks a later UI
 * action racing a terminal campaign. Preserve the audit record while making
 * its invalidation explicit.
 */
function supersedePendingCallAuthority(value: PendingCallAuthority | null): PendingCallAuthority | null {
  return value?.status === 'pending' ? { ...value, status: 'superseded' } : value;
}

function supersedePendingCommitDecision(value: PendingCommitDecision | null): PendingCommitDecision | null {
  return value?.status === 'pending' ? { ...value, status: 'superseded' } : value;
}

function requireOwned(store: LocalConciergeStore, owner: CampaignOwner, campaignId: string): LocalConciergeCampaign {
  const campaign = store.read(campaignId);
  if (!campaign || !ownerEquals(campaign.owner, owner)) {
    coordinatorError('The campaign was not found for this session.', 'local_concierge_campaign_not_found');
  }
  return campaign;
}

function publicCandidate(candidate: PlaceCandidate): ProtectedCampaignCandidate | null {
  // Provider identifiers are not trusted arbitrary text. They become public
  // candidate IDs (and later proposal targets), so reject rather than expose a
  // malformed provider value that happens to carry a raw phone number.
  if (!candidate.normalizedPhone || !candidate.phoneHash
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/.test(candidate.id)
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/.test(candidate.providerPlaceId)
    || containsUnmaskedPhoneLikeValue(candidate.id)
    || containsUnmaskedPhoneLikeValue(candidate.providerPlaceId)) return null;
  return {
    id: candidate.id,
    provider: candidate.provider,
    providerPlaceId: candidate.providerPlaceId,
    displayName: candidate.displayName,
    formattedAddress: candidate.formattedAddress,
    primaryType: candidate.primaryType,
    businessStatus: candidate.businessStatus,
    openingConfidence: candidate.openingConfidence,
    websiteUrl: redactPhoneBearingPublicUrl(candidate.websiteUrl, candidate.normalizedPhone),
    mapsUrl: redactPhoneBearingPublicUrl(candidate.mapsUrl, candidate.normalizedPhone),
    rating: candidate.rating,
    ratingCount: candidate.ratingCount,
    priceLevel: candidate.priceLevel,
    phoneMasked: maskedPhone(candidate.normalizedPhone),
    phoneHash: candidate.phoneHash,
    distanceMeters: candidate.distanceMeters,
    rankScore: candidate.rankScore,
    rankReasons: candidate.rankReasons.slice(0, 16),
    attribution: candidate.attribution,
    normalizedPhone: candidate.normalizedPhone,
  };
}

function campaignEvent(
  campaign: LocalConciergeCampaign,
  type: string,
  now: number,
  data: Record<string, string | number | boolean | null> = {},
): Omit<LocalConciergeEvent, 'schemaVersion' | 'campaignId' | 'sequence' | 'revision' | 'status'> {
  return { type, at: iso(now), data };
}

function withRevision(campaign: LocalConciergeCampaign, now: number, patch: Partial<LocalConciergeCampaign>): LocalConciergeCampaign {
  return {
    ...campaign,
    ...patch,
    revision: campaign.revision + 1,
    updatedAt: iso(now),
  };
}

function transition(
  campaign: LocalConciergeCampaign,
  event: CampaignTransitionEvent,
  now: number,
  patch: Partial<LocalConciergeCampaign> = {},
): LocalConciergeCampaign {
  const resolved = resolveCampaignTransition({ status: campaign.status, event });
  const terminal = isTerminalCampaignStatus(resolved.to) ? iso(now) : null;
  return withRevision(campaign, now, {
    ...patch,
    status: resolved.to,
    terminalAt: terminal,
    ...(resolved.cleanup === 'revoke_authority' ? {
      callAuthority: revokeAuthority(campaign.callAuthority, now),
      commitAuthority: revokeAuthority(campaign.commitAuthority, now),
    } : {}),
  });
}

function noProtectedCallData(campaignId: string): void {
  protectedCandidates().delete(campaignId);
}

/** Generate an opaque identifier that cannot accidentally look like a phone. */
function nonPhoneOpaqueId(prefix: string): string {
  const alphabet = 'abcdefghijklmnop';
  const entropy = randomBytes(24).toString('hex').replace(/[0-9]/g, (digit) => alphabet[Number(digit)]!);
  return `${prefix}-${entropy}`;
}

function directCallPurpose(value: string): string {
  if (typeof value !== 'string'
    || value !== value.trim()
    || Array.from(value).length < 1
    || Array.from(value).length > 280
    || DIRECT_PURPOSE_UNSAFE.test(value)
    || DIRECT_PURPOSE_BLOCKED.test(value)
    || DIRECT_PURPOSE_URL.test(value)
    || DIRECT_PURPOSE_PHONE.test(value)
    || DIRECT_PURPOSE_EMAIL.test(value)) {
    coordinatorError('The direct-call purpose is invalid.', 'local_concierge_direct_call_invalid_input');
  }
  return value;
}

function directPhone(value: string): string {
  if (typeof value !== 'string' || !DIRECT_PHONE_NUMBER.test(value)) {
    coordinatorError('The direct-call number is invalid.', 'local_concierge_direct_call_invalid_input');
  }
  // Keep the renderer rule and the host normalizer in agreement. The explicit
  // E.164 requirement prevents a server-side country guess from changing a
  // person’s target.
  const normalized = normalizePublicBusinessPhone(value, null);
  if (!normalized || normalized !== value) {
    coordinatorError('The direct-call number is invalid.', 'local_concierge_direct_call_invalid_input');
  }
  return normalized;
}

function sameNativeOperation(
  left: LocalConciergeNativeCallStatus['operation'],
  right: LocalConciergeOpaqueOperation,
): boolean {
  return !!left
    && left.operationId === right.operationId
    && left.campaignId === right.campaignId
    && left.attemptId === right.attemptId
    && left.candidateId === right.candidateId;
}

function directCallSpec(): CampaignSpec {
  // This is structural, reviewed copy only. It never carries the user’s raw
  // purpose, name, number, or contact source into durable campaign state.
  return {
    schemaVersion: LOCAL_CONCIERGE_SCHEMA_VERSION,
    category: 'generic_verification',
    intent: 'verification',
    timezone: 'Etc/UTC',
    location: { kind: 'explicit_area', label: 'Direct user-supplied target', countryCode: 'ZZ' },
    radiusMeters: 100,
    // Direct calls never reach Places. This required structural field must not
    // look like a hidden speech-language preference; call speech follows the
    // approved host brief and then the callee, not this inert value.
    preferredLanguage: 'en',
    callBudget: { maxAttempts: 1, maxTotalCallDurationMs: 120_000, allowBusyOrNoAnswerRetry: false },
    timeBudget: { maxWallClockMs: 300_000 },
    contactWindow: { kind: 'anytime' },
    template: {
      kind: 'generic_verification',
      questions: [{ id: 'direct_response', prompt: 'Deliver the reviewed direct-call purpose.', required: true }],
      successCriteria: [{ id: 'direct_response_recorded', description: 'Record only a safe high-level response outcome.' }],
    },
  };
}

function candidateSetForAuthority(campaign: LocalConciergeCampaign): string[] {
  const attempted = new Set(campaign.attempts.map((attempt) => attempt.phoneHash));
  return campaign.candidates
    .filter((candidate) => candidate.businessStatus === 'operational' && candidate.phoneHash && !attempted.has(candidate.phoneHash))
    .slice(0, campaign.spec.callBudget.maxAttempts)
    .map((candidate) => candidate.id);
}

function createCampaign(input: {
  owner: CampaignOwner;
  spec: CampaignSpec;
  intentEvidence: UserIntentEvidence;
  now: number;
  targetKind?: LocalConciergeCampaign['targetKind'];
}): LocalConciergeCampaign {
  assertLocalConciergeSpecAllowed(input.spec);
  if (!ownerEquals(input.owner, input.intentEvidence.owner)) {
    coordinatorError('The user intent evidence does not belong to this session.', 'local_concierge_evidence_invalid');
  }
  const id = randomUUID();
  const evidence: UserIntentEvidence = {
    ...input.intentEvidence,
    campaignId: id,
  };
  const needsIdentity = !hasRequiredReservationIdentity(input.spec);
  const protectedContext = {
    hasCallerDisplayName: Boolean(input.spec.caller?.displayName),
    hasCallerCallbackNumber: Boolean(input.spec.caller?.callbackNumber),
    hasTemplateGuestName: (input.spec.template.kind === 'hotel' || input.spec.template.kind === 'restaurant')
      ? Boolean(input.spec.template.guestName)
      : false,
    hasTemplateCallbackNumber: (input.spec.template.kind === 'hotel' || input.spec.template.kind === 'restaurant')
      ? Boolean(input.spec.template.callbackNumber)
      : false,
  };
  // Persist only a structural, non-PII campaign specification. A future
  // desktop bridge may receive protected values through a separate ephemeral
  // operation capability, but a restart must never recover a phone/name from
  // a campaign JSON snapshot.
  const template = input.spec.template.kind === 'hotel' || input.spec.template.kind === 'restaurant'
    ? (() => {
        const { guestName: _guestName, callbackNumber: _callbackNumber, ...safeTemplate } = input.spec.template;
        return safeTemplate;
      })()
    : input.spec.template;
  const { caller: _caller, ...safeSpecBase } = input.spec;
  const safeSpec: CampaignSpec = { ...safeSpecBase, template } as CampaignSpec;
  return {
    schemaVersion: LOCAL_CONCIERGE_SCHEMA_VERSION,
    id,
    owner: input.owner,
    targetKind: input.targetKind || 'places_discovery',
    spec: safeSpec,
    status: needsIdentity ? 'needs_input' : 'searchable',
    revision: 0,
    candidateSetVersion: 0,
    candidates: [],
    attempts: [],
    protectedContext,
    intentEvidence: evidence,
    pendingCallAuthority: null,
    callAuthority: null,
    commitAuthority: null,
    pendingCommitDecision: null,
    blockers: needsIdentity ? [{
      code: 'reservation_identity_required',
      message: 'A guest or caller name is required before a reservation workflow can be searched.',
    }] : [],
    createdAt: iso(input.now),
    updatedAt: iso(input.now),
    terminalAt: null,
    nextEventSequence: 1,
  };
}

export interface LocalConciergeCoordinator {
  create(input: {
    owner: CampaignOwner;
    spec: CampaignSpec;
    /** Actual user turn text supplied only by a trusted host route. */
    actualUserMessage: string;
    turnId: string;
  }): PublicCampaignSnapshot;
  /** A provider MCP can only use host-minted claims, never its own text. */
  createFromTurnEvidence(input: {
    owner: CampaignOwner;
    spec: CampaignSpec;
    intentEvidence: UserIntentEvidence;
  }): PublicCampaignSnapshot;
  /**
   * Renderer-only staging path for one user-supplied E.164 number. It creates
   * an inert target, never an authority or native operation. The normalized
   * number and purpose stay only in this process and are deliberately absent
   * from campaign JSON, events, public snapshots, and provider MCP.
   */
  createDirectCall(input: {
    owner: CampaignOwner;
    phoneNumber: string;
    purpose: string;
    /** Optional host-only review wording; never reaches public state. */
    reviewPurpose?: string;
  }): PublicCampaignSnapshot;
  /**
   * Return the exact target/purpose only to the owner-bound direct-review
   * renderer route. It is deliberately unavailable from snapshots, events,
   * MCP, persistence, and after recovery/terminal handoff cleanup.
   */
  readDirectCallReview(owner: CampaignOwner, campaignId: string): { phoneNumber: string; purpose: string };
  /** Host only: who a live direct call is with, or null. */
  directCallNumber(owner: CampaignOwner, campaignId: string): string | null;
  /** Host-only one-message path. The target and brief were parsed from the
   * actual user turn before the provider received its no-argument tool. */
  createDirectCallFromTurnEvidence(input: {
    owner: CampaignOwner;
    phoneNumber: string;
    purpose: string;
    intentEvidence: UserIntentEvidence;
  }): PublicCampaignSnapshot;
  get(owner: CampaignOwner, campaignId: string): PublicCampaignSnapshot;
  list(owner: CampaignOwner): PublicCampaignSnapshot[];
  search(owner: CampaignOwner, campaignId: string, signal?: AbortSignal): Promise<PublicCampaignSnapshot>;
  requestCallAuthority(owner: CampaignOwner, campaignId: string): PublicCampaignSnapshot;
  /** Trusted renderer/text route only; MCP must not call this operation. */
  approveCallAuthority(input: {
    owner: CampaignOwner;
    campaignId: string;
    proposalId: string;
    actualUserMessage: string;
    turnId: string;
  }): PublicCampaignSnapshot;
  /**
   * A same-origin renderer click is a distinct, host-minted evidence path.
   * It accepts only the exact pending proposal identifier; it never accepts
   * model prose or a generic approval token.
   */
  approveCallAuthorityFromRenderer(input: {
    owner: CampaignOwner;
    campaignId: string;
    proposalId: string;
  }): PublicCampaignSnapshot;
  /** Grant the one exact direct target from the initiating user turn. */
  authorizeDirectCallFromTurnEvidence(input: {
    owner: CampaignOwner;
    campaignId: string;
    intentEvidence: UserIntentEvidence;
  }): PublicCampaignSnapshot;
  /** Fully automatic macOS Phone dial. Returns only after connection or a
   * bounded terminal failure; Realtime media still starts muted in renderer. */
  startAutomatedDirectCall(owner: CampaignOwner, campaignId: string): Promise<PublicCampaignSnapshot>;
  /**
   * One-way macOS Phone/Continuity handoff for a reviewed direct number.
   * This dispatches only `tel:` through Electron after a final renderer click;
   * it never represents actual dial, connection, audio, or call completion.
   */
  handoffToMacosPhone(owner: CampaignOwner, campaignId: string, targetPlatform?: 'macos' | 'windows'): Promise<PublicCampaignSnapshot>;
  /** One-way Windows Phone Link handoff; it has no call-state or audio claim. */
  handoffToWindowsPhoneLink(owner: CampaignOwner, campaignId: string): Promise<PublicCampaignSnapshot>;
  /**
   * Explicit acknowledgement that the user—not Cortex—has connected the
   * already handed-off Phone call. This only reaches a host-owned muted media
   * seam; it never invokes the generic Realtime HTTP route.
   */
  startBusinessRealtimeForBoundCall(input: {
    owner: CampaignOwner;
    campaignId: string;
    origin: string;
    mode: 'automatic_preanswer' | 'manual_connected';
  }): Promise<LocalConciergeBusinessRealtimeStartResult>;
  /** Stop only Cortex-owned AI media for the exact handed-off attempt. */
  stopBusinessRealtimeForTakeover(owner: CampaignOwner, campaignId: string): Promise<{
    campaign: PublicCampaignSnapshot;
    callAudio: LocalConciergeBusinessRealtimeStatus;
  }>;
  /** Consume the speech shell's bounded result, stop isolated media, hang up
   * the exact native operation, and make the campaign terminal. */
  completeAutomatedBusinessCall(owner: CampaignOwner, campaignId: string): Promise<PublicCampaignSnapshot>;
  /** Safe transient status for the renderer detail route. */
  businessRealtimeStatus(owner: CampaignOwner, campaignId: string): LocalConciergeBusinessRealtimeStatus;
  /**
   * Discover only automatic direct calls whose private brief still belongs to
   * this process. This is the app-level renderer supervisor's sole discovery
   * surface; it never scans durable campaigns or returns manual handoffs.
   */
  listAutomaticBusinessRealtimePending(): LocalConciergeAutomaticRealtimePending[];
  /**
   * Acknowledge only the first completed callee-speech edge for the exact
   * active automatic attempt. No transcript, audio, or device detail is
   * accepted or persisted. Normal Realtime VAD owns response creation; this
   * acknowledgement is the sole gate for releasing the Phone output sink.
   */
  acknowledgeAutomaticBusinessRealtimeCalleeSpeech(
    owner: CampaignOwner,
    campaignId: string,
  ): PublicCampaignSnapshot;
  /**
   * Record only renderer-local media lifecycle bits for the exact active
   * automatic scope. These bits never authorize speech, completion, or native
   * hangup and are intentionally absent from durable campaign state.
   */
  reportBusinessRealtimeMediaState(
    owner: CampaignOwner,
    campaignId: string,
    state: 'media_connected' | 'audio_active' | 'output_energy',
  ): LocalConciergeBusinessRealtimeStatus;
  /**
   * Fail closed when the app-level renderer cannot attach media before its
   * watchdog expires. This tears down host media, verifies exact native
   * hangup, and records failed/recovery state instead of leaving `running`.
   */
  failAutomaticBusinessRealtimeStart(owner: CampaignOwner, campaignId: string): Promise<PublicCampaignSnapshot>;
  start(owner: CampaignOwner, campaignId: string, authorityId: string): Promise<PublicCampaignSnapshot>;
  stop(owner: CampaignOwner, campaignId: string): Promise<PublicCampaignSnapshot>;
  readEvents(owner: CampaignOwner, campaignId: string, afterSequence?: number): LocalConciergeEvent[];
  recover(): PublicCampaignSnapshot[];
}

export interface LocalConciergeCoordinatorOptions {
  store: LocalConciergeStore;
  places?: PlacesAdapter;
  now?: () => number;
  /** Injected only by focused fakes; the default never dials. */
  allowSyntheticDial?: boolean;
  /** A narrow fake-only substitute for the Electron host in deterministic tests. */
  nativeBridge?: Pick<LocalConciergeNativeBridge, 'readiness' | 'handoff'>
    & Partial<Pick<LocalConciergeNativeBridge, 'dial' | 'hangup' | 'reconcile' | 'status'>>;
  /** A one-process Electron launch key; production reads the private env only. */
  macosContinuityCapabilityKey?: Buffer;
  /**
   * An intentionally absent-by-default host seam for a reviewed AI/media
   * implementation. It gets only opaque campaign/attempt scope and a
   * consumed one-use lease, never raw target text or renderer-selected media.
   */
  businessRealtimeAdapter?: LocalConciergeBusinessRealtimeAdapter;
  /** Focused verifier-only bypass for the production feature flag. */
  allowSyntheticBusinessRealtime?: boolean;
  /** Focused verifier-only attempt registry injection. */
  businessRealtimeAttemptRegistry?: Pick<BusinessCallRealtimeAttemptRegistry, 'mint' | 'consume' | 'revoke'>;
}

/**
 * Host-only owner of campaign mutations. This foundation intentionally has no
 * automatic physical dial path: a native bridge and a certified runtime must
 * be introduced separately. `start` still consumes a valid single-use call
 * authority only in a synthetic test mode, avoiding any accidental call when
 * a flag is changed on an unsupported desktop.
 */
export function createLocalConciergeCoordinator(options: LocalConciergeCoordinatorOptions): LocalConciergeCoordinator {
  const now = options.now || Date.now;
  // Direct targets deliberately have a shorter lifetime than campaigns. This
  // map is closed over by one host coordinator and disappears on process
  // restart; durable state retains only a masked display and salted hash.
  const directTargets = new Map<string, DirectCallTarget>();
  // Once a direct handoff succeeds, discard its raw phone target but retain
  // this separately keyed bounded purpose only long enough for an exact
  // host-owned muted Realtime start. A map value is purpose text only; owner
  // and campaign binding are re-derived from the durable campaign on use.
  // Purpose and number of a direct call, both dropped together.
  const directCallBriefs = new Map<string, { purpose: string; phoneNumber: string }>();
  const pendingMacosHandoffs = new Map<string, PendingMacosHandoff>();
  const phoneHashSalt = deriveEphemeralPhoneHashSalt();
  const places = options.places || (() => {
    const key = googlePlacesKeyFromEnvironment();
    return new GooglePlacesAdapter({ apiKey: key || undefined, phoneHashSalt });
  })();
  const businessRealtimeRegistry = options.businessRealtimeAttemptRegistry || {
    mint: mintBusinessCallRealtimeAttempt,
    consume: consumeBusinessCallRealtimeAttempt,
    revoke: revokeBusinessCallRealtimeAttempts,
  };
  // One call-audio route is intentionally all this coordinator may own. The
  // Phone app itself is still outside Cortex control, but this prevents a
  // second campaign from silently sharing an AI/media session.
  let activeBusinessRealtime: ActiveBusinessRealtime | null = null;
  // One end-observer per campaign. It is process-local like the private brief
  // it outlives, so a restart simply stops observing rather than resuming.
  const conversingEndWatchers = new Set<string>();

  const persist = (
    campaign: LocalConciergeCampaign,
    type: string,
    at: number,
    data: Record<string, string | number | boolean | null> = {},
  ): LocalConciergeCampaign => {
    const result = options.store.write(campaign, campaignEvent(campaign, type, at, data));
    publishLocalConciergeEvent({ campaignId: result.id, sequence: result.nextEventSequence - 1 });
    return result;
  };

  const businessRealtimeEnabled = (): boolean => (
    !!options.businessRealtimeAdapter
    && (options.allowSyntheticBusinessRealtime || localConciergeFeatureFlags().businessCallRealtime)
  );

  const sameBusinessRealtimeScope = (
    left: LocalConciergeBusinessRealtimeScope,
    right: LocalConciergeBusinessRealtimeScope,
  ): boolean => (
    ownerEquals(left.owner, right.owner)
    && left.campaignId === right.campaignId
    && left.attemptId === right.attemptId
  );

  /**
   * Manual handoff remains gated by explicit user acknowledgement. An
   * automatic attempt becomes media-eligible only after the native controller
   * has accepted the exact operation and returned dialing/ringing/connected;
   * merely persisting an intended attempt before `bridge.dial` is insufficient.
   */
  const businessRealtimeScopeFor = (
    campaign: LocalConciergeCampaign,
    owner: CampaignOwner,
  ): LocalConciergeBusinessRealtimeScope => {
    const manualHandoff = campaign.status === 'handoff_dispatched';
    const automaticInProgress = campaign.status === 'running'
      && campaign.attempts.some((attempt) => (
        attempt.status === 'dialing'
        || attempt.status === 'ringing'
        || attempt.status === 'connected'
        || attempt.status === 'conversing'
      ));
    if (campaign.targetKind !== 'direct_number' || (!manualHandoff && !automaticInProgress)) {
      coordinatorError('This campaign is not ready for AI call audio.', 'local_concierge_business_realtime_not_ready');
    }
    const authority = campaign.callAuthority;
    const candidate = campaign.candidates.length === 1 ? campaign.candidates[0] : null;
    if (!authority
      || authority.status !== 'consumed'
      || authority.consumedAt === null
      || !ownerEquals(authority.owner, owner)
      || authority.campaignId !== campaign.id
      || authority.candidateIds.length !== 1
      || !candidate
      || candidate.provider !== 'direct_number'
      || authority.candidateIds[0] !== candidate.id) {
      coordinatorError('The exact direct-call authority is no longer available for AI call audio.', 'local_concierge_business_realtime_not_ready');
    }
    const matches = campaign.attempts.filter((attempt) => (
      attempt.candidateId === candidate.id
      && attempt.nativeOperationId !== null
      && (manualHandoff
        ? attempt.status === 'external_handoff_dispatched'
          && attempt.disposition === 'external_handoff_dispatched'
          && attempt.endedAt !== null
        : (attempt.status === 'dialing'
          || attempt.status === 'ringing'
          || attempt.status === 'connected'
          || attempt.status === 'conversing')
          && attempt.disposition === null
          && attempt.endedAt === null)
    ));
    if (matches.length !== 1) {
      coordinatorError('The exact macOS Phone handoff is no longer available for AI call audio.', 'local_concierge_business_realtime_not_ready');
    }
    return { owner, campaignId: campaign.id, attemptId: matches[0]!.id };
  };

  /**
   * Purpose text is deliberately not part of the durable handoff evidence.
   * It is a second, process-local condition for a host start: recovering or
   * taking over removes it, and a later attempt must fail rather than invent
   * a conversational brief from campaign data.
   */
  const businessRealtimeCallBriefFor = (
    campaign: LocalConciergeCampaign,
    owner: CampaignOwner,
    scope: LocalConciergeBusinessRealtimeScope,
  ): string => {
    if (campaign.targetKind !== 'direct_number'
      || campaign.id !== scope.campaignId
      || !ownerEquals(campaign.owner, owner)
      || !ownerEquals(scope.owner, owner)) {
      coordinatorError('AI call audio is no longer bound to this exact handoff.', 'local_concierge_business_realtime_not_ready');
    }
    const brief = directCallBriefs.get(campaign.id)?.purpose;
    if (brief === undefined) {
      coordinatorError('The private direct-call brief is no longer available for AI call audio.', 'local_concierge_business_realtime_not_ready');
    }
    try {
      // Revalidate the value at its final trust-boundary crossing. The map is
      // private, but this turns any accidental in-memory mutation into a
      // fail-closed missing brief rather than host prompt text.
      return directCallPurpose(brief);
    } catch {
      directCallBriefs.delete(campaign.id);
      coordinatorError('The private direct-call brief is no longer available for AI call audio.', 'local_concierge_business_realtime_not_ready');
    }
  };

  const unavailableBusinessRealtimeStatus = (): LocalConciergeBusinessRealtimeStatus => ({
    state: 'unavailable',
    canStart: false,
    canStop: false,
    muted: false,
  });

  const businessRealtimeStatusFor = (
    campaign: LocalConciergeCampaign,
    owner: CampaignOwner,
  ): LocalConciergeBusinessRealtimeStatus => {
    const active = activeBusinessRealtime;
    // A host route that has already been handed a consumed lease must remain
    // stoppable even if a later recovery/teardown made the durable campaign
    // ineligible for another start. Do not hide an uncertain route behind a
    // fresh `unavailable` status: only its exact owner may see the stop affordance.
    if (active
      && ownerEquals(active.scope.owner, owner)
      && active.scope.campaignId === campaign.id) {
      switch (active.phase) {
        case 'starting':
          return { state: 'starting', canStart: false, canStop: true, muted: true };
        case 'active_muted':
          return { state: 'active_muted', canStart: false, canStop: true, muted: true };
        case 'active':
          return {
            state: 'active',
            canStart: false,
            canStop: true,
            muted: false,
            mediaConnected: active.mediaConnected,
            outputEnergyObserved: active.outputEnergyObserved,
          };
        case 'stopping':
          return { state: 'stopping', canStart: false, canStop: true, muted: true };
      }
    }
    try {
      const scope = businessRealtimeScopeFor(campaign, owner);
      businessRealtimeCallBriefFor(campaign, owner, scope);
    } catch {
      return unavailableBusinessRealtimeStatus();
    }
    if (!businessRealtimeEnabled() || active) return unavailableBusinessRealtimeStatus();
    return {
      state: campaign.status === 'running' ? 'ready_for_automatic_call' : 'ready_after_manual_connection',
      canStart: true,
      canStop: false,
      muted: true,
    };
  };

  const resultWithBusinessRealtimeStatus = (
    campaign: LocalConciergeCampaign,
    owner: CampaignOwner,
  ): { campaign: PublicCampaignSnapshot; callAudio: LocalConciergeBusinessRealtimeStatus } => ({
    campaign: toPublicCampaignSnapshot(campaign),
    callAudio: businessRealtimeStatusFor(campaign, owner),
  });

  const stopActiveBusinessRealtime = async (active: ActiveBusinessRealtime): Promise<void> => {
    if (!active.startInvoked) return;
    if (!active.stopPromise) {
      // The adapter is host-only and receives the same opaque scope used to
      // mint the one-use lease. No Phone/FaceTime control is implied here.
      active.stopPromise = Promise.resolve().then(() => options.businessRealtimeAdapter!.stop(active.scope));
    }
    await active.stopPromise;
  };

  const stopExactAutomaticBusinessRealtime = async (
    scope: LocalConciergeBusinessRealtimeScope,
  ): Promise<boolean> => {
    const active = activeBusinessRealtime;
    if (active && !sameBusinessRealtimeScope(active.scope, scope)) return false;
    if (active) {
      active.stopRequested = true;
      active.phase = 'stopping';
      active.abortController.abort();
      try {
        await stopActiveBusinessRealtime(active);
        if (activeBusinessRealtime === active) activeBusinessRealtime = null;
      } catch {
        if (activeBusinessRealtime === active) {
          active.phase = active.startInvoked ? (active.audioActive ? 'active' : 'active_muted') : 'starting';
          active.stopPromise = null;
        }
        return false;
      }
    }
    try {
      businessRealtimeRegistry.revoke({ ...scope, now: now() });
    } catch {
      return false;
    }
    // Do not consume an agent result while reconciling transport/media state.
    // A result may have been accepted between the caller's first read and this
    // cleanup. It is the only normal-completion authority and must remain
    // available to the exact completion path instead of being downgraded to
    // an external-end or watchdog failure.
    return true;
  };

  const automaticBusinessRealtimeAttemptFor = (
    campaign: LocalConciergeCampaign,
    owner: CampaignOwner,
  ): {
    scope: LocalConciergeBusinessRealtimeScope;
    attempt: CampaignAttempt;
    candidate: { id: string };
  } => {
    if (campaign.status !== 'running'
      || campaign.targetKind !== 'direct_number'
      || !campaign.blockers.some((blocker) => AUTOMATIC_REALTIME_READY_BLOCKERS.has(blocker.code))) {
      coordinatorError('This campaign is not an active automatic call.', 'local_concierge_business_realtime_not_ready');
    }
    const scope = businessRealtimeScopeFor(campaign, owner);
    const attempt = campaign.attempts.find((value) => value.id === scope.attemptId);
    const candidate = attempt
      ? campaign.candidates.find((value) => value.id === attempt.candidateId)
      : null;
    if (!attempt || !candidate || !attempt.nativeOperationId) {
      coordinatorError('The automatic call attempt is no longer available.', 'local_concierge_business_realtime_not_ready');
    }
    return { scope, attempt, candidate };
  };

  type AutomaticBusinessCall = {
    scope: LocalConciergeBusinessRealtimeScope;
    attempt: CampaignAttempt;
    candidate: { id: string };
  };

  /**
   * Stop deliberately remains available for a direct automatic call even when
   * its renderer/media route is already gone. Re-derive only the one exact
   * active native scope; a user Stop must never select another attempt.
   */
  const automaticBusinessCallForStop = (
    campaign: LocalConciergeCampaign,
    owner: CampaignOwner,
  ): AutomaticBusinessCall | null => {
    const attempt = campaign.status === 'running'
      && campaign.blockers.some((blocker) => AUTOMATIC_REALTIME_READY_BLOCKERS.has(blocker.code))
      ? [...campaign.attempts].reverse().find((value) => (
          !!value.nativeOperationId
          && (value.status === 'dialing'
            || value.status === 'ringing'
            || value.status === 'connected'
            || value.status === 'conversing')
        )) || null
      : null;
    if (!attempt) return null;
    const candidate = campaign.candidates.find((value) => value.id === attempt.candidateId);
    if (!candidate) {
      coordinatorError('The automatic call attempt is no longer available.', 'local_concierge_business_realtime_stop_unverified');
    }
    return {
      scope: { owner, campaignId: campaign.id, attemptId: attempt.id },
      attempt,
      candidate,
    };
  };

  /**
   * The native controller itself is idempotent, but keeping the whole
   * media-stop/native-hangup sequence in the campaign terminal flight means a
   * concurrent result callback and user Stop cannot even issue separate bridge
   * requests while they are observing the same operation.
   */
  const ensureAutomaticBusinessCallTerminalCleanup = (
    flight: BusinessCallTerminalFlight,
    automatic: AutomaticBusinessCall,
  ): Promise<void> => {
    if (flight.cleanup) return flight.cleanup;
    flight.cleanup = (async () => {
      const active = activeBusinessRealtime;
      if (active && sameBusinessRealtimeScope(active.scope, automatic.scope)) {
        active.stopRequested = true;
        active.phase = 'stopping';
        active.abortController.abort();
        try {
          await stopActiveBusinessRealtime(active);
          if (activeBusinessRealtime === active) activeBusinessRealtime = null;
        } catch {
          coordinatorError('AI call audio stop could not be verified.', 'local_concierge_business_realtime_stop_unverified');
        }
      }
      const bridge = options.nativeBridge || createLocalConciergeNativeBridge({ timeoutMs: 30_000 });
      if (typeof bridge.hangup !== 'function') {
        coordinatorError('Automatic Phone hangup is unavailable.', 'local_concierge_business_realtime_stop_unverified');
      }
      const nativeStatus = await bridge.hangup({
        operationId: automatic.attempt.nativeOperationId!,
        campaignId: automatic.scope.campaignId,
        attemptId: automatic.attempt.id,
        candidateId: automatic.candidate.id,
      });
      const exactEndedOperation = nativeStatus.operation
        && nativeStatus.operation.operationId === automatic.attempt.nativeOperationId
        && nativeStatus.operation.campaignId === automatic.scope.campaignId
        && nativeStatus.operation.attemptId === automatic.attempt.id
        && nativeStatus.operation.candidateId === automatic.candidate.id;
      if (nativeStatus.state !== 'ended' || nativeStatus.active || !exactEndedOperation) {
        coordinatorError('Automatic Phone hangup could not be verified.', 'local_concierge_business_realtime_stop_unverified');
      }
    })();
    return flight.cleanup;
  };

  /**
   * Build Stop from the latest durable revision because the native monitor can
   * append a legitimate progress observation while semantic hangup is pending.
   * A terminal state that won before this Stop could persist is returned
   * idempotently rather than turning a successful physical cleanup into a
   * stale-revision error.
   */
  const finalizeExplicitBusinessCallStop = (
    owner: CampaignOwner,
    campaignId: string,
    automatic: AutomaticBusinessCall | null = null,
  ): PublicCampaignSnapshot => {
    const latest = requireOwned(options.store, owner, campaignId);
    if (latest.status === 'stopped' || isTerminalCampaignStatus(latest.status)) {
      const snapshot = toPublicCampaignSnapshot(latest);
      // A prior winning Stop may have already made this idempotent path
      // terminal. Revocation is intentionally idempotent too, and makes the
      // result-registry contract hold even for a concurrent terminal caller.
      if (automatic && snapshot.status === 'stopped') revokeBusinessCallResult(automatic.scope);
      return snapshot;
    }
    const pendingHandoff = pendingMacosHandoffs.get(latest.id);
    // Before the native request starts, this lets the handoff path safely
    // abandon its prepared record. Once dispatched, macOS owns the external
    // Phone surface; this only makes the domain state terminal and never
    // claims to hang up or cancel that system UI.
    if (pendingHandoff && !pendingHandoff.dispatched) pendingHandoff.cancelled = true;
    const stoppedAt = now();
    const next = transition(latest, 'stop', stoppedAt, {
      // Automatic Phone cleanup has already been verified by
      // ensureAutomaticBusinessCallTerminalCleanup before this transition.
      // Keep the durable attempt terminal as well as the campaign so a
      // renderer refresh cannot report a stopped campaign with a stale live
      // attempt (the exact failure observed on Windows Phone Link).
      attempts: automatic
        ? latest.attempts.map((value) => value.id === automatic.scope.attemptId ? {
            ...value,
            status: 'stopped',
            endedAt: iso(stoppedAt),
            disposition: 'stopped',
            summary: 'The user stopped the automatic Phone call after native cleanup was verified.',
          } : value)
        : latest.attempts,
      pendingCallAuthority: supersedePendingCallAuthority(latest.pendingCallAuthority),
      callAuthority: revokeAuthority(latest.callAuthority, stoppedAt),
      commitAuthority: revokeAuthority(latest.commitAuthority, stoppedAt),
      pendingCommitDecision: supersedePendingCommitDecision(latest.pendingCommitDecision),
      blockers: [{
        code: 'stopped_by_user',
        message: pendingHandoff?.dispatched
          ? 'The user stopped the Cortex campaign. Any macOS Phone surface already opened must be completed or cancelled in the system app.'
          : 'The user stopped this local-business campaign.',
      }],
    });
    noProtectedCallData(latest.id);
    directTargets.delete(latest.id);
    directCallBriefs.delete(latest.id);
    const snapshot = toPublicCampaignSnapshot(persist(next, 'campaign.stopped', stoppedAt, {
      by_user: true,
      ...(automatic ? { automatic_attempt_stopped: true, native_hangup_verified: true } : {}),
    }));
    // Stop supersedes an accepted-but-not-yet-durable voice result. Do this
    // only after the durable stopped transition succeeds so a persistence
    // failure cannot lose the sole accepted result.
    if (automatic) revokeBusinessCallResult(automatic.scope);
    return snapshot;
  };

  const runExplicitBusinessCallStop = async (
    flight: BusinessCallTerminalFlight,
    owner: CampaignOwner,
    campaignId: string,
    current: LocalConciergeCampaign,
  ): Promise<PublicCampaignSnapshot> => {
    const automatic = automaticBusinessCallForStop(current, owner);
    if (automatic) await ensureAutomaticBusinessCallTerminalCleanup(flight, automatic);
    return finalizeExplicitBusinessCallStop(owner, campaignId, automatic);
  };

  const startBusinessCallTerminalFlight = (
    owner: CampaignOwner,
    campaignId: string,
    intent: BusinessCallTerminalIntent,
    run: (flight: BusinessCallTerminalFlight) => Promise<PublicCampaignSnapshot>,
  ): Promise<PublicCampaignSnapshot> => {
    const key = businessCallTerminalFlightKey(owner, campaignId);
    const flights = businessCallTerminalFlights();
    const existing = flights.get(key);
    if (existing) {
      // This assignment is intentionally before any await in `stop()`: a
      // person pressing Stop wins over a completion that is currently awaiting
      // media/native cleanup, while duplicate completion callbacks remain one
      // shared flight.
      if (intent === 'stop') existing.intent = 'stop';
      return existing.promise!;
    }
    const flight: BusinessCallTerminalFlight = {
      intent,
      promise: null,
      cleanup: null,
    };
    // Install the deferred before entering `run`. A native bridge test double
    // (and a real transport callback) can synchronously deliver Stop while
    // `run` is issuing its first asynchronous cleanup request; that nested
    // call must receive this shared promise, never a transient null slot.
    let resolveFlight: (value: PublicCampaignSnapshot) => void;
    let rejectFlight: (reason?: unknown) => void;
    const promise = new Promise<PublicCampaignSnapshot>((resolve, reject) => {
      resolveFlight = resolve;
      rejectFlight = reject;
    });
    flight.promise = promise;
    flights.set(key, flight);
    void run(flight).then(resolveFlight!, rejectFlight!);
    void promise.then(
      () => { if (flights.get(key) === flight) flights.delete(key); },
      () => { if (flights.get(key) === flight) flights.delete(key); },
    );
    return promise;
  };

  const failAutomaticBusinessRealtimeStart = async (
    owner: CampaignOwner,
    campaignId: string,
  ): Promise<PublicCampaignSnapshot> => {
    const initial = requireOwned(options.store, owner, campaignId);
    const { scope, attempt, candidate } = automaticBusinessRealtimeAttemptFor(initial, owner);
    let mediaStopped = true;
    const active = activeBusinessRealtime;
    if (active && sameBusinessRealtimeScope(active.scope, scope)) {
      active.stopRequested = true;
      active.phase = 'stopping';
      active.abortController.abort();
      try {
        await stopActiveBusinessRealtime(active);
        if (activeBusinessRealtime === active) activeBusinessRealtime = null;
      } catch {
        mediaStopped = false;
        // Retain an exact, stop-only owner when host teardown is ambiguous. A
        // later takeover may retry it, but no replacement start can race it.
        if (activeBusinessRealtime === active) {
          active.phase = active.audioActive ? 'active' : 'active_muted';
          active.stopPromise = null;
        }
      }
    } else if (active) {
      mediaStopped = false;
    }

    try {
      businessRealtimeRegistry.revoke({ ...scope, now: now() });
    } catch {
      mediaStopped = false;
    }
    directCallBriefs.delete(campaignId);

    let nativeEnded = false;
    try {
      const bridge = options.nativeBridge || createLocalConciergeNativeBridge({ timeoutMs: 30_000 });
      if (typeof bridge.hangup === 'function') {
        const status = await bridge.hangup({
          operationId: attempt.nativeOperationId!,
          campaignId,
          attemptId: attempt.id,
          candidateId: candidate.id,
        });
        nativeEnded = status.state === 'ended'
          && status.active === false
          && sameNativeOperation(status.operation, {
            operationId: attempt.nativeOperationId!,
            campaignId,
            attemptId: attempt.id,
            candidateId: candidate.id,
          });
      }
    } catch {
      nativeEnded = false;
    }

    // The native cleanup itself can take several seconds. If the agent's
    // exact result arrived during that window, finish through its normal
    // authority rather than writing a transport failure over it.
    if (readBusinessCallResult({ ...scope, now: now() })) {
      try {
        return await coordinator.completeAutomatedBusinessCall(owner, campaignId);
      } catch {
        // A failed exact completion still falls through to the fail-closed
        // cleanup transition below. It never manufactures an outcome.
      }
    }
    const latest = requireOwned(options.store, owner, campaignId);
    if (isTerminalCampaignStatus(latest.status)) return toPublicCampaignSnapshot(latest);
    const failedAt = now();
    const cleanupVerified = mediaStopped && nativeEnded;
    const next = transition(latest, cleanupVerified ? 'fail' : 'recover', failedAt, {
      attempts: latest.attempts.map((value) => value.id === attempt.id ? {
        ...value,
        status: cleanupVerified ? 'failed' : 'interrupted_unknown',
        endedAt: iso(failedAt),
        disposition: cleanupVerified ? 'transport_error' : 'interrupted_unknown',
        summary: cleanupVerified
          ? 'Cortex could not attach the AI call-audio route before its pre-answer deadline.'
          : 'Cortex could not verify complete AI-media and Phone cleanup after the media-start deadline.',
      } : value),
      pendingCallAuthority: supersedePendingCallAuthority(latest.pendingCallAuthority),
      callAuthority: revokeAuthority(latest.callAuthority, failedAt),
      commitAuthority: revokeAuthority(latest.commitAuthority, failedAt),
      pendingCommitDecision: supersedePendingCommitDecision(latest.pendingCommitDecision),
      blockers: [{
        code: cleanupVerified ? 'business_realtime_start_timeout' : 'business_realtime_start_cleanup_unverified',
        message: cleanupVerified
          ? 'The Phone attempt was ended because Cortex could not attach AI call audio in time.'
          : 'Cortex could not verify complete Phone/media cleanup. Inspect Phone before any retry.',
      }],
    });
    noProtectedCallData(campaignId);
    const persisted = persist(
      next,
      cleanupVerified
        ? 'campaign.business_realtime_start_timed_out'
        : 'campaign.business_realtime_start_cleanup_unverified',
      failedAt,
      {
        muted: true,
        native_hangup_verified: nativeEnded,
        media_stop_verified: mediaStopped,
      },
    );
    // A terminal transport failure cannot use a late agent result, but do not
    // erase one before the durable transition is written: that would race an
    // in-flight exact result tool and make the failure look model-decided.
    revokeBusinessCallResult(scope);
    return toPublicCampaignSnapshot(persisted);
  };

  /**
   * Reconcile a Phone call that ended outside the agent-owned completion path.
   *
   * This is observation and safety cleanup only. It must never request a
   * hangup, infer the conversation's semantic result, or create one on the
   * voice agent's behalf. If the agent already recorded its own result, its
   * normal completion path remains authoritative.
   */
  const reconcileExternallyEndedConversingCall = async (input: {
    owner: CampaignOwner;
    campaignId: string;
    attemptId: string;
    scope: LocalConciergeBusinessRealtimeScope | null;
  }): Promise<void> => {
    if (readBusinessCallResult({
      owner: input.owner,
      campaignId: input.campaignId,
      attemptId: input.attemptId,
      now: now(),
    })) {
      try {
        await coordinator.completeAutomatedBusinessCall(input.owner, input.campaignId);
        return;
      } catch {
        // Fall through to the bounded finalization below.
      }
    }
    const endedAt = now();
    const mediaStopped = input.scope
      ? await stopExactAutomaticBusinessRealtime(input.scope)
      : true;
    directTargets.delete(input.campaignId);
    directCallBriefs.delete(input.campaignId);
    const latest = options.store.read(input.campaignId);
    if (!latest || isTerminalCampaignStatus(latest.status)) return;
    const summary = mediaStopped
      ? 'Phone reported that the call ended before the voice agent recorded a completion result.'
      : 'Phone reported that the call ended before the voice agent recorded a completion result, and Cortex could not verify AI-media cleanup.';
    const finalized = transition(latest, 'recover', endedAt, {
      attempts: latest.attempts.map((value) => value.id === input.attemptId ? {
        ...value,
        status: 'interrupted_unknown',
        endedAt: iso(endedAt),
        disposition: 'interrupted_unknown',
        summary,
      } : value),
      callAuthority: revokeAuthority(latest.callAuthority, endedAt),
      blockers: [{
        code: mediaStopped
          ? 'business_realtime_external_end_without_result'
          : 'business_realtime_stop_unverified',
        message: mediaStopped
          ? 'Phone ended before the voice agent supplied a completion result. Cortex did not create one.'
          : 'Phone ended, but Cortex could not verify AI-media cleanup. Inspect audio state before retrying.',
      }],
    });
    persist(
      finalized,
      mediaStopped
        ? 'campaign.business_realtime_external_end_without_result'
        : 'campaign.business_realtime_stop_unverified',
      endedAt,
      { media_stop_verified: mediaStopped, native_end_observed: true },
    );
  };

  /**
   * Observe the end of a call that is already conversing.
   *
   * The dial flow returns as soon as remote speech has preserved the media
   * scope, and the native connected detector may never have fired on this
   * Phone build. Without an owner watching for the end, a callee hangup is
   * never noticed: the campaign stays `running`/`conversing` forever and the
   * initiating turn waits on a call that is already over. This is that owner.
   * It only observes and reconciles external state; it never dials, redials,
   * speaks, creates a result, or ends a live Phone call.
   */
  const watchConversingCallEnd = (input: {
    owner: CampaignOwner;
    campaignId: string;
    attemptId: string;
    operation: { operationId: string; campaignId: string; attemptId: string; candidateId: string };
    bridge: Pick<LocalConciergeNativeBridge, 'status'>;
    scope: LocalConciergeBusinessRealtimeScope | null;
  }): void => {
    if (conversingEndWatchers.has(input.campaignId)) return;
    conversingEndWatchers.add(input.campaignId);
    void (async () => {
      const deadline = now() + CONVERSING_CALL_END_MAX_MS;
      try {
        while (now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, CONVERSING_CALL_END_POLL_MS));
          const campaign = options.store.read(input.campaignId);
          if (!campaign || isTerminalCampaignStatus(campaign.status)) return;
          const attempt = campaign.attempts.find((value) => value.id === input.attemptId);
          if (!attempt || TERMINAL_ATTEMPT_STATUSES.has(attempt.status)) return;
          let nativeStatus;
          try {
            nativeStatus = await input.bridge.status();
          } catch {
            // A transient host/bridge error is not call evidence. Keep the
            // live call untouched and try again on the next tick.
            continue;
          }
          const sameOperation = sameNativeOperation(nativeStatus.operation, input.operation);
          const ended = nativeStatus.state === 'ended'
            || !sameOperation
            || (!nativeStatus.active && !nativeStatus.blocksNewCalls);
          if (!ended) continue;

          await reconcileExternallyEndedConversingCall({
            owner: input.owner,
            campaignId: input.campaignId,
            attemptId: input.attemptId,
            scope: input.scope,
          });
          return;
        }
      } finally {
        conversingEndWatchers.delete(input.campaignId);
      }
    })();
  };

  const resolveArea = async (campaign: LocalConciergeCampaign, signal?: AbortSignal): Promise<SearchArea> => {
    const location = campaign.spec.location;
    if (location.kind === 'explicit_area') {
      if (location.coordinates) {
        return {
          label: location.label,
          coordinates: location.coordinates,
          timezone: campaign.spec.timezone,
          countryCode: location.countryCode,
          source: 'explicit_area',
        };
      }
      if (!places.resolveArea) coordinatorError('The configured Places adapter cannot resolve a named area.', 'local_concierge_places_unavailable');
      const resolved = await places.resolveArea({
        label: location.label,
        languageCode: campaign.spec.preferredLanguage,
        countryCode: location.countryCode,
        signal,
      });
      // The campaign-provided timezone is the authoritative user selection;
      // map geocoding must not silently rewrite temporal constraints.
      return { ...resolved, timezone: campaign.spec.timezone, source: 'explicit_area' };
    }
    return {
      label: location.kind === 'coordinates' ? location.label || 'Pinned coordinates' : 'Approved current location',
      coordinates: { latitude: location.latitude, longitude: location.longitude },
      timezone: campaign.spec.timezone,
      countryCode: location.countryCode,
      source: location.kind,
    };
  };

  const coordinator: LocalConciergeCoordinator = {
    create(input) {
      const at = now();
      const evidence = createUserIntentEvidence({
        campaignId: null,
        owner: input.owner,
        turnId: input.turnId,
        userMessage: input.actualUserMessage,
        now: at,
      });
      const campaign = createCampaign({ owner: input.owner, spec: input.spec, intentEvidence: evidence, now: at });
      options.store.create(campaign);
      return toPublicCampaignSnapshot(campaign);
    },

    createFromTurnEvidence(input) {
      const at = now();
      const campaign = createCampaign({
        owner: input.owner,
        spec: input.spec,
        intentEvidence: input.intentEvidence,
        now: at,
      });
      options.store.create(campaign);
      return toPublicCampaignSnapshot(campaign);
    },

    createDirectCall(input) {
      if (!localConciergeFeatureFlags().directCall && !options.allowSyntheticDial) {
        coordinatorError('Direct-number staging is not enabled on this machine.', 'local_concierge_feature_disabled');
      }
      const at = now();
      const normalizedPhone = directPhone(input.phoneNumber);
      const rawPurpose = directCallPurpose(input.purpose);
      const reviewPurpose = directCallPurpose(input.reviewPurpose ?? rawPurpose);
      const purpose = directCallBriefWithSpeechLanguageContext(rawPurpose);
      if (!purpose) {
        coordinatorError('The direct-call purpose is invalid.', 'local_concierge_direct_call_invalid_input');
      }
      // A direct-stage click is intentionally not classified as text consent:
      // it is only opaque draft provenance. The random value avoids creating a
      // brute-forceable fingerprint of the private number/purpose pair.
      const evidence: UserIntentEvidence = {
        id: randomUUID(),
        campaignId: null,
        owner: input.owner,
        turnId: nonPhoneOpaqueId('direct-stage'),
        messageDigest: randomBytes(32).toString('hex'),
        createdAt: iso(at),
        explicitCallConsent: false,
      };
      const initial = createCampaign({
        owner: input.owner,
        spec: directCallSpec(),
        intentEvidence: evidence,
        now: at,
        targetKind: 'direct_number',
      });
      const candidateId = nonPhoneOpaqueId('direct-candidate');
      const campaign: LocalConciergeCampaign = {
        ...initial,
        status: 'candidates_ready',
        candidateSetVersion: 1,
        candidates: [{
          id: candidateId,
          provider: 'direct_number',
          providerPlaceId: nonPhoneOpaqueId('direct-target'),
          displayName: 'Direct user-supplied number',
          formattedAddress: null,
          primaryType: 'direct_number',
          businessStatus: 'operational',
          openingConfidence: 'unknown',
          websiteUrl: null,
          mapsUrl: null,
          rating: null,
          ratingCount: null,
          priceLevel: null,
          phoneMasked: maskedPhone(normalizedPhone),
          phoneHash: saltedPhoneHash(normalizedPhone, phoneHashSalt),
          distanceMeters: null,
          rankScore: 100,
          rankReasons: ['direct_number'],
          attribution: DIRECT_NUMBER_ATTRIBUTION,
        }],
        blockers: [{
          code: 'direct_target_review_required',
          message: 'Review and explicitly approve an exact proposal before any future call action.',
        }],
      };
      options.store.create(campaign);
      // Store creation has no event log by design; write one sanitized event
      // after the exact redacted target exists. Its payload proves no target
      // text crossed persistence.
      const persisted = persist(withRevision(campaign, at, {}), 'campaign.direct_target_staged', at, {
        candidate_count: 1,
        target_kind: 'direct_number',
      });
      // Do this last. A failed durable event write leaves an intentionally
      // inert/recoverable campaign but never strands a raw target in memory.
      directTargets.set(campaign.id, {
        owner: input.owner,
        candidateId,
        normalizedPhone,
        purpose,
        reviewPurpose,
      });
      return toPublicCampaignSnapshot(persisted);
    },

    directCallNumber(owner, campaignId) {
      const campaign = requireOwned(options.store, owner, campaignId);
      return directCallBriefs.get(campaign.id)?.phoneNumber ?? null;
    },

    readDirectCallReview(owner, campaignId) {
      const campaign = requireOwned(options.store, owner, campaignId);
      // A direct target is reviewable only while its live, owner-bound draft
      // can still be explicitly approved. The raw number never survives a
      // completed handoff, Stop/recovery, or a process restart.
      if (campaign.targetKind !== 'direct_number'
        || (campaign.status !== 'candidates_ready' && campaign.status !== 'awaiting_call_authority')) {
        coordinatorError('The direct-call target is no longer available for review.', 'local_concierge_direct_call_target_unavailable');
      }
      const target = directTargets.get(campaign.id);
      if (!target
        || !ownerEquals(target.owner, owner)
        || !campaign.candidates.some((candidate) => candidate.id === target.candidateId)) {
        coordinatorError('The direct-call target is no longer available for review.', 'local_concierge_direct_call_target_unavailable');
      }
      return Object.freeze({ phoneNumber: target.normalizedPhone, purpose: target.reviewPurpose });
    },

    createDirectCallFromTurnEvidence(input) {
      if (!input.intentEvidence.explicitCallConsent
        || input.intentEvidence.campaignId !== null
        || !ownerEquals(input.intentEvidence.owner, input.owner)) {
        coordinatorError('Explicit user call consent is required.', 'local_concierge_call_authority_requires_user_evidence');
      }
      // Reuse the renderer-safe staging implementation for target validation
      // and protected in-memory storage, then replace only its random draft
      // provenance with the host-minted initiating-turn digest. This method is
      // synchronous, so no provider or renderer can observe the intermediate
      // random evidence and turn it into authority.
      const staged = coordinator.createDirectCall({
        owner: input.owner,
        phoneNumber: input.phoneNumber,
        purpose: input.purpose,
      });
      const current = requireOwned(options.store, input.owner, staged.id);
      const at = now();
      const updated = withRevision(current, at, {
        intentEvidence: {
          ...input.intentEvidence,
          // The input must still be unattached host evidence, but every
          // durable campaign snapshot requires evidence rebound to its exact
          // campaign id. Authority creation below compares the same digest.
          campaignId: current.id,
          owner: { ...input.owner },
        },
        blockers: [{
          code: 'direct_target_authorized_by_initiating_turn',
          message: 'The initiating user message authorizes this one exact direct-number call.',
        }],
      });
      return toPublicCampaignSnapshot(persist(updated, 'campaign.direct_target_bound_to_turn', at, {
        target_kind: 'direct_number',
        explicit_call_consent: true,
      }));
    },

    get(owner, campaignId) {
      return toPublicCampaignSnapshot(requireOwned(options.store, owner, campaignId));
    },

    list(owner) {
      return options.store.listOwned(owner);
    },

    async search(owner, campaignId, signal) {
      const initial = requireOwned(options.store, owner, campaignId);
      if (initial.status !== 'searchable') {
        coordinatorError('This campaign is not ready for discovery.', 'local_concierge_search_not_ready');
      }
      if (!localConciergeFeatureFlags().placesSearch && !(options.places && options.allowSyntheticDial)) {
        coordinatorError('Local Concierge discovery is not enabled on this machine.', 'local_concierge_feature_disabled');
      }
      const at = now();
      let campaign = persist(transition(initial, 'start_search', at), 'campaign.search_started', at);
      try {
        const area = await resolveArea(campaign, signal);
        const result = await places.search({
          category: campaign.spec.category,
          area,
          radiusMeters: campaign.spec.radiusMeters,
          languageCode: campaign.spec.preferredLanguage,
          maxResults: MAX_CANDIDATES,
        }, { signal });
        const safeCandidates = result.candidates
          .map(publicCandidate)
          .filter((candidate): candidate is ProtectedCampaignCandidate => candidate !== null)
          .filter((candidate) => candidate.businessStatus !== 'permanently_closed')
          .slice(0, MAX_CANDIDATES);
        const protectedById = new Map(safeCandidates.map((candidate) => [candidate.id, candidate]));
        protectedCandidates().set(campaign.id, protectedById);
        const nextAt = now();
        campaign = transition(campaign, safeCandidates.length ? 'search_succeeded' : 'search_empty', nextAt, {
          candidates: safeCandidates.map(({ normalizedPhone: _normalizedPhone, ...candidate }) => candidate),
          candidateSetVersion: campaign.candidateSetVersion + 1,
          blockers: safeCandidates.length ? [] : [{
            code: 'no_callable_candidates',
            message: 'No qualifying public business phone numbers were found in the requested area.',
          }],
        });
        return toPublicCampaignSnapshot(persist(campaign, safeCandidates.length ? 'campaign.search_succeeded' : 'campaign.search_empty', nextAt, {
          candidate_count: safeCandidates.length,
          exhausted_radius: result.exhaustedRadius,
        }));
      } catch (cause) {
        const failedAt = now();
        // Provider diagnostics can contain arbitrary place text. Persist only a
        // reviewed code and a generic user-facing message, never a raw error.
        const code = typeof (cause as { code?: unknown })?.code === 'string'
          && /^[a-z][a-z0-9._-]{0,95}$/.test((cause as { code: string }).code)
          ? (cause as { code: string }).code
          : 'places_unavailable';
        const failed = transition(campaign, 'fail', failedAt, {
          blockers: [{ code: 'places_search_failed', message: 'Local business discovery could not complete.' }],
        });
        persist(failed, 'campaign.search_failed', failedAt, { code });
        throw cause;
      }
    },

    requestCallAuthority(owner, campaignId) {
      const current = requireOwned(options.store, owner, campaignId);
      if (current.status !== 'candidates_ready') {
        coordinatorError('Candidate discovery must finish before requesting call authority.', 'local_concierge_authority_not_ready');
      }
      const candidateIds = candidateSetForAuthority(current);
      if (!candidateIds.length) {
        coordinatorError('No safe callable candidate is available for review.', 'local_concierge_authority_no_candidates');
      }
      const at = now();
      const proposal = createPendingCallAuthority({
        campaign: current,
        candidateIds,
        expiresAt: iso(at + AUTHORITY_PROPOSAL_LIFETIME_MS),
        now: at,
      });
      const next = transition(current, 'request_call_authority', at, {
        pendingCallAuthority: proposal,
        callAuthority: null,
        blockers: [{
          code: 'explicit_call_authority_required',
          message: 'Review and explicitly approve this exact candidate set before any call can start.',
        }],
      });
      return toPublicCampaignSnapshot(persist(next, 'campaign.call_authority_requested', at, {
        candidate_count: candidateIds.length,
        proposal_id: proposal.id,
      }));
    },

    approveCallAuthority(input) {
      const current = requireOwned(options.store, input.owner, input.campaignId);
      const proposal = current.pendingCallAuthority;
      if (!proposal || proposal.id !== input.proposalId || current.status !== 'awaiting_call_authority') {
        coordinatorError('The call authority proposal is no longer current.', 'local_concierge_call_authority_invalid');
      }
      const at = now();
      const evidence = createUserIntentEvidence({
        campaignId: current.id,
        owner: input.owner,
        turnId: input.turnId,
        userMessage: input.actualUserMessage,
        now: at,
      });
      const approved = approvePendingCallAuthority({
        campaign: current,
        proposal,
        owner: input.owner,
        actualUserEvidence: evidence,
        actualUserMessage: input.actualUserMessage,
        now: at,
      });
      const next = transition(current, 'call_authority_granted', at, {
        pendingCallAuthority: approved.proposal,
        callAuthority: approved.authority,
        blockers: [],
      });
      return toPublicCampaignSnapshot(persist(next, 'campaign.call_authority_granted', at, {
        authority_id: approved.authority.id,
      }));
    },

    approveCallAuthorityFromRenderer(input) {
      const current = requireOwned(options.store, input.owner, input.campaignId);
      const proposal = current.pendingCallAuthority;
      if (!proposal || proposal.id !== input.proposalId || current.status !== 'awaiting_call_authority') {
        coordinatorError('The call authority proposal is no longer current.', 'local_concierge_call_authority_invalid');
      }
      const at = now();
      const approved = approvePendingCallAuthorityFromRenderer({
        campaign: current,
        proposal,
        owner: input.owner,
        proposalId: input.proposalId,
        now: at,
      });
      const next = transition(current, 'call_authority_granted', at, {
        pendingCallAuthority: approved.proposal,
        callAuthority: approved.authority,
        blockers: [],
      });
      return toPublicCampaignSnapshot(persist(next, 'campaign.call_authority_granted', at, {
        authority_id: approved.authority.id,
        approval_source: approved.evidence.source,
      }));
    },

    authorizeDirectCallFromTurnEvidence(input) {
      const current = requireOwned(options.store, input.owner, input.campaignId);
      if (current.status !== 'candidates_ready'
        || current.targetKind !== 'direct_number'
        || current.candidates.length !== 1
        || !input.intentEvidence.explicitCallConsent
        || input.intentEvidence.campaignId !== null
        || !ownerEquals(input.intentEvidence.owner, input.owner)
        || input.intentEvidence.messageDigest !== current.intentEvidence.messageDigest) {
        coordinatorError('The direct call is not bound to this initiating user turn.', 'local_concierge_call_authority_requires_user_evidence');
      }
      const candidateId = current.candidates[0]!.id;
      const at = now();
      const proposal = createPendingCallAuthority({
        campaign: current,
        candidateIds: [candidateId],
        expiresAt: iso(at + AUTHORITY_PROPOSAL_LIFETIME_MS),
        now: at,
      });
      const pending = transition(current, 'request_call_authority', at, {
        pendingCallAuthority: proposal,
        callAuthority: null,
        blockers: [],
      });
      const persistedPending = persist(pending, 'campaign.call_authority_requested_from_initiating_turn', at, {
        authority_id: proposal.id,
        one_message_authority: true,
      });
      const campaignEvidence: UserIntentEvidence = {
        ...input.intentEvidence,
        campaignId: current.id,
        owner: { ...input.owner },
      };
      const authority = createCallAuthority({
        campaign: persistedPending,
        intentEvidence: campaignEvidence,
        candidateIds: [candidateId],
        authorityId: proposal.id,
        disclosureMode: proposal.disclosureMode,
        permittedPiiKeys: proposal.permittedPiiKeys,
        expiresAt: proposal.expiresAt,
        now: at,
      });
      const approvedProposal: PendingCallAuthority = {
        ...proposal,
        status: 'approved',
        approvalEvidenceDigest: input.intentEvidence.messageDigest,
      };
      const granted = transition(persistedPending, 'call_authority_granted', at, {
        pendingCallAuthority: approvedProposal,
        callAuthority: authority,
        blockers: [],
      });
      return toPublicCampaignSnapshot(persist(granted, 'campaign.call_authority_granted_from_initiating_turn', at, {
        authority_id: authority.id,
        one_message_authority: true,
      }));
    },

    async startAutomatedDirectCall(owner, campaignId) {
      const phonePlatform = localConciergePhonePlatformForProcess();
      const phoneConfig = LOCAL_CONCIERGE_PHONE_PLATFORM_CONFIG[phonePlatform];
      const isWindowsPhoneLink = phonePlatform === 'windows';
      const {
        phoneAppLabel,
        automationFlag,
        nativeUnavailableCode,
        nativeUnknownCode,
        nativeBusyCode,
        notReadyCode,
        dialTransport,
        dialingBlockerCode,
      } = phoneConfig;
      let lease: ReturnType<typeof campaignLease> = null;
      let prepared: LocalConciergeCampaign | null = null;
      let operation: { operationId: string; campaignId: string; attemptId: string; candidateId: string } | null = null;
      let automaticRealtimeScope: LocalConciergeBusinessRealtimeScope | null = null;
      let nativeDialFailureCode: string | null = null;
      type AutomatedNativeBridge = Pick<LocalConciergeNativeBridge, 'readiness' | 'dial' | 'hangup' | 'status'>
        & Partial<Pick<LocalConciergeNativeBridge, 'reconcile'>>;
      let bridge: AutomatedNativeBridge | null = null;
      /**
       * Did this exact call reach a real conversation?
       *
       * The durable record is the authority. The in-memory realtime entry is
       * released as soon as media stops, so requiring it here meant a call
       * that had genuinely been talking was later classified as never
       * verified — wiping a live conversation to `recovery_required` and
       * discarding its record. Durable proof is exact on its own: this owner's
       * campaign is still running, its blocker records the observed remote
       * speech, and this exact attempt is conversing.
       */
      const hasExactCalleeSpeechProof = (): boolean => {
        const scope = automaticRealtimeScope;
        if (!scope) return false;
        const active = activeBusinessRealtime;
        if (active
          && sameBusinessRealtimeScope(active.scope, scope)
          && !active.firstCalleeSpeechObserved) return false;
        const campaign = options.store.read(scope.campaignId);
        return !!campaign
          && campaign.status === 'running'
          && campaign.blockers.some((blocker) => blocker.code === 'automatic_callee_speech_observed')
          && campaign.attempts.some((attempt) => attempt.id === scope.attemptId && attempt.status === 'conversing');
      };
      try {
        // An automatic Phone call is never an audio-free fallback. The native
        // dial is an irreversible external side effect, while the required
        // isolated Realtime adapter is the only path that can make the call
        // safe and useful. Reject before even probing Phone when the adapter
        // is absent or its feature gate is unavailable (for example a normal
        // packaged build without signed Call Audio evidence).
        if (!businessRealtimeEnabled()) {
          coordinatorError('AI call audio is unavailable on this machine.', 'local_concierge_business_realtime_unavailable');
        }
        if (!localConciergeFeatureFlags()[automationFlag] && !options.allowSyntheticDial) {
          coordinatorError(`Automatic ${phoneAppLabel} control is not enabled on this machine.`, 'local_concierge_feature_disabled');
        }
        lease = campaignLease();
        if (!lease) coordinatorError('Another Local Concierge campaign is active.', 'local_concierge_campaign_busy');
        const candidateBridge = options.nativeBridge || createLocalConciergeNativeBridge({ timeoutMs: 60_000 });
        if (typeof candidateBridge.dial !== 'function'
          || typeof candidateBridge.hangup !== 'function'
          || typeof candidateBridge.status !== 'function') {
          coordinatorError(`Automatic ${phoneAppLabel} control is unavailable.`, nativeUnavailableCode);
        }
        bridge = candidateBridge as AutomatedNativeBridge;

        // A prior dial can finish at the HTTP boundary while its exact native
        // operation remains conservatively locked as unknown. Reconcile only
        // that status-returned scope and only in cleanup-eligible ambiguous
        // states. A healthy dialing/ringing/connected operation is never
        // auto-stopped here, and this branch never retries or redials it.
        const previousNativeStatus = await bridge.status();
        if (previousNativeStatus.active || previousNativeStatus.blocksNewCalls) {
          const previousOperation = previousNativeStatus.operation;
          const cleanupEligible = previousNativeStatus.active
            && previousNativeStatus.blocksNewCalls
            && !!previousOperation
            && ['unknown', 'ending', 'blocked'].includes(previousNativeStatus.state)
            && typeof bridge.reconcile === 'function';
          if (!cleanupEligible || !previousOperation || typeof bridge.reconcile !== 'function') {
            // A healthy call or its ordinary cleanup belongs to the existing
            // operation. Never end it, wait for it, or let a later request
            // silently inherit its authority. The later campaign gets a
            // durable, actionable busy result with no dial side effect.
            coordinatorError(`Automatic ${phoneAppLabel} control has an active operation.`, nativeBusyCode);
          }
          const reconciled = await bridge.reconcile(previousOperation);
          if (reconciled.state !== 'ended'
            || reconciled.active
            || reconciled.blocksNewCalls
            || !sameNativeOperation(reconciled.operation, previousOperation)) {
            coordinatorError(`Automatic ${phoneAppLabel} cleanup could not verify idle.`, nativeUnknownCode);
          }
        }
        const readiness = await bridge.readiness();
        // `unknown` is fail-closed below through readiness. It can mean that
        // a no-call media preflight did not complete, not that Phone has an
        // active call. Only an explicit native busy observation may surface
        // the Phone-busy outcome here.
        if (readiness.currentCall === 'busy') {
          coordinatorError(`Automatic ${phoneAppLabel} control has an active call.`, nativeBusyCode);
        }
        if (readiness.currentCall !== 'idle' || !readiness.readyForDial || !readiness.readyForAutomated) {
          // Contention is the one cause the user can act on directly, so keep
          // its exact outcome instead of folding it into the generic refusal.
          if (readiness.rows.some((row) => row.key === 'audio_route'
            && row.status === 'fail' && row.blocker?.code === 'audio_route_in_use')) {
            const routeLabel = isWindowsPhoneLink ? 'VoiceMeeter call audio' : 'BlackHole';
            coordinatorError(`${routeLabel} is already in use by another audio application.`, 'local_concierge_audio_route_in_use');
          }
          coordinatorError(
            `Automatic ${phoneAppLabel} control is not ready (${readinessFailureSummary(readiness)}).`,
            nativeUnavailableCode,
          );
        }
        const current = requireOwned(options.store, owner, campaignId);
        if (current.status !== 'awaiting_call_authority' || current.targetKind !== 'direct_number') {
          coordinatorError(`This direct number is not ready for an automatic ${phoneAppLabel} call.`, notReadyCode);
        }
        const target = directTargets.get(current.id);
        const candidate = current.candidates[0];
        if (!target || !candidate || !candidate.phoneHash
          || target.candidateId !== candidate.id
          || !ownerEquals(target.owner, owner)) {
          coordinatorError('The staged direct target is no longer available after host recovery.', 'local_concierge_direct_call_target_unavailable');
        }
        const at = now();
        const authority = validateCallAuthority({
          authority: current.callAuthority,
          campaign: current,
          authorityId: current.callAuthority?.id || '',
          owner,
          now: at,
        });
        const operationId = nonPhoneOpaqueId(isWindowsPhoneLink ? 'windows-phone-link-auto' : 'macos-auto');
        const attemptId = nonPhoneOpaqueId(isWindowsPhoneLink ? 'windows-phone-link-attempt' : 'macos-attempt');
        operation = { operationId, campaignId: current.id, attemptId, candidateId: candidate.id };
        automaticRealtimeScope = { owner: { ...owner }, campaignId: current.id, attemptId };
        const capabilityKey = options.macosContinuityCapabilityKey || macosContinuityCapabilityKeyFromEnvironment();
        const dialCapability = mintMacosContinuityCapability({
          key: capabilityKey,
          operation,
          phone: target.normalizedPhone,
          now: at,
        });
        const attempt: CampaignAttempt = {
          id: attemptId,
          campaignId: current.id,
          candidateId: candidate.id,
          phoneHash: candidate.phoneHash,
          status: 'dialing',
          startedAt: iso(at),
          endedAt: null,
          facts: [],
          summary: null,
          nativeOperationId: operationId,
          disposition: null,
        };
        prepared = persist(transition(current, 'start_running', at, {
          attempts: [...current.attempts, attempt],
          blockers: [{
            code: dialingBlockerCode,
            message: 'Cortex is dialing the exact number authorized by the initiating user message.',
          }],
        }), 'campaign.automatic_phone_dial_started', at, {
          transport: dialTransport,
        });

        const dialRequest = bridge.dial({ ...operation, dialCapability });
        let dialSettled = false;
        void dialRequest.catch(() => undefined).finally(() => { dialSettled = true; });
        let nativeStatus: Awaited<typeof dialRequest>;
        let preanswerReady = false;
        const acceptExactNativeDial = (): void => {
          if (preanswerReady
            || !['dialing', 'ringing', 'connected'].includes(nativeStatus.state)
            || !sameNativeOperation(nativeStatus.operation, operation!)) return;
          const latest = requireOwned(options.store, owner, current.id);
          if (latest.status !== 'running') return;
          const acceptedAt = now();
          const accepted = withRevision(latest, acceptedAt, {
            attempts: latest.attempts.map((value) => value.id === attemptId ? {
              ...value,
              status: nativeStatus.state === 'ringing' ? 'ringing' : value.status,
            } : value),
            // The exact native controller has now accepted the one operation;
            // this is the first physical side-effect boundary. Consume the
            // one-use authority before exposing any media bootstrap.
            callAuthority: consumeCallAuthority(authority, acceptedAt),
            blockers: [{
              code: isWindowsPhoneLink ? 'automatic_phone_link_preanswer_ready' : 'automatic_phone_preanswer_ready',
              message: `The exact ${phoneAppLabel} dialing attempt is active; Cortex is preparing isolated call audio in listen-only mode.`,
            }],
          });
          persist(accepted, 'campaign.business_realtime_preanswer_ready', acceptedAt, {
            native_dial_accepted: true,
            model_output_muted: true,
          });
          // Retain the private purpose only after the native controller has
          // accepted this exact operation. This avoids making Cortex's own
          // early BlackHole capture look like preflight contention.
          directCallBriefs.set(current.id, { purpose: target.purpose, phoneNumber: target.normalizedPhone });
          preanswerReady = true;
        };
        // Entering the number takes many seconds. Prepare AI media as soon as
        // the native side reports this exact operation dialing (it holds the
        // audio route by then), so the greeting is ready when someone answers.
        for (;;) {
          await Promise.race([dialRequest.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 250))]);
          if (dialSettled) break;
          const early = await bridge.status().catch(() => null);
          if (dialSettled) break;
          if (early?.state === 'dialing') {
            nativeStatus = early;
            acceptExactNativeDial();
          }
        }
        nativeStatus = await dialRequest;
        acceptExactNativeDial();
        const deadline = Date.now() + 75_000;
        while (['preparing', 'dialing', 'ringing'].includes(nativeStatus.state) && Date.now() < deadline) {
          const latest = requireOwned(options.store, owner, current.id);
          if (latest.status === 'stopped') {
            await bridge.hangup(operation).catch(() => undefined);
            directTargets.delete(current.id);
            directCallBriefs.delete(current.id);
            return toPublicCampaignSnapshot(latest);
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
          nativeStatus = await bridge.status();
          acceptExactNativeDial();
        }
        const sameOperation = nativeStatus.operation
          && nativeStatus.operation.operationId === operationId
          && nativeStatus.operation.campaignId === current.id
          && nativeStatus.operation.attemptId === attemptId
          && nativeStatus.operation.candidateId === candidate.id;
        if (nativeStatus.state === 'unknown' && sameOperation) {
          nativeDialFailureCode = nativeStatus.blocker?.code || null;
          const dialFailureDetail = automaticDialFailureDetail(nativeDialFailureCode);
          if (dialFailureDetail) {
            coordinatorError(
              `Automatic ${phoneAppLabel} dialing failed: ${dialFailureDetail}`,
              nativeUnknownCode,
            );
          }
        }
        const latest = requireOwned(options.store, owner, current.id);
        if (nativeStatus.state === 'connected' && nativeStatus.active && sameOperation && latest.status === 'running') {
          const connectedAt = now();
          const calleeSpeechObserved = hasExactCalleeSpeechProof();
          const connected = withRevision(latest, connectedAt, {
            attempts: latest.attempts.map((value) => value.id === attemptId ? {
              ...value,
              status: value.status === 'conversing' ? 'conversing' : 'connected',
            } : value),
            callAuthority: latest.callAuthority,
            blockers: calleeSpeechObserved ? latest.blockers : [{
                code: 'automatic_phone_connected',
                message: 'Phone reported the exact call connected; the server-owned AI opening is being prepared.',
              }],
          });
          directTargets.delete(current.id);
          // Keep an exact native end watcher even when callee speech has not
          // arrived yet. Windows Phone Link can finish its bounded observer
          // with a terminal cleanup after connection; without this watcher a
          // native end leaves the durable campaign stuck in `connected`.
          watchConversingCallEnd({
            owner,
            campaignId: current.id,
            attemptId,
            operation: { operationId, campaignId: current.id, attemptId, candidateId: candidate.id },
            bridge,
            scope: automaticRealtimeScope,
          });
          return toPublicCampaignSnapshot(persist(connected, 'campaign.automatic_phone_connected', connectedAt, {
            transport: dialTransport,
            evidence: 'connected_observed',
            callee_speech_observed: calleeSpeechObserved,
          }));
        }
        if (sameOperation
          && latest.status === 'running'
          && nativeStatus.state !== 'ended'
          && hasExactCalleeSpeechProof()) {
          // A first remote utterance is stronger call-media evidence than the
          // brittle Phone AX connected detector. Preserve this exact media
          // scope and never hang it up merely because native status remained
          // ringing/unknown after the bounded detector window.
          const preservedAt = now();
          directTargets.delete(current.id);
          // This return ends the dial flow while the call is still live, so
          // hand the call to an observer. Otherwise nothing notices the end.
          watchConversingCallEnd({
            owner,
            campaignId: current.id,
            attemptId,
            operation: { operationId, campaignId: current.id, attemptId, candidateId: candidate.id },
            bridge,
            scope: automaticRealtimeScope,
          });
          return toPublicCampaignSnapshot(persist(
            withRevision(latest, preservedAt, {}),
            'campaign.automatic_phone_state_preserved_by_callee_speech',
            preservedAt,
            {
              callee_speech_observed: true,
              native_state_verified: false,
            },
          ));
        }
        if (nativeStatus.state === 'ended' && sameOperation && latest.status === 'running') {
          const endedAt = now();
          const mediaStopped = automaticRealtimeScope
            ? await stopExactAutomaticBusinessRealtime(automaticRealtimeScope)
            : true;
          directTargets.delete(current.id);
          directCallBriefs.delete(current.id);
          if (!mediaStopped) {
            const recovered = transition(latest, 'recover', endedAt, {
              attempts: latest.attempts.map((value) => value.id === attemptId ? {
                ...value,
                status: 'interrupted_unknown',
                endedAt: iso(endedAt),
                disposition: 'interrupted_unknown',
                summary: 'The Phone call ended, but Cortex could not verify isolated media teardown.',
              } : value),
              callAuthority: revokeAuthority(latest.callAuthority, endedAt),
              blockers: [{
                code: 'business_realtime_stop_unverified',
                message: 'Phone ended, but Cortex could not verify AI-media cleanup. Inspect audio state before retrying.',
              }],
            });
            return toPublicCampaignSnapshot(persist(recovered, 'campaign.business_realtime_stop_unverified', endedAt, {
              media_stop_verified: false,
            }));
          }
          const exhausted = transition(latest, 'exhaust', endedAt, {
            attempts: latest.attempts.map((value) => value.id === attemptId ? {
              ...value,
              status: 'no_answer',
              endedAt: iso(endedAt),
              disposition: 'no_answer',
              summary: 'The call ended before a connection was observed.',
            } : value),
            callAuthority: latest.callAuthority?.status === 'active'
              ? consumeCallAuthority(authority, endedAt)
              : latest.callAuthority,
            blockers: [{ code: 'call_not_connected', message: 'The call ended before Cortex observed a connection.' }],
          });
          return toPublicCampaignSnapshot(persist(exhausted, 'campaign.automatic_phone_not_connected', endedAt, {
            disposition: 'no_answer',
          }));
        }
        coordinatorError(`Automatic ${phoneAppLabel} call state could not be verified.`, nativeUnknownCode);
      } catch (cause) {
        if (prepared && hasExactCalleeSpeechProof()) {
          const preservedAt = now();
          const latest = requireOwned(options.store, owner, prepared.id);
          directTargets.delete(prepared.id);
          // The monitor child failed or timed out while the call was already
          // conversing. Observe the end here too, or nothing ever will.
          if (operation && bridge) {
            watchConversingCallEnd({
              owner,
              campaignId: prepared.id,
              attemptId: operation.attemptId,
              operation,
              bridge,
              scope: automaticRealtimeScope,
            });
          }
          return toPublicCampaignSnapshot(persist(
            withRevision(latest, preservedAt, {}),
            'campaign.automatic_phone_state_preserved_by_callee_speech',
            preservedAt,
            {
              callee_speech_observed: true,
              native_state_verified: false,
            },
          ));
        }
        if (automaticRealtimeScope) {
          await stopExactAutomaticBusinessRealtime(automaticRealtimeScope).catch(() => false);
        }
        if (operation && bridge) await bridge.hangup(operation).catch(() => undefined);
        const failedAt = now();
        if (prepared) {
          const latest = requireOwned(options.store, owner, prepared.id);
          if (latest.status === 'running') {
            const dialFailureDetail = automaticDialFailureDetail(nativeDialFailureCode);
            const failureSummary = dialFailureDetail
              ? `Automatic ${phoneAppLabel} dialing failed: ${dialFailureDetail}`
              : `Automatic ${phoneAppLabel} call state could not be verified.`;
            const recovered = transition(latest, 'recover', failedAt, {
              attempts: latest.attempts.map((attempt) => attempt.id === operation?.attemptId ? {
                ...attempt,
                status: 'interrupted_unknown',
                endedAt: iso(failedAt),
                disposition: 'interrupted_unknown',
                summary: failureSummary,
              } : attempt),
              pendingCallAuthority: supersedePendingCallAuthority(latest.pendingCallAuthority),
              callAuthority: revokeAuthority(latest.callAuthority, failedAt),
              blockers: [{
                code: dialFailureDetail ? 'automatic_phone_dial_failed' : 'automatic_phone_unknown',
                message: dialFailureDetail
                  ? `${failureSummary} Review ${phoneAppLabel} before retrying.`
                  : `Cortex could not verify the automatic ${phoneAppLabel} call state. Review ${phoneAppLabel} before retrying.`,
              }],
            });
            persist(recovered, dialFailureDetail ? 'campaign.automatic_phone_dial_failed' : 'campaign.automatic_phone_unknown', failedAt, {
              transport: dialTransport,
            });
          }
        } else {
          // The MCP route owns this operation after returning its scheduled
          // response. A readiness/lease/feature failure must therefore become
          // durable state rather than an unobserved background rejection that
          // strands active authority in `awaiting_call_authority`.
          const latest = requireOwned(options.store, owner, campaignId);
          if (latest.targetKind === 'direct_number' && latest.status === 'awaiting_call_authority') {
            const audioRouteInUse = cause instanceof LocalConciergeCoordinatorError
              && (cause.code === 'local_concierge_audio_route_in_use'
                || cause.code === 'local_concierge_blackhole_in_use');
            const phoneBusy = cause instanceof LocalConciergeCoordinatorError
              && cause.code === nativeBusyCode;
            // A readiness refusal already names the exact failing rows. Keep
            // that text instead of collapsing it into the catch-all, so the
            // durable record says which check has to be fixed.
            const notReady = cause instanceof LocalConciergeCoordinatorError
              && cause.code === nativeUnavailableCode;
            const recovered = transition(latest, 'recover', failedAt, {
              pendingCallAuthority: supersedePendingCallAuthority(latest.pendingCallAuthority),
              callAuthority: revokeAuthority(latest.callAuthority, failedAt),
              blockers: [{
                code: audioRouteInUse
                  ? isWindowsPhoneLink ? 'windows_audio_route_in_use' : 'blackhole_in_use'
                  : phoneBusy
                    ? 'automatic_phone_busy'
                    : notReady
                      ? 'automatic_phone_not_ready'
                      : 'automatic_phone_start_failed',
                message: audioRouteInUse
                  ? isWindowsPhoneLink
                    ? 'VoiceMeeter call audio is in use by another audio app. Close the conflicting audio app, then retry; Cortex did not dial.'
                    : 'BlackHole 2ch or BlackHole 16ch is in use by another audio app. Close apps using BlackHole, then retry; Cortex did not dial.'
                  : phoneBusy
                    ? `Another Cortex ${phoneAppLabel} call is still active or cleaning up. Wait for it to finish, then retry; Cortex did not dial.`
                    : notReady
                      ? `${cause.message} Cortex did not dial.`
                      : `Cortex could not start automatic ${phoneAppLabel} control. Review ${phoneAppLabel} before retrying.`,
              }],
            });
            persist(recovered, 'campaign.automatic_phone_start_failed', failedAt, {
              transport: dialTransport,
            });
          }
        }
        directTargets.delete(campaignId);
        directCallBriefs.delete(campaignId);
        if (cause instanceof LocalConciergeCoordinatorError) throw cause;
        coordinatorError(`Automatic ${phoneAppLabel} control failed.`, nativeUnknownCode);
      } finally {
        lease?.release();
      }
    },

    async handoffToMacosPhone(owner, campaignId, targetPlatform = localConciergePhonePlatformForProcess()) {
      const isWindowsPhoneLink = targetPlatform === 'windows';
      const phoneConfig = LOCAL_CONCIERGE_PHONE_PLATFORM_CONFIG[targetPlatform];
      const {
        phoneAppLabel,
        handoffTransport,
        handoffEventPrefix,
        handoffUnknownCode,
        handoffUnavailableCode,
        handoffNotReadyCode,
      } = phoneConfig;
      const flags = localConciergeFeatureFlags();
      if (!(isWindowsPhoneLink ? flags.windowsPhoneLinkHandoff : flags.macosContinuityHandoff)
        && !options.allowSyntheticDial) {
        coordinatorError(
          isWindowsPhoneLink
            ? 'Windows Phone Link handoff is not enabled on this machine.'
            : 'macOS Phone handoff is not enabled on this machine.',
          isWindowsPhoneLink
            ? 'local_concierge_phone_link_handoff_not_enabled'
            : 'local_concierge_macos_handoff_not_enabled',
        );
      }
      const lease = campaignLease();
      if (!lease) coordinatorError('Another Local Concierge campaign is active.', 'local_concierge_campaign_busy');
      try {
        let bridge: Pick<LocalConciergeNativeBridge, 'readiness' | 'handoff'>;
        let capabilityKey: Buffer;
        try {
          bridge = options.nativeBridge || localConciergeNativeBridge();
          capabilityKey = options.macosContinuityCapabilityKey || macosContinuityCapabilityKeyFromEnvironment();
        } catch (cause) {
          // The private Electron launch material is absent outside the desktop
          // runtime. Do not reflect its configuration error to a renderer.
          if (cause instanceof LocalConciergeNativeBridgeError) {
            coordinatorError(`The ${phoneAppLabel} handoff is unavailable.`, handoffUnavailableCode);
          }
          coordinatorError(`The ${phoneAppLabel} handoff is unavailable.`, handoffUnavailableCode);
        }

        // App-presence readiness contains no call state or audio claim. It is
        // deliberately completed before we make any durable execution change.
        try {
          const readiness = await bridge.readiness();
          if (!readiness.readyForManualHandoff) {
            coordinatorError(`The ${phoneAppLabel} handoff is not ready.`, handoffUnavailableCode);
          }
        } catch (cause) {
          if (cause instanceof LocalConciergeCoordinatorError) throw cause;
          coordinatorError(`The ${phoneAppLabel} handoff is unavailable.`, handoffUnavailableCode);
        }

        // Re-read after the asynchronous readiness probe: Stop or a separate
        // owner mutation may have invalidated the exact proposal meanwhile.
        const current = requireOwned(options.store, owner, campaignId);
        if (current.status !== 'awaiting_call_authority' || current.targetKind !== 'direct_number') {
          coordinatorError(`This direct number is not ready for a ${phoneAppLabel} handoff.`, handoffNotReadyCode);
        }
        const target = directTargets.get(current.id);
        const candidate = current.candidates[0];
        if (!target || !candidate || !candidate.phoneHash
          || target.candidateId !== candidate.id
          || !ownerEquals(target.owner, owner)) {
          coordinatorError('The staged direct target is no longer available after host recovery.', 'local_concierge_direct_call_target_unavailable');
        }
        const at = now();
        const authority = validateCallAuthority({
          authority: current.callAuthority,
          campaign: current,
          authorityId: current.callAuthority?.id || '',
          owner,
          now: at,
        });
        if (authority.candidateIds.length !== 1 || authority.candidateIds[0] !== candidate.id) {
          coordinatorError('The approved call authority does not match the staged direct target.', 'local_concierge_call_authority_invalid');
        }

        const operationId = nonPhoneOpaqueId(isWindowsPhoneLink ? 'windows-phone-link-handoff' : 'macos-handoff');
        const attemptId = nonPhoneOpaqueId(isWindowsPhoneLink ? 'windows-phone-link-attempt' : 'macos-attempt');
        const dialCapability = mintMacosContinuityCapability({
          key: capabilityKey,
          operation: { operationId, campaignId: current.id, attemptId, candidateId: candidate.id },
          phone: target.normalizedPhone,
          now: at,
        });
        const pending: PendingMacosHandoff = { cancelled: false, dispatched: false };
        pendingMacosHandoffs.set(current.id, pending);
        const attempt: CampaignAttempt = {
          id: attemptId,
          campaignId: current.id,
          candidateId: candidate.id,
          phoneHash: candidate.phoneHash,
          status: 'planned',
          startedAt: iso(at),
          endedAt: null,
          facts: [],
          summary: null,
          nativeOperationId: operationId,
          disposition: null,
        };
        // Persist an irreversible intent before requesting an OS surface. If
        // this process exits after the request, recovery requires a new review
        // instead of risking a second call to the same person.
        let prepared = transition(current, 'start_running', at, {
          attempts: [...current.attempts, attempt],
          blockers: [{
            code: `${isWindowsPhoneLink ? 'windows_phone_link' : 'macos_phone'}_handoff_pending`,
            message: `A final ${phoneAppLabel} handoff is being requested; Cortex cannot observe the resulting call.`,
          }],
        });
        prepared = persist(prepared, `${handoffEventPrefix}_prepared`, at, {
          transport: handoffTransport,
        });
        if (pending.cancelled || requireOwned(options.store, owner, current.id).status !== 'running') {
          // Stop won before the host command was submitted. The no-side-effect
          // preflight can safely return to the exact approved authority.
          const cancelledAt = now();
          const restored = transition(prepared, 'macos_handoff_preflight_blocked', cancelledAt, {
            attempts: prepared.attempts.filter((value) => value.id !== attemptId),
            blockers: [{ code: 'stopped_by_user', message: `The user stopped the pending ${phoneAppLabel} handoff.` }],
          });
          pendingMacosHandoffs.delete(current.id);
          return toPublicCampaignSnapshot(persist(restored, `${handoffEventPrefix}_cancelled`, cancelledAt, {
            by_user: true,
          }));
        }

        // From this synchronous point the Electron request is committed. Stop
        // cannot close a Phone/FaceTime surface, so it must not claim that it
        // cancelled a handoff which may already be visible to the user.
        pending.dispatched = true;
        let nativeStatus: LocalConciergeNativeCallStatus;
        try {
          nativeStatus = await bridge.handoff({ operationId, campaignId: current.id, attemptId, candidateId: candidate.id, dialCapability });
        } catch {
          const failedAt = now();
          const recovered = transition(prepared, 'recover', failedAt, {
            attempts: prepared.attempts.map((value) => value.id === attemptId ? {
              ...value,
              status: 'interrupted_unknown',
              endedAt: iso(failedAt),
              disposition: 'interrupted_unknown',
              summary: `The ${phoneAppLabel} handoff could not be verified.`,
            } : value),
            pendingCallAuthority: supersedePendingCallAuthority(prepared.pendingCallAuthority),
            callAuthority: revokeAuthority(prepared.callAuthority, failedAt),
            commitAuthority: revokeAuthority(prepared.commitAuthority, failedAt),
            pendingCommitDecision: supersedePendingCommitDecision(prepared.pendingCommitDecision),
            blockers: [{ code: `${isWindowsPhoneLink ? 'windows_phone_link' : 'macos'}_handoff_unknown`, message: `The ${phoneAppLabel} handoff could not be verified. Review again before any retry.` }],
          });
          pendingMacosHandoffs.delete(current.id);
          directTargets.delete(current.id);
          directCallBriefs.delete(current.id);
          persist(recovered, `${handoffEventPrefix}_unknown`, failedAt, { transport: handoffTransport });
          coordinatorError(`The ${phoneAppLabel} handoff could not be verified.`, handoffUnknownCode);
        }

        // Stop dominates every asynchronous external action. It cannot close
        // an already-open Apple Phone surface, but it must prevent this late
        // response from overwriting the user's durable Stop transition.
        const afterNative = requireOwned(options.store, owner, current.id);
        if (afterNative.status !== 'running' || afterNative.revision !== prepared.revision) {
          pendingMacosHandoffs.delete(current.id);
          return toPublicCampaignSnapshot(afterNative);
        }

        const sameOperation = nativeStatus.operation
          && nativeStatus.operation.operationId === operationId
          && nativeStatus.operation.campaignId === current.id
          && nativeStatus.operation.attemptId === attemptId
          && nativeStatus.operation.candidateId === candidate.id;
        if (nativeStatus.state === 'blocked' && sameOperation) {
          // The host contract guarantees `blocked` happened before it entered
          // an adapter. Remove the synthetic attempt and retain the exact
          // approved authority for a later final click after local setup.
          const blockedAt = now();
          const restored = transition(prepared, 'macos_handoff_preflight_blocked', blockedAt, {
            attempts: prepared.attempts.filter((value) => value.id !== attemptId),
            blockers: [{ code: `${isWindowsPhoneLink ? 'windows_phone_link' : 'macos_phone'}_handoff_unavailable`, message: `${phoneAppLabel} is not ready for the requested handoff.` }],
          });
          pendingMacosHandoffs.delete(current.id);
          return toPublicCampaignSnapshot(persist(restored, `${handoffEventPrefix}_blocked`, blockedAt, {
            transport: handoffTransport,
          }));
        }
        if (nativeStatus.state === 'handoff_dispatched'
          && !nativeStatus.active
          && !nativeStatus.blocksNewCalls
          && sameOperation) {
          const completedAt = now();
          const completed = transition(prepared, 'external_handoff_dispatched', completedAt, {
            attempts: prepared.attempts.map((value) => value.id === attemptId ? {
              ...value,
              status: 'external_handoff_dispatched',
              endedAt: iso(completedAt),
              disposition: 'external_handoff_dispatched',
               summary: `Cortex requested a ${phoneAppLabel} handoff; call progress is not observable by Cortex.`,
            } : value),
            callAuthority: consumeCallAuthority(authority, completedAt),
            blockers: [{
              code: `${isWindowsPhoneLink ? 'windows_phone_link' : 'macos_phone'}_handoff_dispatched`,
              message: `Cortex requested ${phoneAppLabel}. Complete or cancel the call in the system app; Cortex cannot speak, listen, or hang up.`,
            }],
          });
          pendingMacosHandoffs.delete(current.id);
          directTargets.delete(current.id);
          const persisted = persist(completed, `${handoffEventPrefix}_dispatched`, completedAt, {
            transport: handoffTransport,
            evidence: 'external_handoff_requested',
          });
          // Preserve only the bounded purpose for the exact host-owned
          // post-handoff start. The raw E.164 target has already been deleted
          // and must never share this map or survive a restart/recovery.
          directCallBriefs.set(current.id, { purpose: target.purpose, phoneNumber: target.normalizedPhone });
          return toPublicCampaignSnapshot(persisted);
        }

        // Any malformed, unknown, or unexpected native response follows the
        // fail-closed recovery path because an external UI may have appeared.
        const unknownAt = now();
        const recovered = transition(prepared, 'recover', unknownAt, {
          attempts: prepared.attempts.map((value) => value.id === attemptId ? {
            ...value,
            status: 'interrupted_unknown',
            endedAt: iso(unknownAt),
            disposition: 'interrupted_unknown',
            summary: `The ${phoneAppLabel} handoff could not be verified.`,
          } : value),
          pendingCallAuthority: supersedePendingCallAuthority(prepared.pendingCallAuthority),
          callAuthority: revokeAuthority(prepared.callAuthority, unknownAt),
          commitAuthority: revokeAuthority(prepared.commitAuthority, unknownAt),
          pendingCommitDecision: supersedePendingCommitDecision(prepared.pendingCommitDecision),
          blockers: [{ code: `${isWindowsPhoneLink ? 'windows_phone_link' : 'macos'}_handoff_unknown`, message: `The ${phoneAppLabel} handoff could not be verified. Review again before any retry.` }],
        });
        pendingMacosHandoffs.delete(current.id);
        directTargets.delete(current.id);
        directCallBriefs.delete(current.id);
        persist(recovered, `${handoffEventPrefix}_unknown`, unknownAt, { transport: handoffTransport });
        coordinatorError(`The ${phoneAppLabel} handoff could not be verified.`, handoffUnknownCode);
      } finally {
        lease.release();
      }
    },

    async handoffToWindowsPhoneLink(owner, campaignId) {
      return this.handoffToMacosPhone(owner, campaignId, 'windows');
    },

    businessRealtimeStatus(owner, campaignId) {
      return businessRealtimeStatusFor(requireOwned(options.store, owner, campaignId), owner);
    },

    reportBusinessRealtimeMediaState(owner, campaignId, state) {
      const current = requireOwned(options.store, owner, campaignId);
      const active = activeBusinessRealtime;
      if (!active
        || !ownerEquals(active.scope.owner, owner)
        || active.scope.campaignId !== campaignId
        || active.stopRequested
        || active.phase === 'stopping') {
        coordinatorError('AI call audio is no longer active for this campaign.', 'local_concierge_business_realtime_not_ready');
      }
      if (state === 'media_connected') {
        active.mediaConnected = true;
      } else {
        // These are renderer lifecycle observations only. They never release
        // the native call, accept speech, or make a completion result valid.
        // Output energy is emitted only after the client has opened the exact
        // sink, so it is safe to make the transient projection active even if
        // the preceding best-effort status report was delayed.
        active.mediaConnected = true;
        active.audioActive = true;
        active.phase = 'active';
        if (state === 'output_energy') active.outputEnergyObserved = true;
      }
      return businessRealtimeStatusFor(current, owner);
    },

    listAutomaticBusinessRealtimePending() {
      const pending: LocalConciergeAutomaticRealtimePending[] = [];
      // See `speechImpliedConnection`: when the Phone accessibility tree cannot
      // produce the native connected transition, this development gate opens
      // capture at dial instead. Model output remains muted until the exact
      // first remote speech either way; only the listening leg moves earlier.
      const speechImpliedConnection = localConciergeFeatureFlags().speechImpliedConnection;
      // `directCallBriefs` is the discovery index by design. Never enumerate
      // the durable store here: a restart intentionally makes every old call
      // undiscoverable to the renderer supervisor.
      for (const campaignId of directCallBriefs.keys()) {
        const campaign = options.store.read(campaignId);
        if (!campaign) continue;
        try {
          const { scope, attempt } = automaticBusinessRealtimeAttemptFor(campaign, campaign.owner);
          const status = businessRealtimeStatusFor(campaign, campaign.owner);
          const active = activeBusinessRealtime;
          const exactActive = !!active && sameBusinessRealtimeScope(active.scope, scope);
          if ((!exactActive && !status.canStart) || !attempt.startedAt) continue;
          pending.push({
            owner: { ...campaign.owner },
            campaignId: campaign.id,
            phonePlatform: localConciergePhonePlatformForProcess(),
            dialStartedAt: attempt.startedAt,
            // This is deliberately derived only from the host's exact native
            // connection transition. A pre-answer dial/ring media bootstrap
            // remains discoverable, but cannot open physical media tracks or
            // accept a callee-speech acknowledgement.
            nativeConnected: attempt.status === 'connected'
              || attempt.status === 'conversing'
              || (speechImpliedConnection && attempt.status === 'dialing'),
            // Media may listen on that development assumption, but nothing may
            // speak first into a phone that might still be ringing.
            ...(speechImpliedConnection && attempt.status === 'dialing' ? { answerAssumed: true } : {}),
          });
        } catch {
          // A stale private brief is not renderer-visible and cannot turn a
          // recovered/manual/historic campaign into a start candidate.
        }
      }
      return pending.sort((left, right) => left.dialStartedAt.localeCompare(right.dialStartedAt));
    },

    acknowledgeAutomaticBusinessRealtimeCalleeSpeech(owner, campaignId) {
      const current = requireOwned(options.store, owner, campaignId);
      const { scope, attempt } = automaticBusinessRealtimeAttemptFor(current, owner);
      const active = activeBusinessRealtime;
      if (!active
        || !sameBusinessRealtimeScope(active.scope, scope)
        || (active.phase !== 'active_muted' && active.phase !== 'active')
        || !active.startInvoked
        || active.stopRequested) {
        coordinatorError('First callee speech is not bound to an active automatic call.', 'local_concierge_business_realtime_not_ready');
      }
      if (active.firstCalleeSpeechObserved) return toPublicCampaignSnapshot(current);
      // Realtime can classify ringback or other progress audio as a user turn.
      // The renderer independently keeps both tracks muted until this same
      // host-side exact native connection proof is present; retain the check
      // here so a compromised/stale renderer cannot turn that progress audio
      // into the first automated disclosure.
      //
      // The one exception is the separately gated development path: a Phone
      // build whose accessibility tree never exposes both live-call signals
      // would otherwise hold the model muted for the entire call. There, real
      // remote speech on the exact dialed attempt is accepted as the
      // connection proof and recorded as such.
      const speechImpliesConnection = attempt.status === 'dialing'
        && localConciergeFeatureFlags().speechImpliedConnection;
      if (attempt.status !== 'connected' && !speechImpliesConnection) {
        coordinatorError('First callee speech requires an observed Phone connection.', 'local_concierge_business_realtime_not_ready');
      }
      active.firstCalleeSpeechObserved = true;
      const observedAt = now();
      const acknowledged = withRevision(current, observedAt, {
        attempts: current.attempts.map((value) => value.id === attempt.id ? {
          ...value,
          status: 'conversing',
        } : value),
        blockers: [{
          code: 'automatic_callee_speech_observed',
          message: 'The exact call received remote speech; Cortex may allow its first automated response.',
        }],
      });
      return toPublicCampaignSnapshot(persist(
        acknowledged,
        'campaign.business_realtime_first_callee_speech_observed',
        observedAt,
        {
          callee_speech_observed: true,
          // Keep the weaker proof visible in the durable log rather than
          // letting it read like an observed native connection.
          ...(speechImpliesConnection ? { connection_proof: 'remote_speech_only' } : {}),
        },
      ));
    },

    failAutomaticBusinessRealtimeStart(owner, campaignId) {
      return failAutomaticBusinessRealtimeStart(owner, campaignId);
    },

    async startBusinessRealtimeForBoundCall({ owner, campaignId, origin, mode }) {
      const initial = requireOwned(options.store, owner, campaignId);
      if (mode === 'automatic_preanswer') {
        automaticBusinessRealtimeAttemptFor(initial, owner);
      } else if (initial.status !== 'handoff_dispatched') {
        coordinatorError('This campaign is not an acknowledged manual Phone handoff.', 'local_concierge_business_realtime_not_ready');
      }
      const scope = businessRealtimeScopeFor(initial, owner);
      if (!options.businessRealtimeAdapter) {
        coordinatorError('AI call audio is unavailable on this machine.', 'local_concierge_business_realtime_unavailable');
      }
      if (!options.allowSyntheticBusinessRealtime && !localConciergeFeatureFlags().businessCallRealtime) {
        coordinatorError('AI call audio is not enabled on this machine.', 'local_concierge_business_realtime_not_enabled');
      }
      const existing = activeBusinessRealtime;
      if (existing) {
        if (sameBusinessRealtimeScope(existing.scope, scope)
          && (existing.phase === 'active_muted' || existing.phase === 'active')) {
          return resultWithBusinessRealtimeStatus(initial, owner);
        }
        coordinatorError('Another AI call-audio operation is active.', 'local_concierge_business_realtime_busy');
      }
      // Fail before recording an acknowledgement or touching the media host if
      // a restart/recovery/takeover already discarded the private purpose.
      businessRealtimeCallBriefFor(initial, owner, scope);

      const active: ActiveBusinessRealtime = {
        scope,
        phase: 'starting',
        abortController: new AbortController(),
        startInvoked: false,
        stopRequested: false,
        stopPromise: null,
        mediaConnected: false,
        audioActive: false,
        outputEnergyObserved: false,
        firstCalleeSpeechObserved: false,
      };
      activeBusinessRealtime = active;
      try {
        const acknowledgedAt = now();
        const automaticAttempt = mode === 'automatic_preanswer';
        const automaticConnection = initial.status === 'running'
          && initial.attempts.some((attempt) => attempt.status === 'connected' || attempt.status === 'conversing');
        persist(withRevision(initial, acknowledgedAt, {}), automaticAttempt
          ? (automaticConnection
              ? 'campaign.business_realtime_automatic_connection_acknowledged'
              : 'campaign.business_realtime_automatic_preanswer_acknowledged')
          : 'campaign.business_realtime_manual_connection_acknowledged', acknowledgedAt, {
          explicit_user_action: !automaticAttempt,
          native_connection_observed: automaticConnection,
          muted: true,
        });

        const proof = await options.businessRealtimeAdapter.prepare({
          ...scope,
          signal: active.abortController.signal,
        });
        // A Stop can win while a host prepares its opaque route. The adapter
        // contract is forbidden from starting media during `prepare`, and this
        // check prevents it from receiving a lease after takeover was chosen.
        if (active.stopRequested || activeBusinessRealtime !== active) {
          return resultWithBusinessRealtimeStatus(requireOwned(options.store, owner, campaignId), owner);
        }
        const current = requireOwned(options.store, owner, campaignId);
        if (!sameBusinessRealtimeScope(businessRealtimeScopeFor(current, owner), scope)) {
          coordinatorError('AI call audio is no longer bound to this exact handoff.', 'local_concierge_business_realtime_not_ready');
        }
        // `prepare` is asynchronous, so re-read the host-only brief after it
        // completes. A recovery/takeover during preparation must never let an
        // earlier captured purpose reach `startMuted`.
        const callBrief = businessRealtimeCallBriefFor(current, owner, scope);
        const capability = businessRealtimeRegistry.mint({
          ...scope,
          origin,
          nativeRouteDigest: proof.nativeRouteDigest,
          nativeReceiptDigest: proof.nativeReceiptDigest,
          now: now(),
        });
        const lease = businessRealtimeRegistry.consume({
          ...scope,
          origin,
          nativeRouteDigest: proof.nativeRouteDigest,
          nativeReceiptDigest: proof.nativeReceiptDigest,
          token: capability.token,
          now: now(),
        });
        if (!lease) {
          coordinatorError('AI call audio could not be bound to the exact handoff.', 'local_concierge_business_realtime_start_failed');
        }
        if (active.stopRequested || activeBusinessRealtime !== active) {
          return resultWithBusinessRealtimeStatus(requireOwned(options.store, owner, campaignId), owner);
        }
        active.startInvoked = true;
        const started = await options.businessRealtimeAdapter.startMuted({
          lease,
          callBrief,
          signal: active.abortController.signal,
        });
        // A host cannot silently start an audible route as a side effect of
        // the handoff acknowledgement. The only accepted startup evidence is
        // an explicit muted result; unmute is intentionally out of scope.
        if (!started || started.muted !== true) {
          coordinatorError('AI call audio did not start in its required muted state.', 'local_concierge_business_realtime_start_failed');
        }
        const mediaBootstrap = started.mediaBootstrap;
        if (mediaBootstrap !== undefined
          && (typeof mediaBootstrap !== 'string'
            || !OPAQUE_MEDIA_BOOTSTRAP.test(mediaBootstrap)
            || mediaBootstrap.startsWith(BUSINESS_CALL_REALTIME_ATTEMPT_TOKEN_PREFIX))) {
          coordinatorError('AI call audio returned an invalid media bootstrap.', 'local_concierge_business_realtime_start_failed');
        }
        if (active.stopRequested || activeBusinessRealtime !== active) {
          await stopActiveBusinessRealtime(active);
          if (activeBusinessRealtime === active) activeBusinessRealtime = null;
          return resultWithBusinessRealtimeStatus(requireOwned(options.store, owner, campaignId), owner);
        }
        const currentAfterStart = requireOwned(options.store, owner, campaignId);
        if (!sameBusinessRealtimeScope(businessRealtimeScopeFor(currentAfterStart, owner), scope)) {
          await stopActiveBusinessRealtime(active);
          if (activeBusinessRealtime === active) activeBusinessRealtime = null;
          coordinatorError('AI call audio is no longer bound to this exact handoff.', 'local_concierge_business_realtime_not_ready');
        }
        active.phase = 'active_muted';
        const startedAt = now();
        const persisted = persist(withRevision(currentAfterStart, startedAt, {}), 'campaign.business_realtime_started_muted', startedAt, {
          explicit_user_action: mode === 'manual_connected',
          muted: true,
        });
        const result = resultWithBusinessRealtimeStatus(persisted, owner);
        // This optional value is intentionally response-only. In particular,
        // do not retain it on `active`, campaign state, or events: a retry
        // must not replay a bootstrap for an already-started host route.
        return mediaBootstrap === undefined ? result : { ...result, mediaBootstrap };
      } catch (cause) {
        logCallFailure('voice_start_failed', cause);
        try {
          businessRealtimeRegistry.revoke({ ...scope, now: now() });
        } catch {
          // Registry teardown is best-effort after an already fail-closed
          // startup. Do not turn a host diagnostic into a renderer response.
        }
        if (active.stopRequested) {
          try {
            await stopActiveBusinessRealtime(active);
          } catch {
            if (activeBusinessRealtime === active) {
              active.phase = active.startInvoked ? (active.audioActive ? 'active' : 'active_muted') : 'starting';
              active.stopPromise = null;
            }
            coordinatorError('AI call audio stop could not be verified.', 'local_concierge_business_realtime_stop_unverified');
          }
          if (activeBusinessRealtime === active) activeBusinessRealtime = null;
          return resultWithBusinessRealtimeStatus(requireOwned(options.store, owner, campaignId), owner);
        }
        if (active.startInvoked) {
          try {
            await stopActiveBusinessRealtime(active);
          } catch {
            // A rejected/invalid start result does not prove that the host
            // never created media. Keep this exact route owned and stop-only
            // rather than clearing it and allowing a second session to race
            // an unverified first one.
            if (activeBusinessRealtime === active) {
              active.phase = active.audioActive ? 'active' : 'active_muted';
              active.stopPromise = null;
            }
            coordinatorError('AI call audio stop could not be verified.', 'local_concierge_business_realtime_stop_unverified');
          }
        }
        if (activeBusinessRealtime === active) activeBusinessRealtime = null;
        const current = requireOwned(options.store, owner, campaignId);
        let persisted = current;
        try {
          if (sameBusinessRealtimeScope(businessRealtimeScopeFor(current, owner), scope)) {
            const failedAt = now();
            persisted = persist(withRevision(current, failedAt, {}), 'campaign.business_realtime_start_failed', failedAt, {
              muted: true,
            });
          }
        } catch {
          // Do not overwrite a later terminal/recovery transition merely to
          // append informational media telemetry.
        }
        if (cause instanceof LocalConciergeCoordinatorError) throw cause;
        // `cause` may be a host/native error. Keep it completely out of the
        // owner event log and renderer response.
        void persisted;
        coordinatorError('AI call audio could not start.', 'local_concierge_business_realtime_start_failed');
      }
    },

    async stopBusinessRealtimeForTakeover(owner, campaignId) {
      const current = requireOwned(options.store, owner, campaignId);
      const active = activeBusinessRealtime;
      // If a host route exists for this exact owner/campaign, always permit
      // its teardown. A later recovery must not turn a stale/uncertain route
      // into an un-stoppable one merely because it invalidated a new start.
      if (!active
        || !ownerEquals(active.scope.owner, owner)
        || active.scope.campaignId !== campaignId) {
        // Preserve the ordinary exact-attempt error for a no-op request on a
        // campaign that was never eligible for this control.
        businessRealtimeScopeFor(current, owner);
        // A same-owner explicit takeover discards the ephemeral purpose even
        // if a prior media session is already gone. It cannot be reused for a
        // later prompt after the user has asked Cortex to relinquish control.
        directCallBriefs.delete(current.id);
        return resultWithBusinessRealtimeStatus(current, owner);
      }
      if (active.phase === 'stopping') {
        coordinatorError('AI call audio is already stopping.', 'local_concierge_business_realtime_busy');
      }
      // Discard before awaiting host teardown. If that teardown becomes
      // uncertain, the remaining route stays stop-only and cannot receive the
      // private call purpose again through a replacement start.
      directCallBriefs.delete(current.id);
      active.stopRequested = true;
      active.phase = 'stopping';
      active.abortController.abort();
      try {
        await stopActiveBusinessRealtime(active);
        if (activeBusinessRealtime === active) activeBusinessRealtime = null;
        const latest = requireOwned(options.store, owner, campaignId);
        // Persist no attempt/native/device/receipt id. This only records that
        // Cortex-owned media was relinquished; the user still controls Phone.
        const stoppedAt = now();
        const persisted = persist(withRevision(latest, stoppedAt, {}), 'campaign.business_realtime_stopped_for_takeover', stoppedAt, {
          user_takeover: true,
          muted: true,
        });
        return resultWithBusinessRealtimeStatus(persisted, owner);
      } catch {
        if (activeBusinessRealtime === active) {
          active.phase = active.startInvoked ? (active.audioActive ? 'active' : 'active_muted') : 'starting';
          active.stopPromise = null;
        }
        coordinatorError('AI call audio stop could not be verified.', 'local_concierge_business_realtime_stop_unverified');
      }
    },

    async completeAutomatedBusinessCall(owner, campaignId) {
      return startBusinessCallTerminalFlight(owner, campaignId, 'completion', async (flight) => {
        const current = requireOwned(options.store, owner, campaignId);
        if (current.status === 'confirmed' || current.status === 'exhausted' || current.status === 'stopped') {
          return toPublicCampaignSnapshot(current);
        }
        // An explicit Stop can arrive after this completion was admitted but
        // before it reads the result or reaches native cleanup. Do not make a
        // user Stop depend on a result that it intentionally superseded.
        if (businessCallTerminalStopRequested(flight)) {
          return runExplicitBusinessCallStop(flight, owner, campaignId, current);
        }
        const scope = businessRealtimeScopeFor(current, owner);
        const attempt = current.attempts.find((value) => value.id === scope.attemptId);
        const candidate = attempt
          ? current.candidates.find((value) => value.id === attempt.candidateId)
          : null;
        if (!attempt || !candidate || !attempt.nativeOperationId) {
          coordinatorError('The automatic call attempt is no longer available.', 'local_concierge_business_realtime_not_ready');
        }
        const result = readBusinessCallResult({
          owner,
          campaignId: current.id,
          attemptId: attempt.id,
          now: now(),
        });
        if (!result) {
          coordinatorError('The automatic call result is not ready.', 'local_concierge_business_call_result_not_ready');
        }
        const automatic: AutomaticBusinessCall = { scope, attempt, candidate };
        if (businessCallTerminalStopRequested(flight)) {
          return runExplicitBusinessCallStop(flight, owner, campaignId, current);
        }
        await ensureAutomaticBusinessCallTerminalCleanup(flight, automatic);
        // `Stop` is a priority intent, not merely another eventual campaign
        // write. Re-check after every shared asynchronous cleanup boundary so
        // it cannot lose to a result callback that happened to arrive first.
        if (businessCallTerminalStopRequested(flight)) return finalizeExplicitBusinessCallStop(owner, campaignId, automatic);
        // Native hangup can take long enough for the still-running dial path
        // to append a legitimate connection/progress event. Build the terminal
        // transition from the latest durable revision, and keep the agent's
        // result readable until that terminal write succeeds. Consuming first
        // loses the only voice-to-text result when a stale revision is rejected.
        const latest = requireOwned(options.store, owner, campaignId);
        if (latest.status === 'confirmed' || latest.status === 'exhausted' || latest.status === 'stopped') {
          revokeBusinessCallResult(scope);
          return toPublicCampaignSnapshot(latest);
        }
        const latestAttempt = latest.attempts.find((value) => value.id === attempt.id);
        if (!latestAttempt || latestAttempt.nativeOperationId !== attempt.nativeOperationId) {
          coordinatorError('The automatic call attempt is no longer available.', 'local_concierge_business_realtime_not_ready');
        }
        directCallBriefs.delete(latest.id);
        const completedAt = now();
        const disposition = result.outcome === 'completed'
          ? 'confirmed'
          : result.outcome === 'declined'
            ? 'declined_automation'
            : result.outcome === 'wrong_number'
              ? 'wrong_number'
              : 'inconclusive';
        const next = transition(latest, result.outcome === 'completed' ? 'confirm' : 'exhaust', completedAt, {
          attempts: latest.attempts.map((value) => value.id === attempt.id ? {
            ...value,
            status: disposition,
            endedAt: iso(completedAt),
            disposition,
            summary: result.summary,
          } : value),
          blockers: result.outcome === 'completed' ? [] : [{
            code: 'call_incomplete',
            message: 'The call ended without completing every requested question.',
          }],
        });
        const persisted = persist(next, 'campaign.automatic_call_completed', completedAt, {
          outcome: result.outcome,
          summary_available: true,
        });
        // The durable campaign is now the text agent's source of truth. Only
        // after that write may the process-local voice result be discarded.
        revokeBusinessCallResult(scope);
        return toPublicCampaignSnapshot(persisted);
      });
    },

    async start(owner, campaignId, authorityId) {
      const lease = campaignLease();
      if (!lease) coordinatorError('Another Local Concierge campaign is active.', 'local_concierge_campaign_busy');
      try {
        const current = requireOwned(options.store, owner, campaignId);
        if (current.status !== 'awaiting_call_authority') {
          coordinatorError('This campaign is not awaiting a call authority.', 'local_concierge_start_not_ready');
        }
        if (current.targetKind === 'direct_number') {
          const target = directTargets.get(current.id);
          const expectedCandidate = current.candidates[0]?.id;
          if (!target || !expectedCandidate || target.candidateId !== expectedCandidate || !ownerEquals(target.owner, owner)) {
            coordinatorError('The staged direct target is no longer available after host recovery.', 'local_concierge_direct_call_target_unavailable');
          }
        }
        const at = now();
        if (!contactWindowAllowsNow(current, at)) {
          coordinatorError('The configured local contact window is not currently open.', 'local_concierge_contact_window_closed');
        }
        const authority = validateCallAuthority({
          authority: current.callAuthority,
          campaign: current,
          authorityId,
          owner,
          now: at,
        });
        // The foundation has no reviewed physical dial adapter. Refuse before
        // consuming a one-time user authority unless an explicit hermetic fake
        // coordinator was injected by a verifier.
        if (!options.allowSyntheticDial) {
          coordinatorError('Physical Local Concierge dialing is not certified on this machine.', 'local_concierge_native_not_certified');
        }
        const flags = localConciergeFeatureFlags();
        if (!flags.assistedDial && !options.places) {
          coordinatorError('Assisted dialing is not enabled on this machine.', 'local_concierge_feature_disabled');
        }
        const consumed = consumeCallAuthority(authority, at);
        const next = transition(current, 'start_running', at, {
          callAuthority: consumed,
          blockers: [{
            code: 'synthetic_runtime_only',
            message: 'The campaign is running only against an injected deterministic test adapter.',
          }],
        });
        return toPublicCampaignSnapshot(persist(next, 'campaign.started', at, { synthetic: true }));
      } finally {
        lease.release();
      }
    },

    async stop(owner, campaignId) {
      const current = requireOwned(options.store, owner, campaignId);
      // A direct-call purpose is never durable authority. Discard it even if
      // this terminal Stop request is rejected below: an explicit user Stop
      // must not leave a future host start with reusable private prompt text.
      if (current.targetKind === 'direct_number') directCallBriefs.delete(current.id);
      if (current.status === 'stopped') return toPublicCampaignSnapshot(current);
      if (isTerminalCampaignStatus(current.status)) {
        coordinatorError('A completed campaign cannot be stopped retroactively.', 'local_concierge_terminal_transition');
      }
      // If a result already owns the terminal flight, this assignment happens
      // synchronously before `stop()` can await media or Phone cleanup. The
      // in-flight completion will observe the priority intent after its shared
      // cleanup and persist `stopped`, not an agent result.
      return startBusinessCallTerminalFlight(owner, campaignId, 'stop', (flight) => (
        runExplicitBusinessCallStop(flight, owner, campaignId, current)
      ));
    },

    readEvents(owner, campaignId, afterSequence = 0) {
      requireOwned(options.store, owner, campaignId);
      return options.store.events(campaignId, afterSequence);
    },

    recover() {
      // A recovery pass is a process-lifetime boundary even when invoked in
      // the same Node instance by a test or operator action. Forget direct
      // target/brief material before touching the store: even a recovery I/O
      // failure must not leave a raw target or a reusable host prompt alive.
      directCallBriefs.clear();
      directTargets.clear();
      const recovered = options.store.recover();
      return recovered.map(toPublicCampaignSnapshot);
    },
  };
  return Object.freeze(coordinator);
}

/** A no-network, no-phone test-only factory for deterministic callers. */
export function createSyntheticLocalConciergeCoordinator(input: {
  store: LocalConciergeStore;
  places: PlacesAdapter;
  now?: () => number;
}): LocalConciergeCoordinator {
  return createLocalConciergeCoordinator({ ...input, allowSyntheticDial: true });
}

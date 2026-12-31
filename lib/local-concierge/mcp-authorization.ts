import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import {
  contactCallIntentFromUserMessage,
  directCallIntentFromUserMessage,
  type LocalConciergeDirectCallIntent,
} from './authority';
import { resolveContactNumber, type ContactResolution } from './contacts';

/**
 * Provider-facing tools deliberately use workflow verbs rather than exposing
 * routes, phone numbers, native adapters, or any of the coordinator's lower
 * level operations.
 */
export const LOCAL_CONCIERGE_PROVIDER_TOOLS = [
  'call_direct_number_from_user_message',
  'create_campaign',
  'get_campaign',
  'search_candidates',
  'request_call_authority',
  'start_campaign',
  'get_commit_decision',
  'decide_commit',
  'stop_campaign',
  'wait_for_campaign',
] as const;

export type LocalConciergeProviderToolName = typeof LOCAL_CONCIERGE_PROVIDER_TOOLS[number];

export const LOCAL_CONCIERGE_MCP_SURFACE = 'cortex' as const;
export const LOCAL_CONCIERGE_CAPABILITY_TTL_MS = 2 * 60 * 60_000;

const MAX_CAPABILITIES = 512;
const MAX_ALLOWED_CAMPAIGNS = 128;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const EVIDENCE_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const SESSION_ID_MAX_CHARS = 512;
const TURN_ID_MAX_CHARS = 128;
const CAMPAIGN_ID_MAX_CHARS = 128;
const REGISTRY_KEY = '__cortexLocalConciergeMcpCapabilities';
const ENGINE_KINDS = new Set<EngineKind>([
  'claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi',
]);

export interface LocalConciergeMcpTurnCapability {
  token: string;
  /** The durable local provider which owns this turn. */
  provider: EngineKind;
  sessionId: string;
  turnId: string;
  /** Canonical, private HTTP loopback origin for the host bridge. */
  origin: string;
  /** SHA-256 of the actual user message whose authority this turn represents. */
  evidenceDigest: string;
  /** Host-derived classification of the actual initiating user message. */
  explicitCallConsent: boolean;
  surface: typeof LOCAL_CONCIERGE_MCP_SURFACE;
  /** Safe identifiers only; phone and PII never belong in this capability. */
  allowedCampaignIds: readonly string[];
  expiresAt: number;
}

/**
 * A direct target is parsed only from the actual host user turn. A complete
 * reviewed language profile may mint this one-use automatic variant; unmatched
 * or ambiguous wording never becomes a hidden review workflow or native dial.
 */
export type LocalConciergeMcpDirectCallIntent = { mode: 'automatic' } & LocalConciergeDirectCallIntent;

interface CapabilityRecord extends Omit<LocalConciergeMcpTurnCapability, 'allowedCampaignIds'> {
  allowedCampaignIds: Set<string>;
  /** Host-parsed, one-use private intent. Never included in publicCapability. */
  directCallIntent: LocalConciergeMcpDirectCallIntent | null;
  /** A call by name, until the host looks the number up. */
  contactCallIntent: { contactQuery: string; purpose: string } | null;
}

export interface LocalConciergeMcpCapabilityBinding {
  token: string;
  provider?: EngineKind;
  sessionId?: string;
  turnId?: string;
  origin?: string;
  evidenceDigest?: string;
  surface?: typeof LOCAL_CONCIERGE_MCP_SURFACE;
  now?: number;
}

function registry(): Map<string, CapabilityRecord> {
  const root = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: Map<string, CapabilityRecord>;
  };
  root[REGISTRY_KEY] ||= new Map<string, CapabilityRecord>();
  return root[REGISTRY_KEY];
}

function capabilityError(): never {
  throw Object.assign(new Error('The local concierge MCP capability is invalid or expired.'), {
    code: 'local_concierge_capability_invalid',
  });
}

function campaignError(): never {
  throw Object.assign(new Error('This campaign was not granted to the current local concierge turn.'), {
    code: 'local_concierge_campaign_not_allowed',
  });
}

function identifier(value: unknown, maximum: number, label: string): string {
  if (typeof value !== 'string') {
    throw Object.assign(new Error(`${label} is invalid.`), { code: 'local_concierge_capability_invalid' });
  }
  const clean = value.trim();
  if (!clean || clean.length > maximum || !/^[\x21-\x7e]+$/.test(clean)) {
    throw Object.assign(new Error(`${label} is invalid.`), { code: 'local_concierge_capability_invalid' });
  }
  return clean;
}

function campaignIdentifier(value: unknown): string {
  const clean = identifier(value, CAMPAIGN_ID_MAX_CHARS, 'campaignId');
  // Campaign ids are host-generated opaque references. Keeping the alphabet
  // small prevents a model from smuggling paths, URLs, or request syntax into
  // an id that later crosses a persistence/native boundary.
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(clean)) {
    throw Object.assign(new Error('campaignId is invalid.'), { code: 'local_concierge_capability_invalid' });
  }
  return clean;
}

function provider(value: unknown): EngineKind {
  if (typeof value !== 'string' || !ENGINE_KINDS.has(value as EngineKind)) {
    throw Object.assign(new Error('provider is invalid.'), { code: 'local_concierge_capability_invalid' });
  }
  return value as EngineKind;
}

function evidenceDigest(value: unknown): string {
  if (typeof value !== 'string' || !EVIDENCE_DIGEST_PATTERN.test(value)) {
    throw Object.assign(new Error('evidenceDigest is invalid.'), { code: 'local_concierge_capability_invalid' });
  }
  return value;
}

function canonicalOrigin(value: unknown): string {
  if (typeof value !== 'string') {
    throw Object.assign(new Error('The local concierge MCP origin is invalid.'), {
      code: 'local_concierge_capability_invalid',
    });
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw Object.assign(new Error('The local concierge MCP origin is invalid.'), {
      code: 'local_concierge_capability_invalid',
    });
  }
  if (
    url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) {
    throw Object.assign(new Error('The local concierge MCP origin must be an HTTP loopback origin.'), {
      code: 'local_concierge_capability_invalid',
    });
  }
  return url.origin;
}

function sameText(expected: string, supplied: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

function includesCampaignId(ids: Iterable<string>, campaignId: string): boolean {
  // Do not short-circuit on a match. Campaign ids are not secrets, but this
  // makes scope checking behave the same way as the capability binding checks
  // and avoids making an allow-list probe easier to distinguish.
  let matched = false;
  for (const allowedId of ids) matched = sameText(allowedId, campaignId) || matched;
  return matched;
}

function publicCapability(record: CapabilityRecord): LocalConciergeMcpTurnCapability {
  return {
    token: record.token,
    provider: record.provider,
    sessionId: record.sessionId,
    turnId: record.turnId,
    origin: record.origin,
    evidenceDigest: record.evidenceDigest,
    explicitCallConsent: record.explicitCallConsent,
    surface: record.surface,
    allowedCampaignIds: Object.freeze([...record.allowedCampaignIds]),
    expiresAt: record.expiresAt,
  };
}

function pruneCapabilities(now = Date.now()): void {
  const records = registry();
  for (const [token, record] of records) {
    if (record.expiresAt <= now) records.delete(token);
  }
  if (records.size <= MAX_CAPABILITIES) return;
  const oldest = [...records.values()]
    .sort((left, right) => left.expiresAt - right.expiresAt)
    .slice(0, records.size - MAX_CAPABILITIES);
  for (const record of oldest) records.delete(record.token);
}

function requireRecord(input: LocalConciergeMcpCapabilityBinding): CapabilityRecord {
  const now = input.now ?? Date.now();
  pruneCapabilities(now);
  if (typeof input.token !== 'string' || !TOKEN_PATTERN.test(input.token)) return capabilityError();
  const record = registry().get(input.token);
  if (!record || record.expiresAt <= now) return capabilityError();

  // The host bridge must supply the opaque token *and its canonical request
  // origin*, then takes provider/session/turn/evidence claims only from the
  // returned record. Callers that do have expected values must pass all
  // comparisons in constant time; this supports defensive rechecks during a
  // transition or draft adoption without trusting child input.
  if (
    (input.provider !== undefined && !sameText(record.provider, provider(input.provider)))
    || (input.sessionId !== undefined && !sameText(record.sessionId, identifier(input.sessionId, SESSION_ID_MAX_CHARS, 'sessionId')))
    || (input.turnId !== undefined && !sameText(record.turnId, identifier(input.turnId, TURN_ID_MAX_CHARS, 'turnId')))
    || (input.origin !== undefined && !sameText(record.origin, canonicalOrigin(input.origin)))
    || (input.evidenceDigest !== undefined && !sameText(record.evidenceDigest, evidenceDigest(input.evidenceDigest)))
    || (input.surface !== undefined && input.surface !== LOCAL_CONCIERGE_MCP_SURFACE)
  ) {
    return capabilityError();
  }
  return record;
}

/**
 * Mint one opaque, process-local grant for a normal durable provider turn.
 * It is intentionally not a serialized/signed browser token: only the host
 * process may add campaign scope or rebind an adopted draft session.
 */
export function mintLocalConciergeMcpTurnCapability(input: {
  provider: EngineKind;
  sessionId: string;
  turnId: string;
  origin: string;
  evidenceDigest: string;
  /** Omitted means false; provider/model input never sets this claim. */
  explicitCallConsent?: boolean;
  /** Actual host turn text; parsed here and never forwarded to the MCP child. */
  actualUserMessage?: string;
  allowedCampaignIds?: readonly string[];
  now?: number;
}): LocalConciergeMcpTurnCapability {
  const now = input.now ?? Date.now();
  pruneCapabilities(now);
  const allowedCampaignIds = new Set<string>();
  for (const value of input.allowedCampaignIds || []) {
    const campaignId = campaignIdentifier(value);
    if (!allowedCampaignIds.has(campaignId) && allowedCampaignIds.size >= MAX_ALLOWED_CAMPAIGNS) {
      throw Object.assign(new Error('Too many campaigns were supplied to the local concierge capability.'), {
        code: 'local_concierge_capability_invalid',
      });
    }
    allowedCampaignIds.add(campaignId);
  }
  const actualUserMessage = input.actualUserMessage || '';
  const automaticIntent = input.explicitCallConsent === true
    ? directCallIntentFromUserMessage(actualUserMessage)
    : null;
  const directCallIntent: LocalConciergeMcpDirectCallIntent | null = automaticIntent
    ? Object.freeze({ mode: 'automatic' as const, ...automaticIntent })
    : null;
  const record: CapabilityRecord = {
    token: randomBytes(32).toString('hex'),
    provider: provider(input.provider),
    sessionId: identifier(input.sessionId, SESSION_ID_MAX_CHARS, 'sessionId'),
    turnId: identifier(input.turnId, TURN_ID_MAX_CHARS, 'turnId'),
    origin: canonicalOrigin(input.origin),
    evidenceDigest: evidenceDigest(input.evidenceDigest),
    explicitCallConsent: input.explicitCallConsent === true,
    directCallIntent,
    contactCallIntent: input.explicitCallConsent === true && !directCallIntent
      ? contactCallIntentFromUserMessage(actualUserMessage)
      : null,
    surface: LOCAL_CONCIERGE_MCP_SURFACE,
    allowedCampaignIds,
    expiresAt: now + LOCAL_CONCIERGE_CAPABILITY_TTL_MS,
  };
  registry().set(record.token, record);
  pruneCapabilities(now);
  return publicCapability(record);
}

/** Consume the exact direct-call intent derived from this turn's user text. */
export function consumeLocalConciergeMcpDirectCallIntent(
  input: LocalConciergeMcpCapabilityBinding,
): LocalConciergeMcpDirectCallIntent {
  const record = requireRecord(input);
  const intent = record.directCallIntent;
  if (!intent) {
    throw Object.assign(new Error('This turn does not contain one unambiguous direct-call instruction.'), {
      code: 'local_concierge_direct_call_intent_unavailable',
    });
  }
  record.directCallIntent = null;
  return Object.freeze({ mode: 'automatic' as const, phoneNumber: intent.phoneNumber, purpose: intent.purpose });
}

/**
 * Look up the name of a call-by-name turn. A unique match becomes the direct
 * intent; anything else is returned so the user can say which number.
 */
export async function resolveLocalConciergeMcpContactCallIntent(
  input: LocalConciergeMcpCapabilityBinding,
  resolve: typeof resolveContactNumber = resolveContactNumber,
): Promise<ContactResolution | null> {
  const record = requireRecord(input);
  const intent = record.contactCallIntent;
  if (!intent) return null;
  const found = await resolve(intent.contactQuery);
  if (found.status === 'one' && record.contactCallIntent === intent) {
    record.contactCallIntent = null;
    record.directCallIntent = Object.freeze({
      mode: 'automatic' as const, phoneNumber: found.contact.phone, purpose: intent.purpose,
    });
  }
  return found;
}

/** Validate the opaque grant and optionally pin it to expected host claims. */
export function requireLocalConciergeMcpTurnCapability(
  input: LocalConciergeMcpCapabilityBinding,
): LocalConciergeMcpTurnCapability {
  return publicCapability(requireRecord(input));
}

export function revokeLocalConciergeMcpTurnCapability(token: string): void {
  if (typeof token === 'string' && TOKEN_PATTERN.test(token)) registry().delete(token);
}

/**
 * Add the campaign created/read by the host to this capability's exact scope.
 * This never accepts a model-supplied session, provider, or authority id.
 */
export function grantLocalConciergeMcpCampaign(input: LocalConciergeMcpCapabilityBinding & {
  campaignId: string;
}): LocalConciergeMcpTurnCapability {
  const record = requireRecord(input);
  const campaignId = campaignIdentifier(input.campaignId);
  if (!includesCampaignId(record.allowedCampaignIds, campaignId)
    && record.allowedCampaignIds.size >= MAX_ALLOWED_CAMPAIGNS) {
    throw Object.assign(new Error('The local concierge campaign scope is full.'), {
      code: 'local_concierge_capability_invalid',
    });
  }
  record.allowedCampaignIds.add(campaignId);
  return publicCapability(record);
}

export function revokeLocalConciergeMcpCampaign(input: LocalConciergeMcpCapabilityBinding & {
  campaignId: string;
}): boolean {
  const record = requireRecord(input);
  const campaignId = campaignIdentifier(input.campaignId);
  let removed = false;
  for (const allowedId of [...record.allowedCampaignIds]) {
    if (sameText(allowedId, campaignId)) {
      record.allowedCampaignIds.delete(allowedId);
      removed = true;
    }
  }
  return removed;
}

export function isLocalConciergeMcpCampaignAllowed(input: LocalConciergeMcpCapabilityBinding & {
  campaignId: string;
}): boolean {
  const record = requireRecord(input);
  return includesCampaignId(record.allowedCampaignIds, campaignIdentifier(input.campaignId));
}

/** Require a campaign grant or return the same safe capability snapshot. */
export function requireLocalConciergeMcpCampaign(input: LocalConciergeMcpCapabilityBinding & {
  campaignId: string;
}): LocalConciergeMcpTurnCapability {
  const record = requireRecord(input);
  if (!includesCampaignId(record.allowedCampaignIds, campaignIdentifier(input.campaignId))) return campaignError();
  return publicCapability(record);
}

/**
 * Move a turn grant to the provider's canonical session id. Fresh sessions
 * adopt their `draft:<turnId>` marker; Codex may also start a new durable
 * thread for an existing direct-call turn when it needs to register a
 * turn-scoped dynamic tool namespace. The old binding, provider, turn, and
 * evidence digest must still match.
 */
export function rebindLocalConciergeMcpTurnCapability(input: {
  token: string;
  provider: EngineKind;
  turnId: string;
  evidenceDigest: string;
  fromSessionId: string;
  toSessionId: string;
  now?: number;
}): LocalConciergeMcpTurnCapability {
  const fromSessionId = identifier(input.fromSessionId, SESSION_ID_MAX_CHARS, 'fromSessionId');
  const toSessionId = identifier(input.toSessionId, SESSION_ID_MAX_CHARS, 'toSessionId');
  const turnId = identifier(input.turnId, TURN_ID_MAX_CHARS, 'turnId');
  if (toSessionId.startsWith('draft:')) return capabilityError();
  const record = requireRecord({
    token: input.token,
    provider: input.provider,
    sessionId: fromSessionId,
    turnId,
    evidenceDigest: input.evidenceDigest,
    now: input.now,
  });
  if (sameText(record.sessionId, toSessionId)) return capabilityError();
  record.sessionId = toSessionId;
  return publicCapability(record);
}

/** Alias with a session-oriented name for draft-adoption call sites. */
export const rebindLocalConciergeMcpTurnSession = rebindLocalConciergeMcpTurnCapability;

/** Revoke a matching turn when teardown has no retained capability object. */
export function revokeLocalConciergeMcpTurnCapabilities(input: {
  provider: EngineKind;
  sessionId: string;
  turnId: string;
  evidenceDigest?: string;
  now?: number;
}): number {
  const now = input.now ?? Date.now();
  pruneCapabilities(now);
  const expectedProvider = provider(input.provider);
  const expectedSessionId = identifier(input.sessionId, SESSION_ID_MAX_CHARS, 'sessionId');
  const expectedTurnId = identifier(input.turnId, TURN_ID_MAX_CHARS, 'turnId');
  const expectedEvidenceDigest = input.evidenceDigest === undefined ? null : evidenceDigest(input.evidenceDigest);
  let revoked = 0;
  for (const [token, record] of registry()) {
    if (
      sameText(record.provider, expectedProvider)
      && sameText(record.sessionId, expectedSessionId)
      && sameText(record.turnId, expectedTurnId)
      && (expectedEvidenceDigest === null || sameText(record.evidenceDigest, expectedEvidenceDigest))
    ) {
      registry().delete(token);
      revoked += 1;
    }
  }
  return revoked;
}

export function isLocalConciergeProviderToolName(value: string): value is LocalConciergeProviderToolName {
  return (LOCAL_CONCIERGE_PROVIDER_TOOLS as readonly string[]).includes(value);
}

import { createHash, randomBytes as secureRandomBytes, timingSafeEqual } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import type { CampaignOwner } from './types';

/**
 * Process-local, host-only bearer registry for one business-call Realtime
 * startup attempt. This module has no route, persistence, external process,
 * or media integration. In particular, a token minted here is not sufficient
 * to start a session until a future host-only caller has independently proven
 * its native route.
 */

export const BUSINESS_CALL_REALTIME_ATTEMPT_MAX_TTL_MS = 60_000;
export const BUSINESS_CALL_REALTIME_ATTEMPT_DEFAULT_TTL_MS = 30_000;
export const BUSINESS_CALL_REALTIME_ATTEMPT_DEFAULT_MAX_ENTRIES = 64;
export const BUSINESS_CALL_REALTIME_ATTEMPT_MAX_ENTRIES = 128;
export const BUSINESS_CALL_REALTIME_ATTEMPT_TOKEN_PREFIX = 'bcrt1_' as const;

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^bcrt1_[A-Za-z0-9_-]{43}$/;
const OPAQUE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SESSION_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const MAX_TOKEN_GENERATION_ATTEMPTS = 4;
const REGISTRY_KEY = '__cortexBusinessCallRealtimeAttemptRegistry';
const ENGINE_KINDS = new Set<EngineKind>([
  'claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi',
]);

export interface BusinessCallRealtimeAttemptBinding {
  /** The exact durable provider session that owns this one attempt. */
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  /** Canonical private Cortex loopback origin. */
  origin: string;
  /** Opaque SHA-256 proof for the host-selected native route. */
  nativeRouteDigest: string;
  /** Opaque SHA-256 proof for the matching native receipt. */
  nativeReceiptDigest: string;
}

export interface MintBusinessCallRealtimeAttemptInput extends BusinessCallRealtimeAttemptBinding {
  /** Omitted uses the conservative 30-second default; no value may exceed one minute. */
  ttlMs?: number;
  /** Test-only clock injection; callers normally omit this. */
  now?: number;
}

export interface ConsumeBusinessCallRealtimeAttemptInput extends BusinessCallRealtimeAttemptBinding {
  token: string;
  /** Test-only clock injection; callers normally omit this. */
  now?: number;
}

/** A Stop/teardown can invalidate every pending token for one exact attempt. */
export interface RevokeBusinessCallRealtimeAttemptInput {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  /** Test-only clock injection; callers normally omit this. */
  now?: number;
}

/** The only bearer that may cross a private, host-controlled handoff. */
export interface BusinessCallRealtimeAttemptCapability {
  token: string;
  expiresAt: number;
}

/** Returned only after a successful, consuming host-side verification. */
export interface BusinessCallRealtimeAttemptLease extends BusinessCallRealtimeAttemptBinding {
  expiresAt: number;
}

export interface BusinessCallRealtimeAttemptRegistryOptions {
  /** A finite cap protects the host process if teardown is interrupted. */
  maxEntries?: number;
  /** Test seam; production defaults to Node's cryptographically secure source. */
  randomBytes?: (size: number) => Uint8Array;
}

export interface BusinessCallRealtimeAttemptRegistry {
  mint(input: MintBusinessCallRealtimeAttemptInput): BusinessCallRealtimeAttemptCapability;
  /**
   * Validate and consume once. Invalid, expired, mismatched, or already-used
   * bearers return null. A binding mismatch invalidates the matching bearer
   * instead of leaving a possibly disclosed bearer active.
   */
  consume(input: ConsumeBusinessCallRealtimeAttemptInput): BusinessCallRealtimeAttemptLease | null;
  /** Revoke every still-pending bearer for this exact owner/campaign/attempt. */
  revoke(input: RevokeBusinessCallRealtimeAttemptInput): number;
  /** Host-only observability for deterministic tests and bounded cleanup. */
  activeCount(now?: number): number;
}

export type BusinessCallRealtimeAttemptErrorCode =
  | 'business_call_realtime_attempt_invalid'
  | 'business_call_realtime_attempt_expiry_invalid'
  | 'business_call_realtime_attempt_registry_full'
  | 'business_call_realtime_attempt_entropy_invalid';

export class BusinessCallRealtimeAttemptError extends Error {
  constructor(message: string, readonly code: BusinessCallRealtimeAttemptErrorCode) {
    super(message);
    this.name = 'BusinessCallRealtimeAttemptError';
  }
}

interface NormalizedBinding {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  origin: string;
  nativeRouteDigest: string;
  nativeReceiptDigest: string;
}

interface AttemptRecord {
  token: string;
  binding: NormalizedBinding;
  expiresAt: number;
}

interface NormalizedRevocation {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
}

function attemptError(message: string, code: BusinessCallRealtimeAttemptErrorCode): never {
  throw new BusinessCallRealtimeAttemptError(message, code);
}

function requiredNow(value: unknown): number {
  const now = value === undefined ? Date.now() : value;
  if (typeof now !== 'number' || !Number.isSafeInteger(now) || now < 0) {
    attemptError('The business-call Realtime attempt clock is invalid.', 'business_call_realtime_attempt_invalid');
  }
  return now;
}

function opaqueIdentifier(value: unknown, maximum: number, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || !OPAQUE_IDENTIFIER.test(value)) {
    attemptError(`The business-call Realtime attempt ${label} is invalid.`, 'business_call_realtime_attempt_invalid');
  }
  return value;
}

function owner(value: unknown): CampaignOwner {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    attemptError('The business-call Realtime attempt owner is invalid.', 'business_call_realtime_attempt_invalid');
  }
  const candidate = value as Partial<CampaignOwner>;
  if (typeof candidate.provider !== 'string' || !ENGINE_KINDS.has(candidate.provider as EngineKind)) {
    attemptError('The business-call Realtime attempt provider is invalid.', 'business_call_realtime_attempt_invalid');
  }
  if (typeof candidate.sessionId !== 'string' || !SESSION_IDENTIFIER.test(candidate.sessionId)) {
    attemptError('The business-call Realtime attempt session identifier is invalid.', 'business_call_realtime_attempt_invalid');
  }
  return { provider: candidate.provider as EngineKind, sessionId: candidate.sessionId };
}

function digest(value: unknown, label: string): string {
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
    attemptError(`The business-call Realtime attempt ${label} is invalid.`, 'business_call_realtime_attempt_invalid');
  }
  return value;
}

function loopbackOrigin(value: unknown): string {
  if (typeof value !== 'string') {
    attemptError('The business-call Realtime attempt origin is invalid.', 'business_call_realtime_attempt_invalid');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    attemptError('The business-call Realtime attempt origin is invalid.', 'business_call_realtime_attempt_invalid');
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname)
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) {
    attemptError('The business-call Realtime attempt origin must be a loopback HTTP origin.', 'business_call_realtime_attempt_invalid');
  }
  return url.origin;
}

function normalizeBinding(input: BusinessCallRealtimeAttemptBinding): NormalizedBinding {
  return {
    owner: owner(input.owner),
    campaignId: opaqueIdentifier(input.campaignId, 128, 'campaign identifier'),
    attemptId: opaqueIdentifier(input.attemptId, 128, 'attempt identifier'),
    origin: loopbackOrigin(input.origin),
    nativeRouteDigest: digest(input.nativeRouteDigest, 'native route digest'),
    nativeReceiptDigest: digest(input.nativeReceiptDigest, 'native receipt digest'),
  };
}

function normalizeRevocation(input: RevokeBusinessCallRealtimeAttemptInput): NormalizedRevocation {
  return {
    owner: owner(input.owner),
    campaignId: opaqueIdentifier(input.campaignId, 128, 'campaign identifier'),
    attemptId: opaqueIdentifier(input.attemptId, 128, 'attempt identifier'),
  };
}

function ttl(value: unknown): number {
  const requested = value === undefined ? BUSINESS_CALL_REALTIME_ATTEMPT_DEFAULT_TTL_MS : value;
  if (
    typeof requested !== 'number'
    || !Number.isSafeInteger(requested)
    || requested < 1
    || requested > BUSINESS_CALL_REALTIME_ATTEMPT_MAX_TTL_MS
  ) {
    attemptError('The business-call Realtime attempt expiry is invalid.', 'business_call_realtime_attempt_expiry_invalid');
  }
  return requested;
}

function sameText(expected: string, supplied: string): boolean {
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(supplied, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function sameBinding(left: NormalizedBinding, right: NormalizedBinding): boolean {
  // Evaluate every comparison even after an earlier mismatch. These values are
  // host-only, but this keeps all binding checks on the same timing discipline.
  let matched = true;
  matched = sameText(left.owner.provider, right.owner.provider) && matched;
  matched = sameText(left.owner.sessionId, right.owner.sessionId) && matched;
  matched = sameText(left.campaignId, right.campaignId) && matched;
  matched = sameText(left.attemptId, right.attemptId) && matched;
  matched = sameText(left.origin, right.origin) && matched;
  matched = sameText(left.nativeRouteDigest, right.nativeRouteDigest) && matched;
  matched = sameText(left.nativeReceiptDigest, right.nativeReceiptDigest) && matched;
  return matched;
}

function sameRevocation(binding: NormalizedBinding, input: NormalizedRevocation): boolean {
  let matched = true;
  matched = sameText(binding.owner.provider, input.owner.provider) && matched;
  matched = sameText(binding.owner.sessionId, input.owner.sessionId) && matched;
  matched = sameText(binding.campaignId, input.campaignId) && matched;
  matched = sameText(binding.attemptId, input.attemptId) && matched;
  return matched;
}

function tokenDigest(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function parseToken(value: unknown): string | null {
  return typeof value === 'string' && TOKEN_PATTERN.test(value) ? value : null;
}

function publicCapability(record: AttemptRecord): BusinessCallRealtimeAttemptCapability {
  return { token: record.token, expiresAt: record.expiresAt };
}

function publicLease(record: AttemptRecord): BusinessCallRealtimeAttemptLease {
  return {
    owner: { ...record.binding.owner },
    campaignId: record.binding.campaignId,
    attemptId: record.binding.attemptId,
    origin: record.binding.origin,
    nativeRouteDigest: record.binding.nativeRouteDigest,
    nativeReceiptDigest: record.binding.nativeReceiptDigest,
    expiresAt: record.expiresAt,
  };
}

class InMemoryBusinessCallRealtimeAttemptRegistry implements BusinessCallRealtimeAttemptRegistry {
  private readonly records = new Map<string, AttemptRecord>();

  constructor(
    private readonly maxEntries: number,
    private readonly random: (size: number) => Uint8Array,
  ) {}

  mint(input: MintBusinessCallRealtimeAttemptInput): BusinessCallRealtimeAttemptCapability {
    const now = requiredNow(input.now);
    this.prune(now);
    if (this.records.size >= this.maxEntries) {
      attemptError('The business-call Realtime attempt registry is full.', 'business_call_realtime_attempt_registry_full');
    }
    const binding = normalizeBinding(input);
    const expiresAt = now + ttl(input.ttlMs);
    if (!Number.isSafeInteger(expiresAt)) {
      attemptError('The business-call Realtime attempt expiry is invalid.', 'business_call_realtime_attempt_expiry_invalid');
    }
    for (let attempt = 0; attempt < MAX_TOKEN_GENERATION_ATTEMPTS; attempt += 1) {
      const bytes = this.random(TOKEN_BYTES);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== TOKEN_BYTES) {
        attemptError('The business-call Realtime attempt entropy is invalid.', 'business_call_realtime_attempt_entropy_invalid');
      }
      const token = `${BUSINESS_CALL_REALTIME_ATTEMPT_TOKEN_PREFIX}${Buffer.from(bytes).toString('base64url')}`;
      if (!TOKEN_PATTERN.test(token)) {
        attemptError('The business-call Realtime attempt entropy is invalid.', 'business_call_realtime_attempt_entropy_invalid');
      }
      const key = tokenDigest(token);
      if (this.records.has(key)) continue;
      const record = { token, binding, expiresAt };
      this.records.set(key, record);
      return publicCapability(record);
    }
    attemptError('The business-call Realtime attempt entropy is invalid.', 'business_call_realtime_attempt_entropy_invalid');
  }

  consume(input: ConsumeBusinessCallRealtimeAttemptInput): BusinessCallRealtimeAttemptLease | null {
    const now = requiredNow(input.now);
    this.prune(now);
    const token = parseToken(input.token);
    if (!token) return null;
    const key = tokenDigest(token);
    const record = this.records.get(key);
    if (!record || !sameText(record.token, token)) return null;
    if (record.expiresAt <= now) {
      this.records.delete(key);
      return null;
    }
    let expected: NormalizedBinding;
    try {
      expected = normalizeBinding(input);
    } catch (error) {
      // Invalid host claims are just as unsafe as a valid-but-different claim.
      // The matching bearer is retired before the validation error propagates.
      this.records.delete(key);
      throw error;
    }
    if (!sameBinding(record.binding, expected)) {
      // A bearer that arrived with a non-identical host claim may have crossed
      // an unexpected boundary. Do not allow it to remain usable afterward.
      this.records.delete(key);
      return null;
    }
    this.records.delete(key);
    return publicLease(record);
  }

  revoke(input: RevokeBusinessCallRealtimeAttemptInput): number {
    const now = requiredNow(input.now);
    this.prune(now);
    const expected = normalizeRevocation(input);
    let revoked = 0;
    for (const [key, record] of this.records) {
      if (sameRevocation(record.binding, expected)) {
        this.records.delete(key);
        revoked += 1;
      }
    }
    return revoked;
  }

  activeCount(now?: number): number {
    this.prune(requiredNow(now));
    return this.records.size;
  }

  private prune(now: number): void {
    for (const [key, record] of this.records) {
      if (record.expiresAt <= now) this.records.delete(key);
    }
  }
}

/**
 * Construct an isolated registry. Tests use this factory; a future host
 * coordinator can use the singleton helpers below without exposing them to a
 * renderer, provider child, or generic voice route.
 */
export function createBusinessCallRealtimeAttemptRegistry(
  options: BusinessCallRealtimeAttemptRegistryOptions = {},
): BusinessCallRealtimeAttemptRegistry {
  const maxEntries = options.maxEntries ?? BUSINESS_CALL_REALTIME_ATTEMPT_DEFAULT_MAX_ENTRIES;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > BUSINESS_CALL_REALTIME_ATTEMPT_MAX_ENTRIES) {
    attemptError('The business-call Realtime attempt registry limit is invalid.', 'business_call_realtime_attempt_invalid');
  }
  if (options.randomBytes !== undefined && typeof options.randomBytes !== 'function') {
    attemptError('The business-call Realtime attempt entropy source is invalid.', 'business_call_realtime_attempt_invalid');
  }
  return new InMemoryBusinessCallRealtimeAttemptRegistry(maxEntries, options.randomBytes || secureRandomBytes);
}

function hostRegistry(): BusinessCallRealtimeAttemptRegistry {
  const root = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: BusinessCallRealtimeAttemptRegistry;
  };
  root[REGISTRY_KEY] ||= createBusinessCallRealtimeAttemptRegistry();
  return root[REGISTRY_KEY];
}

/** Host-only singleton helper; importing this module does not add a route. */
export function mintBusinessCallRealtimeAttempt(
  input: MintBusinessCallRealtimeAttemptInput,
): BusinessCallRealtimeAttemptCapability {
  return hostRegistry().mint(input);
}

/** Host-only singleton helper; success consumes the bearer exactly once. */
export function consumeBusinessCallRealtimeAttempt(
  input: ConsumeBusinessCallRealtimeAttemptInput,
): BusinessCallRealtimeAttemptLease | null {
  return hostRegistry().consume(input);
}

/** Revoke all pending bearers for one exact attempt during Stop or teardown. */
export function revokeBusinessCallRealtimeAttempts(
  input: RevokeBusinessCallRealtimeAttemptInput,
): number {
  return hostRegistry().revoke(input);
}

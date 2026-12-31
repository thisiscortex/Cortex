import { createHash, randomBytes as secureRandomBytes, timingSafeEqual } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import type { BusinessCallRealtimeAttemptLease } from './business-realtime-attempt';
import type { CampaignOwner } from './types';
import {
  CORTEX_CALL_AUDIO_AI_VOICE,
  CORTEX_CALL_AUDIO_CALL_CAPTURE,
} from './call-audio-runtime';

/**
 * Server-only, one-use grant for the browser's exact virtual-device route.
 *
 * The coordinator has already consumed the native-route/receipt-bound attempt
 * lease before this module is called.  This module deliberately never receives
 * a Chromium device id: device IDs are browser-profile scoped and are resolved
 * locally by the renderer from one closed profile's fixed endpoint labels.
 */
export const BUSINESS_CALL_DEVICE_MEDIA_START_TOKEN_PREFIX = 'bcrs1_' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_ROUTE_PREFIX = 'bcrm1_' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_START_ATTEMPT_PREFIX = 'bcrsa1_' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_BOOTSTRAP_PREFIX = 'bcrmb1_' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_MAX_TTL_MS = 60_000;
export const BUSINESS_CALL_DEVICE_MEDIA_DEFAULT_TTL_MS = 30_000;
/**
 * Closed, host-selected media profiles. The BlackHole and Voicemeeter profiles
 * exist only for Electron development while the Cortex HAL route is being
 * exercised; a renderer can never supply a label or Chromium device id for
 * any profile.
 */
export const BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX = 'cortex-driver-v1' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV = 'blackhole-dual-development-v1' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV = 'voicemeeter-banana-development-v1' as const;
export const BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS = 'voicemeeter-banana-windows-v1' as const;
export type BusinessCallRealtimeDeviceMediaProfile =
  | typeof BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX
  | typeof BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV
  | typeof BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
  | typeof BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS;

/**
 * The media route is direction-agnostic, but the isolated Realtime shell is
 * not.  Keep that decision server-only: it never appears in the renderer
 * bootstrap and cannot be selected from a request body.
 */
export type LocalConciergeIsolatedCallKind = 'business' | 'inbound';
export type LocalConciergeInboundPlatform = 'macos' | 'windows';

const TOKEN_BYTES = 32;
const TOKEN = /^bcrs1_[A-Za-z0-9_-]{43}$/;
const ROUTE_ID = /^bcrm1_[A-Za-z0-9_-]{43}$/;
const START_ATTEMPT_ID = /^bcrsa1_[A-Za-z0-9_-]{43}$/;
const BOOTSTRAP = /^bcrmb1_[A-Za-z0-9_-]{24,1024}$/;
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const REGISTRY_KEY = '__cortexBusinessCallRealtimeDeviceMediaRegistry';
const ENGINE_KINDS = new Set<EngineKind>([
  'claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi',
]);

export interface CortexCallDeviceIdentity {
  name: string;
  uid: string;
  direction: 'input' | 'output';
}

/**
 * Decoded only in the renderer. It contains fixed canonical endpoint
 * identities, never a raw CoreAudio or Chromium device selector.
 */
export interface BusinessCallRealtimeDeviceMediaBootstrap {
  /** v1 is the original implicit Cortex profile; v2 carries an explicit profile. */
  schemaVersion: 1 | 2;
  mode: 'business-call';
  profile: BusinessCallRealtimeDeviceMediaProfile;
  routeId: string;
  startAttemptId: string;
  startToken: string;
  expiresAt: number;
  rendererOrigin: string;
  callCapture: CortexCallDeviceIdentity;
  aiVoice: CortexCallDeviceIdentity;
}

export interface MintBusinessCallRealtimeDeviceMediaBootstrapInput {
  /** A coordinator-consumed native route/receipt-bound attempt lease. */
  lease: BusinessCallRealtimeAttemptLease;
  /**
   * Host-only instruction/context for this exact call. It is retained only in
   * the server-side start lease and is intentionally absent from the opaque
   * renderer bootstrap.
   */
  callBrief: string;
  /** Omitted retains the existing outbound business-call shell. */
  kind?: LocalConciergeIsolatedCallKind;
  /** Server-only inbound completion/persistence policy. Omitted inbound means macOS. */
  inboundPlatform?: LocalConciergeInboundPlatform;
  /**
   * Omit for the backward-compatible Cortex profile. The dual-BlackHole value
   * is accepted only by a development-enabled registry.
   */
  profile?: BusinessCallRealtimeDeviceMediaProfile;
  /** Optional shorter lifetime for tests/reviewed host callers. */
  ttlMs?: number;
  /** Test-only clock injection. */
  now?: number;
}

export interface ConsumeBusinessCallRealtimeDeviceMediaStartInput {
  startToken: string;
  provider: EngineKind;
  sessionId: string;
  startAttemptId: string;
  routeId: string;
  /** The generic Realtime route's exact loopback Origin header. */
  rendererOrigin: string;
  now?: number;
}

/** Server-only result; it is never returned to a renderer response. */
export interface BusinessCallRealtimeDeviceMediaStartLease {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  routeId: string;
  startAttemptId: string;
  expiresAt: number;
  rendererOrigin: string;
  nativeRouteDigest: string;
  nativeReceiptDigest: string;
  /** Never serialize this host-only brief into a renderer bootstrap or event. */
  callBrief: string;
  /** Server-only isolated voice policy selected by the host media owner. */
  kind: LocalConciergeIsolatedCallKind;
  /** Null for outbound business calls; never serialized into the renderer bootstrap. */
  inboundPlatform: LocalConciergeInboundPlatform | null;
}

export interface BusinessCallRealtimeDeviceMediaRegistryOptions {
  randomBytes?: (size: number) => Uint8Array;
}

export interface BusinessCallRealtimeDeviceMediaRegistry {
  /** Create the opaque renderer bootstrap from an already-consumed lease. */
  mintFromConsumedLease(input: MintBusinessCallRealtimeDeviceMediaBootstrapInput): string;
  consumeStart(input: ConsumeBusinessCallRealtimeDeviceMediaStartInput): BusinessCallRealtimeDeviceMediaStartLease | null;
  releaseForStart(input: { sessionId: string; startAttemptId?: string }): boolean;
  /**
   * Begin an exact scope teardown. Pending bootstraps are retired immediately
   * so they cannot be consumed while Stop is in flight. Active Realtime
   * generations remain registered until `releaseForScope` is called, which
   * lets a failed host Stop retry the same proof-bound session safely.
   */
  beginStopForScope(input: { owner: CampaignOwner; campaignId: string; attemptId: string }): Array<{
    sessionId: string;
    startAttemptId: string;
  }>;
  /**
   * Host-adapter teardown before/after generic Realtime start. This removes
   * every prepared or active capability for one coordinator-consumed scope.
   */
  releaseForScope(input: { owner: CampaignOwner; campaignId: string; attemptId: string }): number;
  activeCount(now?: number): number;
}

export type BusinessCallRealtimeDeviceMediaErrorCode =
  | 'business_call_device_media_invalid'
  | 'business_call_device_media_attempt_invalid';

export class BusinessCallRealtimeDeviceMediaError extends Error {
  constructor(message: string, readonly code: BusinessCallRealtimeDeviceMediaErrorCode) {
    super(message);
    this.name = 'BusinessCallRealtimeDeviceMediaError';
  }
}

interface PreparedRecord {
  token: string;
  expiresAt: number;
  bootstrap: BusinessCallRealtimeDeviceMediaBootstrap;
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  nativeRouteDigest: string;
  nativeReceiptDigest: string;
  callBrief: string;
  kind: LocalConciergeIsolatedCallKind;
  inboundPlatform: LocalConciergeInboundPlatform | null;
}

interface ActiveRecord extends BusinessCallRealtimeDeviceMediaStartLease {}

interface ScopeIdentity {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
}

function mediaError(message: string, code: BusinessCallRealtimeDeviceMediaErrorCode): never {
  throw new BusinessCallRealtimeDeviceMediaError(message, code);
}

function currentTime(value: unknown): number {
  const now = value === undefined ? Date.now() : value;
  if (typeof now !== 'number' || !Number.isSafeInteger(now) || now < 0) {
    mediaError('The business-call device-media clock is invalid.', 'business_call_device_media_invalid');
  }
  return now;
}

function safeOpaque(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || !OPAQUE_ID.test(value)) {
    mediaError(`The business-call device-media ${label} is invalid.`, 'business_call_device_media_invalid');
  }
  return value;
}

function safeSession(value: unknown): string {
  if (typeof value !== 'string' || !SESSION_ID.test(value)) {
    mediaError('The business-call device-media session is invalid.', 'business_call_device_media_invalid');
  }
  return value;
}

function safeOwner(value: unknown): CampaignOwner {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    mediaError('The business-call device-media owner is invalid.', 'business_call_device_media_invalid');
  }
  const candidate = value as Partial<CampaignOwner>;
  if (typeof candidate.provider !== 'string' || !ENGINE_KINDS.has(candidate.provider as EngineKind)) {
    mediaError('The business-call device-media owner is invalid.', 'business_call_device_media_invalid');
  }
  return { provider: candidate.provider as EngineKind, sessionId: safeSession(candidate.sessionId) };
}

function loopbackOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) {
    mediaError('The business-call device-media origin is invalid.', 'business_call_device_media_invalid');
  }
  let url: URL;
  try { url = new URL(value); } catch { mediaError('The business-call device-media origin is invalid.', 'business_call_device_media_invalid'); }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname)
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) mediaError('The business-call device-media origin is invalid.', 'business_call_device_media_invalid');
  return url.origin;
}

function safeDigest(value: unknown, label: string): string {
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
    mediaError(`The business-call device-media ${label} is invalid.`, 'business_call_device_media_invalid');
  }
  return value;
}

function safeCallBrief(value: unknown): string {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.length > 280
    || value !== value.trim()
    || /[\u0000-\u001F\u007F]/.test(value)
  ) {
    mediaError('The business-call device-media call brief is invalid.', 'business_call_device_media_invalid');
  }
  return value;
}

function expiry(value: unknown): number {
  const duration = value === undefined ? BUSINESS_CALL_DEVICE_MEDIA_DEFAULT_TTL_MS : value;
  if (typeof duration !== 'number' || !Number.isSafeInteger(duration) || duration < 1 || duration > BUSINESS_CALL_DEVICE_MEDIA_MAX_TTL_MS) {
    mediaError('The business-call device-media expiry is invalid.', 'business_call_device_media_invalid');
  }
  return duration;
}

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function sameText(left: string, right: string): boolean {
  const first = Buffer.from(left, 'utf8');
  const second = Buffer.from(right, 'utf8');
  return first.length === second.length && timingSafeEqual(first, second);
}

function startKey(sessionId: string, startAttemptId: string): string {
  return `${sessionId}\u0000${startAttemptId}`;
}

function normalizedScope(value: unknown): ScopeIdentity | null {
  try {
    const candidate = value as Partial<ScopeIdentity> | null;
    return {
      owner: safeOwner(candidate?.owner),
      campaignId: safeOpaque(candidate?.campaignId, 128, 'campaign identifier'),
      attemptId: safeOpaque(candidate?.attemptId, 128, 'attempt identifier'),
    };
  } catch {
    return null;
  }
}

function sameScope(
  record: Pick<PreparedRecord, 'owner' | 'campaignId' | 'attemptId'>,
  scope: ScopeIdentity,
): boolean {
  return sameText(record.owner.provider, scope.owner.provider)
    && sameText(record.owner.sessionId, scope.owner.sessionId)
    && sameText(record.campaignId, scope.campaignId)
    && sameText(record.attemptId, scope.attemptId);
}

function canonicalCallCapture(): CortexCallDeviceIdentity {
  return Object.freeze({ ...CORTEX_CALL_AUDIO_CALL_CAPTURE });
}

function canonicalAiVoice(): CortexCallDeviceIdentity {
  return Object.freeze({ ...CORTEX_CALL_AUDIO_AI_VOICE });
}

function canonicalBlackHoleCallCapture(): CortexCallDeviceIdentity {
  return Object.freeze({
    name: 'BlackHole 16ch',
    uid: 'BlackHole16ch_UID',
    direction: 'input' as const,
  });
}

function canonicalBlackHoleAiVoice(): CortexCallDeviceIdentity {
  return Object.freeze({
    name: 'BlackHole 2ch',
    uid: 'BlackHole2ch_UID',
    direction: 'output' as const,
  });
}

function canonicalVoicemeeterCallCapture(): CortexCallDeviceIdentity {
  return Object.freeze({
    name: 'Voicemeeter Out B2 (VB-Audio Voicemeeter VAIO)',
    uid: 'com.local.cortex.windows.voicemeeter.call-capture',
    direction: 'input' as const,
  });
}

function canonicalVoicemeeterAiVoice(): CortexCallDeviceIdentity {
  return Object.freeze({
    name: 'Voicemeeter Input (VB-Audio Voicemeeter VAIO)',
    uid: 'com.local.cortex.windows.voicemeeter.ai-voice',
    direction: 'output' as const,
  });
}

function mediaProfile(
  value: unknown,
  developmentProfilesEnabled: boolean,
  blackHoleReleaseEnabled: boolean,
  kind: LocalConciergeIsolatedCallKind,
  inboundPlatform: LocalConciergeInboundPlatform | null,
): BusinessCallRealtimeDeviceMediaProfile {
  if (value === undefined || value === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX) {
    return BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX;
  }
  if (value === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV) {
    if (!developmentProfilesEnabled && !blackHoleReleaseEnabled) {
      mediaError('The development business-call media profile is unavailable.', 'business_call_device_media_invalid');
    }
    return BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV;
  }
  if (value === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV) {
    if (!developmentProfilesEnabled) {
      mediaError('The development business-call media profile is unavailable.', 'business_call_device_media_invalid');
    }
    return BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV;
  }
  if (value === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS) {
    if (kind !== 'inbound' || inboundPlatform !== 'windows') {
      mediaError('The Windows inbound business-call media profile is unavailable.', 'business_call_device_media_invalid');
    }
    return BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS;
  }
  mediaError('The business-call device-media profile is invalid.', 'business_call_device_media_invalid');
}

function canonicalDevices(profile: BusinessCallRealtimeDeviceMediaProfile): {
  callCapture: CortexCallDeviceIdentity;
  aiVoice: CortexCallDeviceIdentity;
} {
  switch (profile) {
    case BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX:
      return { callCapture: canonicalCallCapture(), aiVoice: canonicalAiVoice() };
    case BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV:
      return { callCapture: canonicalBlackHoleCallCapture(), aiVoice: canonicalBlackHoleAiVoice() };
    case BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV:
    case BUSINESS_CALL_DEVICE_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS:
      return { callCapture: canonicalVoicemeeterCallCapture(), aiVoice: canonicalVoicemeeterAiVoice() };
  }
}

function bootstrapWire(bootstrap: BusinessCallRealtimeDeviceMediaBootstrap): string {
  const base = {
    v: bootstrap.schemaVersion,
    m: bootstrap.mode,
    r: bootstrap.routeId,
    a: bootstrap.startAttemptId,
    t: bootstrap.startToken,
    e: bootstrap.expiresAt,
    o: bootstrap.rendererOrigin,
    c: bootstrap.callCapture,
    i: bootstrap.aiVoice,
  };
  // Preserve the byte-level v1 shape for the default Cortex route. New
  // profiles use v2 and an explicit closed profile discriminator.
  const wire = bootstrap.schemaVersion === 1
    ? base
    : { ...base, p: bootstrap.profile };
  const encoded = Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url');
  const value = `${BUSINESS_CALL_DEVICE_MEDIA_BOOTSTRAP_PREFIX}${encoded}`;
  if (!BOOTSTRAP.test(value)) {
    mediaError('The business-call device-media bootstrap is invalid.', 'business_call_device_media_invalid');
  }
  return value;
}

function normalizedLease(value: unknown, now: number): BusinessCallRealtimeAttemptLease {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    mediaError('The business-call device-media lease is invalid.', 'business_call_device_media_attempt_invalid');
  }
  const item = value as Partial<BusinessCallRealtimeAttemptLease>;
  const expiresAt = item.expiresAt;
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
    mediaError('The business-call device-media lease is unavailable.', 'business_call_device_media_attempt_invalid');
  }
  return Object.freeze({
    owner: safeOwner(item.owner),
    campaignId: safeOpaque(item.campaignId, 128, 'campaign identifier'),
    attemptId: safeOpaque(item.attemptId, 128, 'attempt identifier'),
    origin: loopbackOrigin(item.origin),
    nativeRouteDigest: safeDigest(item.nativeRouteDigest, 'native route digest'),
    nativeReceiptDigest: safeDigest(item.nativeReceiptDigest, 'native receipt digest'),
    expiresAt,
  });
}

function validStartInput(value: ConsumeBusinessCallRealtimeDeviceMediaStartInput): {
  startToken: string;
  provider: EngineKind;
  sessionId: string;
  startAttemptId: string;
  routeId: string;
  rendererOrigin: string;
} | null {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.startToken !== 'string' || !TOKEN.test(value.startToken)) return null;
  if (typeof value.provider !== 'string' || !ENGINE_KINDS.has(value.provider)) return null;
  if (typeof value.sessionId !== 'string' || !SESSION_ID.test(value.sessionId)) return null;
  if (typeof value.startAttemptId !== 'string' || !START_ATTEMPT_ID.test(value.startAttemptId)) return null;
  if (typeof value.routeId !== 'string' || !ROUTE_ID.test(value.routeId)) return null;
  try { return { ...value, rendererOrigin: loopbackOrigin(value.rendererOrigin) }; } catch { return null; }
}

class InMemoryBusinessCallRealtimeDeviceMediaRegistry implements BusinessCallRealtimeDeviceMediaRegistry {
  private readonly prepared = new Map<string, PreparedRecord>();
  private readonly active = new Map<string, ActiveRecord>();

  constructor(
    private readonly random: (size: number) => Uint8Array,
    private readonly developmentProfilesEnabled = process.env.NODE_ENV === 'development',
    // macOS releases use the BlackHole pair too (owner decision, 2026-12-31),
    // behind the same flag as the call-audio adapter.
    private readonly blackHoleReleaseEnabled = process.platform === 'darwin'
      && process.env.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO === '1',
  ) {}

  mintFromConsumedLease(input: MintBusinessCallRealtimeDeviceMediaBootstrapInput): string {
    const now = currentTime(input.now);
    this.prune(now);
    const lease = normalizedLease(input.lease, now);
    const callBrief = safeCallBrief(input.callBrief);
    const kind: LocalConciergeIsolatedCallKind = input.kind === undefined || input.kind === 'business'
      ? 'business'
      : input.kind === 'inbound'
        ? 'inbound'
        : (() => { mediaError('The isolated call kind is invalid.', 'business_call_device_media_invalid'); })();
    const inboundPlatform: LocalConciergeInboundPlatform | null = kind === 'inbound'
      ? input.inboundPlatform === undefined || input.inboundPlatform === 'macos'
        ? 'macos'
        : input.inboundPlatform === 'windows'
          ? 'windows'
          : (() => { mediaError('The inbound call platform is invalid.', 'business_call_device_media_invalid'); })()
      : input.inboundPlatform === undefined
        ? null
        : (() => { mediaError('The inbound call platform is invalid.', 'business_call_device_media_invalid'); })();
    const profile = mediaProfile(
      input.profile, this.developmentProfilesEnabled, this.blackHoleReleaseEnabled, kind, inboundPlatform,
    );
    const devices = canonicalDevices(profile);
    const requestedExpiry = now + expiry(input.ttlMs);
    const expiresAt = Math.min(requestedExpiry, lease.expiresAt);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) {
      mediaError('The business-call device-media expiry is invalid.', 'business_call_device_media_invalid');
    }
    const startTokenBytes = this.random(TOKEN_BYTES);
    const routeBytes = this.random(TOKEN_BYTES);
    const startAttemptBytes = this.random(TOKEN_BYTES);
    if (
      !(startTokenBytes instanceof Uint8Array) || startTokenBytes.byteLength !== TOKEN_BYTES
      || !(routeBytes instanceof Uint8Array) || routeBytes.byteLength !== TOKEN_BYTES
      || !(startAttemptBytes instanceof Uint8Array) || startAttemptBytes.byteLength !== TOKEN_BYTES
    ) {
      mediaError('The business-call device-media entropy is invalid.', 'business_call_device_media_invalid');
    }
    const startToken = `${BUSINESS_CALL_DEVICE_MEDIA_START_TOKEN_PREFIX}${Buffer.from(startTokenBytes).toString('base64url')}`;
    const routeId = `${BUSINESS_CALL_DEVICE_MEDIA_ROUTE_PREFIX}${Buffer.from(routeBytes).toString('base64url')}`;
    const startAttemptId = `${BUSINESS_CALL_DEVICE_MEDIA_START_ATTEMPT_PREFIX}${Buffer.from(startAttemptBytes).toString('base64url')}`;
    if (!TOKEN.test(startToken) || !ROUTE_ID.test(routeId) || !START_ATTEMPT_ID.test(startAttemptId)) {
      mediaError('The business-call device-media entropy is invalid.', 'business_call_device_media_invalid');
    }
    const bootstrap: BusinessCallRealtimeDeviceMediaBootstrap = Object.freeze({
      schemaVersion: profile === BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX ? 1 : 2,
      mode: 'business-call',
      profile,
      routeId,
      startAttemptId,
      startToken,
      expiresAt,
      rendererOrigin: lease.origin,
      callCapture: devices.callCapture,
      aiVoice: devices.aiVoice,
    });
    this.prepared.set(digest(startToken), {
      token: startToken,
      expiresAt,
      bootstrap,
      owner: lease.owner,
      campaignId: lease.campaignId,
      attemptId: lease.attemptId,
      nativeRouteDigest: lease.nativeRouteDigest,
      nativeReceiptDigest: lease.nativeReceiptDigest,
      callBrief,
      kind,
      inboundPlatform,
    });
    return bootstrapWire(bootstrap);
  }

  consumeStart(input: ConsumeBusinessCallRealtimeDeviceMediaStartInput): BusinessCallRealtimeDeviceMediaStartLease | null {
    const now = currentTime(input.now);
    this.prune(now);
    const normalized = validStartInput(input);
    if (!normalized) return null;
    const record = this.prepared.get(digest(normalized.startToken));
    if (!record || record.expiresAt <= now || !sameText(record.token, normalized.startToken)) return null;
    const matched = normalized.provider === record.owner.provider
      && sameText(normalized.sessionId, record.owner.sessionId)
      && sameText(normalized.startAttemptId, record.bootstrap.startAttemptId)
      && sameText(normalized.routeId, record.bootstrap.routeId)
      && sameText(normalized.rendererOrigin, record.bootstrap.rendererOrigin);
    // Consume even a forged/mismatched token so it cannot become a replayable
    // device route after a failed attacker guess.
    this.prepared.delete(digest(normalized.startToken));
    if (!matched) return null;
    const lease: ActiveRecord = {
      owner: { ...record.owner },
      campaignId: record.campaignId,
      attemptId: record.attemptId,
      routeId: record.bootstrap.routeId,
      startAttemptId: record.bootstrap.startAttemptId,
      expiresAt: record.expiresAt,
      rendererOrigin: record.bootstrap.rendererOrigin,
      nativeRouteDigest: record.nativeRouteDigest,
      nativeReceiptDigest: record.nativeReceiptDigest,
      callBrief: record.callBrief,
      kind: record.kind,
      inboundPlatform: record.inboundPlatform,
    };
    this.active.set(startKey(normalized.sessionId, normalized.startAttemptId), lease);
    return Object.freeze({ ...lease, owner: { ...lease.owner } });
  }

  releaseForStart(input: { sessionId: string; startAttemptId?: string }): boolean {
    if (!input || typeof input.sessionId !== 'string' || !SESSION_ID.test(input.sessionId)) return false;
    if (input.startAttemptId !== undefined && (typeof input.startAttemptId !== 'string' || !START_ATTEMPT_ID.test(input.startAttemptId))) return false;
    let released = false;
    for (const key of [...this.active.keys()]) {
      if (key.startsWith(`${input.sessionId}\u0000`) && (input.startAttemptId === undefined || key === startKey(input.sessionId, input.startAttemptId))) {
        this.active.delete(key);
        released = true;
      }
    }
    return released;
  }

  beginStopForScope(input: { owner: CampaignOwner; campaignId: string; attemptId: string }): Array<{
    sessionId: string;
    startAttemptId: string;
  }> {
    const scope = normalizedScope(input);
    if (!scope) return [];

    // Retire an unconsumed renderer bootstrap before returning control to the
    // async Stop path. JavaScript's run-to-completion semantics then guarantee
    // that a concurrent `/start` cannot consume it between this deletion and
    // the proof-bound session lookup below.
    for (const [key, record] of this.prepared) {
      if (sameScope(record, scope)) this.prepared.delete(key);
    }

    const starts: Array<{ sessionId: string; startAttemptId: string }> = [];
    for (const [key, record] of this.active) {
      if (!sameScope(record, scope)) continue;
      const separator = key.indexOf('\u0000');
      if (separator <= 0 || separator === key.length - 1) continue;
      starts.push({
        sessionId: key.slice(0, separator),
        startAttemptId: key.slice(separator + 1),
      });
    }
    return starts;
  }

  releaseForScope(input: { owner: CampaignOwner; campaignId: string; attemptId: string }): number {
    const scope = normalizedScope(input);
    if (!scope) {
      // Teardown is intentionally idempotent: malformed/stale host scope must
      // not throw from a Stop path or accidentally match another capability.
      return 0;
    }
    let released = 0;
    for (const [key, record] of this.prepared) {
      if (sameScope(record, scope)) {
        this.prepared.delete(key);
        released += 1;
      }
    }
    for (const [key, record] of this.active) {
      if (sameScope(record, scope)) {
        this.active.delete(key);
        released += 1;
      }
    }
    return released;
  }

  activeCount(value?: number): number {
    this.prune(currentTime(value));
    return this.prepared.size + this.active.size;
  }

  private prune(now: number): void {
    for (const [key, record] of this.prepared) {
      if (record.expiresAt <= now) this.prepared.delete(key);
    }
    for (const [key, record] of this.active) {
      if (record.expiresAt <= now) this.active.delete(key);
    }
  }
}

export function createBusinessCallRealtimeDeviceMediaRegistry(
  options: BusinessCallRealtimeDeviceMediaRegistryOptions = {},
): BusinessCallRealtimeDeviceMediaRegistry {
  if (options.randomBytes !== undefined && typeof options.randomBytes !== 'function') {
    mediaError('The business-call device-media entropy source is invalid.', 'business_call_device_media_invalid');
  }
  return new InMemoryBusinessCallRealtimeDeviceMediaRegistry(options.randomBytes || secureRandomBytes);
}

function hostRegistry(): BusinessCallRealtimeDeviceMediaRegistry {
  const root = globalThis as typeof globalThis & { [REGISTRY_KEY]?: BusinessCallRealtimeDeviceMediaRegistry };
  root[REGISTRY_KEY] ||= createBusinessCallRealtimeDeviceMediaRegistry();
  return root[REGISTRY_KEY];
}

/**
 * Adapter-only: creates the opaque browser bootstrap after its coordinator has
 * consumed the native-route attempt lease. No Chromium device id may enter
 * this API.
 */
export function mintBusinessCallRealtimeDeviceMediaBootstrapFromConsumedLease(
  input: MintBusinessCallRealtimeDeviceMediaBootstrapInput,
): string {
  return hostRegistry().mintFromConsumedLease(input);
}

/** Short host-adapter alias used by the Local Concierge media seam. */
export const mintDeviceMediaBootstrapFromConsumedLease = mintBusinessCallRealtimeDeviceMediaBootstrapFromConsumedLease;

/** Used only by `/api/voice/realtime/start` after ordinary SDP validation. */
export function consumeBusinessCallRealtimeDeviceMediaStart(
  input: ConsumeBusinessCallRealtimeDeviceMediaStartInput,
): BusinessCallRealtimeDeviceMediaStartLease | null {
  return hostRegistry().consumeStart(input);
}

/** Stop/failed-start cleanup; this releases a grant and never changes system audio. */
export function releaseBusinessCallRealtimeDeviceMediaForRealtimeStart(
  input: { sessionId: string; startAttemptId?: string },
): boolean {
  return hostRegistry().releaseForStart(input);
}

/**
 * Host-adapter Stop backstop. It retires a still-pending opaque bootstrap as
 * well as a grant consumed by generic Realtime, without touching CoreAudio.
 */
export function releaseBusinessCallRealtimeDeviceMediaForScope(
  input: { owner: CampaignOwner; campaignId: string; attemptId: string },
): number {
  return hostRegistry().releaseForScope(input);
}

/**
 * Adapter-only Stop lookup. It retires pending starts and returns only exact
 * proof-consumed Realtime generations; ordinary voice sessions are invisible.
 */
export function beginBusinessCallRealtimeDeviceMediaStopForScope(
  input: { owner: CampaignOwner; campaignId: string; attemptId: string },
): Array<{ sessionId: string; startAttemptId: string }> {
  return hostRegistry().beginStopForScope(input);
}

/** Short host-adapter alias for scope-bound opaque bootstrap teardown. */
export const releaseDeviceMediaBootstrapForScope = releaseBusinessCallRealtimeDeviceMediaForScope;

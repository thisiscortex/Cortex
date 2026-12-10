'use client';

/**
 * Browser-only decoder and resolver for the Local Concierge call route.
 *
 * The opaque bootstrap has a one-use server start token, but it deliberately
 * contains no Chromium `deviceId`. Chromium IDs are profile/document scoped;
 * this module resolves them locally from the selected closed profile's two
 * canonical labels and never serializes them back to an API, IPC handler, or
 * analytics event.
 */

export const CORTEX_CALL_CAPTURE_LABEL = 'Cortex Call Capture' as const;
export const CORTEX_CALL_CAPTURE_UID = 'com.local.cortex.call-audio.call-capture' as const;
export const CORTEX_AI_VOICE_LABEL = 'Cortex AI Voice' as const;
export const CORTEX_AI_VOICE_UID = 'com.local.cortex.call-audio.ai-voice' as const;
export const BLACKHOLE_CALL_CAPTURE_LABEL = 'BlackHole 16ch' as const;
export const BLACKHOLE_CALL_CAPTURE_UID = 'BlackHole16ch_UID' as const;
export const BLACKHOLE_AI_VOICE_LABEL = 'BlackHole 2ch' as const;
export const BLACKHOLE_AI_VOICE_UID = 'BlackHole2ch_UID' as const;
export const BUSINESS_CALL_MEDIA_PROFILE_CORTEX = 'cortex-driver-v1' as const;
export const BUSINESS_CALL_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV = 'blackhole-dual-development-v1' as const;
export const BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV = 'voicemeeter-banana-development-v1' as const;
export const BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS = 'voicemeeter-banana-windows-v1' as const;
export type BusinessCallMediaProfile =
  | typeof BUSINESS_CALL_MEDIA_PROFILE_CORTEX
  | typeof BUSINESS_CALL_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV
  | typeof BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
  | typeof BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS;

const BOOTSTRAP_PREFIX = 'bcrmb1_';
const BOOTSTRAP = /^bcrmb1_[A-Za-z0-9_-]{24,1024}$/;
const START_TOKEN = /^bcrs1_[A-Za-z0-9_-]{43}$/;
const ROUTE_ID = /^bcrm1_[A-Za-z0-9_-]{43}$/;
const START_ATTEMPT_ID = /^bcrsa1_[A-Za-z0-9_-]{43}$/;
const CHROMIUM_VIRTUAL_LABEL_SUFFIX = ' (Virtual)' as const;

export type CallMediaRoutePhase = 'bootstrap' | 'origin' | 'devices' | 'capture' | 'output' | 'devicechange' | 'capability';

export class BusinessCallRealtimeMediaRouteError extends Error {
  readonly code = 'call_media_route_unavailable' as const;

  constructor(readonly phase: CallMediaRoutePhase) {
    // Do not report system device state or labels from a failed route to a
    // caller. The caller only needs to know the sealed route is unavailable.
    super(`Cortex sealed call media route is unavailable (${phase}).`);
    this.name = 'BusinessCallRealtimeMediaRouteError';
  }
}

interface DeviceIdentity {
  name: string;
  uid: string;
  direction: 'input' | 'output';
}

interface DecodedBootstrap {
  readonly schemaVersion: 1 | 2;
  readonly mode: 'business-call';
  readonly profile: BusinessCallMediaProfile;
  readonly routeId: string;
  readonly startAttemptId: string;
  readonly startToken: string;
  readonly expiresAt: number;
  readonly rendererOrigin: string;
  readonly callCapture: DeviceIdentity;
  readonly aiVoice: DeviceIdentity;
}

export interface ResolvedBusinessCallMediaRoute {
  readonly profile: BusinessCallMediaProfile;
  readonly routeId: string;
  readonly startAttemptId: string;
  readonly startToken: string;
  /** Exact, locally-enumerated Chromium audioinput id; never sent to Cortex. */
  readonly callCaptureDeviceId: string;
  /** Exact, locally-enumerated Chromium audiooutput id; never sent to Cortex. */
  readonly aiVoiceDeviceId: string;
}

function unavailable(phase: CallMediaRoutePhase): never {
  throw new BusinessCallRealtimeMediaRouteError(phase);
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length
    && actual.every((key) => keys.includes(key))
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function parseLoopbackOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname)
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) return null;
  return url.origin;
}

function exactIdentity(value: unknown, expected: DeviceIdentity): DeviceIdentity | null {
  const item = plainRecord(value);
  if (!item || !hasExactKeys(item, ['name', 'uid', 'direction'])) return null;
  if (item.name !== expected.name || item.uid !== expected.uid || item.direction !== expected.direction) return null;
  return Object.freeze({ ...expected });
}

function expectedDeviceIdentities(profile: BusinessCallMediaProfile): {
  callCapture: DeviceIdentity;
  aiVoice: DeviceIdentity;
} {
  switch (profile) {
    case BUSINESS_CALL_MEDIA_PROFILE_CORTEX:
      return {
        callCapture: {
          name: CORTEX_CALL_CAPTURE_LABEL,
          uid: CORTEX_CALL_CAPTURE_UID,
          direction: 'input',
        },
        aiVoice: {
          name: CORTEX_AI_VOICE_LABEL,
          uid: CORTEX_AI_VOICE_UID,
          direction: 'output',
        },
      };
    case BUSINESS_CALL_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV:
      return {
        callCapture: {
          name: BLACKHOLE_CALL_CAPTURE_LABEL,
          uid: BLACKHOLE_CALL_CAPTURE_UID,
          direction: 'input',
        },
        aiVoice: {
          name: BLACKHOLE_AI_VOICE_LABEL,
          uid: BLACKHOLE_AI_VOICE_UID,
          direction: 'output',
        },
      };
    case BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV:
    case BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS:
      return {
        callCapture: {
          name: 'Voicemeeter Out B2 (VB-Audio Voicemeeter VAIO)',
          uid: 'com.local.cortex.windows.voicemeeter.call-capture',
          direction: 'input',
        },
        aiVoice: {
          name: 'Voicemeeter Input (VB-Audio Voicemeeter VAIO)',
          uid: 'com.local.cortex.windows.voicemeeter.ai-voice',
          direction: 'output',
        },
      };
  }
}

function decodeBase64Url(value: string): string | null {
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (character) => character.codePointAt(0)!);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** Decode an opaque host bootstrap without resolving a device or opening media. */
export function decodeBusinessCallRealtimeDeviceMediaBootstrap(value: unknown): DecodedBootstrap {
  if (typeof value !== 'string' || !BOOTSTRAP.test(value)) unavailable('bootstrap');
  const decoded = decodeBase64Url(value.slice(BOOTSTRAP_PREFIX.length));
  if (!decoded) unavailable('bootstrap');
  let raw: unknown;
  try { raw = JSON.parse(decoded); } catch { unavailable('bootstrap'); }
  const item = plainRecord(raw);
  if (!item) unavailable('bootstrap');
  const isLegacyCortex = item.v === 1
    && hasExactKeys(item, ['v', 'm', 'r', 'a', 't', 'e', 'o', 'c', 'i']);
  const isProfiled = item.v === 2
    && hasExactKeys(item, ['v', 'm', 'r', 'a', 't', 'e', 'o', 'c', 'i', 'p']);
  if (!isLegacyCortex && !isProfiled) unavailable('bootstrap');
  const profile: BusinessCallMediaProfile | null = isLegacyCortex
    ? BUSINESS_CALL_MEDIA_PROFILE_CORTEX
    : item.p === BUSINESS_CALL_MEDIA_PROFILE_CORTEX
      || item.p === BUSINESS_CALL_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV
      || item.p === BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV
      || item.p === BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_WINDOWS
      ? item.p
      : null;
  if (
    !profile
    || item.m !== 'business-call'
    || typeof item.r !== 'string' || !ROUTE_ID.test(item.r)
    || typeof item.a !== 'string' || !START_ATTEMPT_ID.test(item.a)
    || typeof item.t !== 'string' || !START_TOKEN.test(item.t)
    || typeof item.e !== 'number' || !Number.isSafeInteger(item.e) || item.e <= Date.now()
  ) unavailable('bootstrap');
  const rendererOrigin = parseLoopbackOrigin(item.o);
  const expected = expectedDeviceIdentities(profile);
  const callCapture = exactIdentity(item.c, expected.callCapture);
  const aiVoice = exactIdentity(item.i, expected.aiVoice);
  if (!rendererOrigin || !callCapture || !aiVoice) unavailable('bootstrap');
  return Object.freeze({
    schemaVersion: item.v as 1 | 2,
    mode: 'business-call',
    profile,
    routeId: item.r,
    startAttemptId: item.a,
    startToken: item.t,
    expiresAt: item.e,
    rendererOrigin,
    callCapture,
    aiVoice,
  });
}

function localRendererOrigin(): string | null {
  if (typeof window === 'undefined') return null;
  return parseLoopbackOrigin(window.location.origin);
}

function exactChromiumDeviceLabels(name: string): readonly string[] {
  // Electron/Chromium on macOS appends this fixed transport suffix to virtual
  // CoreAudio endpoint names. Keep the wire/bootstrap identity unchanged and
  // accept only these two exact renderer spellings; pseudo-device `default`,
  // prefixes, partial matches, and duplicates remain rejected.
  return Object.freeze([name, `${name}${CHROMIUM_VIRTUAL_LABEL_SUFFIX}`]);
}

function exactUniqueDevice(
  devices: readonly MediaDeviceInfo[],
  kind: MediaDeviceKind,
  labels: readonly string[],
): MediaDeviceInfo | null {
  const matches = devices.filter((device) => (
    device.kind === kind
    && labels.includes(device.label)
    && typeof device.deviceId === 'string'
    && device.deviceId.length > 0
    && device.deviceId !== 'default'
  ));
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * Resolve the two Chromium IDs locally. `enumerateDevices` is intentionally
 * the sole selection mechanism: if labels are permission-hidden, missing, or
 * ambiguous, this throws rather than probing a default microphone/output.
 */
export async function resolveBusinessCallRealtimeDeviceMediaRoute(
  opaqueBootstrap: string,
): Promise<ResolvedBusinessCallMediaRoute> {
  const bootstrap = decodeBusinessCallRealtimeDeviceMediaBootstrap(opaqueBootstrap);
  const origin = localRendererOrigin();
  if (!origin || origin !== bootstrap.rendererOrigin) unavailable('origin');
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') unavailable('devices');
  let devices: MediaDeviceInfo[];
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch {
    unavailable('devices');
  }
  const callCapture = exactUniqueDevice(
    devices,
    'audioinput',
    exactChromiumDeviceLabels(bootstrap.callCapture.name),
  );
  const aiVoice = exactUniqueDevice(
    devices,
    'audiooutput',
    exactChromiumDeviceLabels(bootstrap.aiVoice.name),
  );
  if (!callCapture || !aiVoice) unavailable('devices');
  return Object.freeze({
    profile: bootstrap.profile,
    routeId: bootstrap.routeId,
    startAttemptId: bootstrap.startAttemptId,
    startToken: bootstrap.startToken,
    callCaptureDeviceId: callCapture.deviceId,
    aiVoiceDeviceId: aiVoice.deviceId,
  });
}

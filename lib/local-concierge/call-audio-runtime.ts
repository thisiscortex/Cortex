import { createPublicKey, verify, type KeyObject } from 'node:crypto';

/**
 * The only virtual audio endpoints a future Cortex-owned macOS call-audio
 * artifact may expose.  These identifiers are an interoperability contract,
 * not renderer-selectable device names.  In particular, the runtime must
 * never substitute an already-installed BlackHole or WhatsApp endpoint.
 *
 * `Cortex AI Voice` is the Chromium output selected for the Realtime model,
 * and `Cortex Phone Mic` is the matching microphone a user explicitly chooses
 * in Phone/FaceTime. `Cortex Call Output` is the output the user chooses in
 * Phone/FaceTime, and `Cortex Call Capture` is the matching Chromium input.
 * Those two fixed pairs keep Phone device selection manual while preventing a
 * call route from falling back to a physical microphone or default speaker.
 */
export const CORTEX_CALL_AUDIO_AI_VOICE = Object.freeze({
  name: 'Cortex AI Voice',
  uid: 'com.local.cortex.call-audio.ai-voice',
  direction: 'output' as const,
});

export const CORTEX_CALL_AUDIO_PHONE_MIC = Object.freeze({
  name: 'Cortex Phone Mic',
  uid: 'com.local.cortex.call-audio.phone-mic',
  direction: 'input' as const,
});

export const CORTEX_CALL_AUDIO_CALL_OUTPUT = Object.freeze({
  name: 'Cortex Call Output',
  uid: 'com.local.cortex.call-audio.call-output',
  direction: 'output' as const,
});

export const CORTEX_CALL_AUDIO_CALL_CAPTURE = Object.freeze({
  name: 'Cortex Call Capture',
  uid: 'com.local.cortex.call-audio.call-capture',
  direction: 'input' as const,
});

export const CORTEX_CALL_AUDIO_RUNTIME_SCHEMA_VERSION = 1 as const;
export const CORTEX_CALL_AUDIO_RUNTIME_ID = 'cortex-call-audio-macos-v1' as const;
export const CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID = 'cortex-call-audio-macos' as const;
export const CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER = 'com.local.cortex.call-audio' as const;

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_TEAM_ID = /^[A-Z0-9]{6,32}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const VERSION = /^[0-9]+(?:\.[0-9]+){0,2}(?:[-+][A-Za-z0-9.-]{1,96})?$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface CortexCallAudioDeviceBinding {
  name: string;
  uid: string;
  direction: 'input' | 'output';
}

export interface CortexCallAudioDeviceSet {
  aiVoice: CortexCallAudioDeviceBinding;
  phoneMic: CortexCallAudioDeviceBinding;
  callOutput: CortexCallAudioDeviceBinding;
  callCapture: CortexCallAudioDeviceBinding;
}

export interface CortexCallAudioArtifactSignature {
  algorithm: 'ed25519';
  keyId: string;
  value: string;
}

/**
 * A signed descriptor only identifies a reviewed artifact. It does not cause
 * installation, driver loading, Core Audio device enumeration, or routing.
 */
export interface CortexCallAudioMacosArtifact {
  artifactId: typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID;
  version: string;
  sha256: string;
  bundleIdentifier: typeof CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER;
  teamIdentifier: string;
  signature: CortexCallAudioArtifactSignature;
}

/**
 * `artifact` is intentionally optional. A build without a reviewed/signed
 * macOS artifact remains a valid descriptor but the runtime is blocked.
 */
export interface CortexCallAudioRuntimeDescriptor {
  schemaVersion: typeof CORTEX_CALL_AUDIO_RUNTIME_SCHEMA_VERSION;
  runtimeId: typeof CORTEX_CALL_AUDIO_RUNTIME_ID;
  platform: 'darwin';
  devices: CortexCallAudioDeviceSet;
  artifact?: CortexCallAudioMacosArtifact;
}

/**
 * Evidence supplied by a future Electron-owned installer/doctor.  This module
 * deliberately accepts no path, shell command, device selector, raw PCM, or
 * system device list; it can only compare a bounded proof against the signed
 * artifact descriptor.
 */
export interface CortexCallAudioInstalledArtifactEvidence {
  artifactId: string;
  version: string;
  sha256: string;
  bundleIdentifier: string;
  teamIdentifier: string;
  devices: CortexCallAudioDeviceSet;
}

export type CortexCallAudioRuntimeBlocker =
  | 'cortex_call_audio_unsupported_platform'
  | 'cortex_call_audio_artifact_unavailable'
  | 'cortex_call_audio_descriptor_invalid'
  | 'cortex_call_audio_artifact_signature_untrusted'
  | 'cortex_call_audio_artifact_integrity_mismatch'
  | 'cortex_call_audio_forbidden_device';

export type CortexCallAudioRuntimeReadiness =
  | {
    status: 'ready';
    artifactId: typeof CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID;
    devices: CortexCallAudioDeviceSet;
  }
  | {
    status: 'blocked';
    blocker: CortexCallAudioRuntimeBlocker;
  };

export interface InspectCortexCallAudioRuntimeInput {
  /** Explicit so this pure contract never probes the host operating system. */
  platform: string;
  descriptor?: unknown;
  installedArtifact?: unknown;
  /** The host pins the trusted descriptor signing key(s), never the descriptor. */
  trustedSigningKeys?: Readonly<Record<string, string | KeyObject>>;
}

export class CortexCallAudioRuntimeContractError extends Error {
  constructor(message: string, readonly code: CortexCallAudioRuntimeBlocker = 'cortex_call_audio_descriptor_invalid') {
    super(message);
    this.name = 'CortexCallAudioRuntimeContractError';
  }
}

function contractError(message: string, code: CortexCallAudioRuntimeBlocker = 'cortex_call_audio_descriptor_invalid'): never {
  throw new CortexCallAudioRuntimeContractError(message, code);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) contractError(`${label} must be an object.`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) contractError(`${label} must be a plain object.`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[], label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) contractError(`${label} contains an unsupported field.`);
  }
  for (const key of required) {
    if (!(key in value)) contractError(`${label} is missing ${key}.`);
  }
}

function boundedText(value: unknown, label: string, maximum: number, pattern: RegExp): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || !pattern.test(value)) {
    contractError(`${label} is invalid.`);
  }
  return value;
}

function requireExactDevice(value: unknown, expected: CortexCallAudioDeviceBinding, label: string): CortexCallAudioDeviceBinding {
  const item = record(value, label);
  exactKeys(item, ['name', 'uid', 'direction'], ['name', 'uid', 'direction'], label);
  if (
    item.name !== expected.name
    || item.uid !== expected.uid
    || item.direction !== expected.direction
  ) {
    const suppliedName = typeof item.name === 'string' ? item.name : '';
    const suppliedUid = typeof item.uid === 'string' ? item.uid : '';
    const forbidden = isForbiddenInheritedCallAudioDevice(suppliedName, suppliedUid);
    contractError(`${label} is not the canonical Cortex device.`, forbidden
      ? 'cortex_call_audio_forbidden_device'
      : 'cortex_call_audio_artifact_integrity_mismatch');
  }
  return { ...expected };
}

function parseDevices(value: unknown, label: string): CortexCallAudioDeviceSet {
  const item = record(value, label);
  exactKeys(
    item,
    ['aiVoice', 'phoneMic', 'callOutput', 'callCapture'],
    ['aiVoice', 'phoneMic', 'callOutput', 'callCapture'],
    label,
  );
  return {
    aiVoice: requireExactDevice(item.aiVoice, CORTEX_CALL_AUDIO_AI_VOICE, `${label}.aiVoice`),
    phoneMic: requireExactDevice(item.phoneMic, CORTEX_CALL_AUDIO_PHONE_MIC, `${label}.phoneMic`),
    callOutput: requireExactDevice(item.callOutput, CORTEX_CALL_AUDIO_CALL_OUTPUT, `${label}.callOutput`),
    callCapture: requireExactDevice(item.callCapture, CORTEX_CALL_AUDIO_CALL_CAPTURE, `${label}.callCapture`),
  };
}

function parseSignature(value: unknown): CortexCallAudioArtifactSignature {
  const item = record(value, 'artifact.signature');
  exactKeys(item, ['algorithm', 'keyId', 'value'], ['algorithm', 'keyId', 'value'], 'artifact.signature');
  if (item.algorithm !== 'ed25519') contractError('artifact.signature.algorithm is unsupported.');
  const keyId = boundedText(item.keyId, 'artifact.signature.keyId', 128, SAFE_ID);
  const signature = boundedText(item.value, 'artifact.signature.value', 128, BASE64URL);
  let bytes: Buffer;
  try {
    bytes = Buffer.from(signature, 'base64url');
  } catch {
    contractError('artifact.signature.value is invalid.');
  }
  if (bytes.length !== 64 || bytes.toString('base64url') !== signature) {
    contractError('artifact.signature.value is invalid.');
  }
  return { algorithm: 'ed25519', keyId, value: signature };
}

function parseArtifact(value: unknown): CortexCallAudioMacosArtifact {
  const item = record(value, 'artifact');
  exactKeys(item,
    ['artifactId', 'version', 'sha256', 'bundleIdentifier', 'teamIdentifier', 'signature'],
    ['artifactId', 'version', 'sha256', 'bundleIdentifier', 'teamIdentifier', 'signature'],
    'artifact');
  if (item.artifactId !== CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID) contractError('artifact.artifactId is invalid.');
  if (item.bundleIdentifier !== CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER) contractError('artifact.bundleIdentifier is invalid.');
  return {
    artifactId: CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
    version: boundedText(item.version, 'artifact.version', 128, VERSION),
    sha256: boundedText(item.sha256, 'artifact.sha256', 64, SHA256),
    bundleIdentifier: CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
    teamIdentifier: boundedText(item.teamIdentifier, 'artifact.teamIdentifier', 32, SAFE_TEAM_ID),
    signature: parseSignature(item.signature),
  };
}

/** Strictly parse an optional-artifact descriptor; this does not read disk or verify code signatures. */
export function validateCortexCallAudioRuntimeDescriptor(value: unknown): CortexCallAudioRuntimeDescriptor {
  const item = record(value, 'runtime descriptor');
  exactKeys(item, ['schemaVersion', 'runtimeId', 'platform', 'devices', 'artifact'],
    ['schemaVersion', 'runtimeId', 'platform', 'devices'], 'runtime descriptor');
  if (item.schemaVersion !== CORTEX_CALL_AUDIO_RUNTIME_SCHEMA_VERSION) contractError('runtime descriptor schema is unsupported.');
  if (item.runtimeId !== CORTEX_CALL_AUDIO_RUNTIME_ID) contractError('runtime descriptor identity is invalid.');
  if (item.platform !== 'darwin') contractError('runtime descriptor platform is invalid.');
  return {
    schemaVersion: CORTEX_CALL_AUDIO_RUNTIME_SCHEMA_VERSION,
    runtimeId: CORTEX_CALL_AUDIO_RUNTIME_ID,
    platform: 'darwin',
    devices: parseDevices(item.devices, 'runtime descriptor.devices'),
    ...(item.artifact === undefined ? {} : { artifact: parseArtifact(item.artifact) }),
  };
}

/**
 * Stable JSON payload covered by the descriptor's detached Ed25519 signature.
 * The key itself is supplied by Electron/package trust policy, never by the
 * untrusted descriptor.
 */
export function cortexCallAudioDescriptorSigningPayload(descriptor: CortexCallAudioRuntimeDescriptor): Buffer {
  if (!descriptor.artifact) contractError('A missing artifact has no signing payload.', 'cortex_call_audio_artifact_unavailable');
  const artifact = descriptor.artifact;
  return Buffer.from(JSON.stringify({
    schemaVersion: descriptor.schemaVersion,
    runtimeId: descriptor.runtimeId,
    platform: descriptor.platform,
    devices: descriptor.devices,
    artifact: {
      artifactId: artifact.artifactId,
      version: artifact.version,
      sha256: artifact.sha256,
      bundleIdentifier: artifact.bundleIdentifier,
      teamIdentifier: artifact.teamIdentifier,
    },
  }), 'utf8');
}

/**
 * Reject known third-party endpoints explicitly. The main readiness function
 * has no selector field at all; this helper protects future host code from
 * accidentally treating an installed BlackHole/WA endpoint as Cortex's one.
 */
export function isForbiddenInheritedCallAudioDevice(name: string, uid: string): boolean {
  const identity = `${name}\n${uid}`.toLowerCase();
  return /(?:^|[^a-z0-9])blackhole(?:[^a-z0-9]|$)|(?:^|[^a-z0-9])wa(?:\s|[-_]|$)|whatsapp|wa\s*(?:bot|agent)|com\.existentialaudio\.blackhole/i.test(identity);
}

function signatureTrusted(
  descriptor: CortexCallAudioRuntimeDescriptor,
  keys: Readonly<Record<string, string | KeyObject>> | undefined,
): boolean {
  const artifact = descriptor.artifact;
  if (!artifact || !keys) return false;
  const trustedKey = keys[artifact.signature.keyId];
  if (!trustedKey) return false;
  try {
    const publicKey = typeof trustedKey === 'string' ? createPublicKey(trustedKey) : trustedKey;
    return verify(null, cortexCallAudioDescriptorSigningPayload(descriptor), publicKey, Buffer.from(artifact.signature.value, 'base64url'));
  } catch {
    return false;
  }
}

function parseInstalledArtifactEvidence(value: unknown): CortexCallAudioInstalledArtifactEvidence {
  const item = record(value, 'installed artifact evidence');
  exactKeys(item,
    ['artifactId', 'version', 'sha256', 'bundleIdentifier', 'teamIdentifier', 'devices'],
    ['artifactId', 'version', 'sha256', 'bundleIdentifier', 'teamIdentifier', 'devices'],
    'installed artifact evidence');
  return {
    artifactId: boundedText(item.artifactId, 'installed artifact evidence.artifactId', 128, SAFE_ID),
    version: boundedText(item.version, 'installed artifact evidence.version', 128, VERSION),
    sha256: boundedText(item.sha256, 'installed artifact evidence.sha256', 64, SHA256),
    bundleIdentifier: boundedText(item.bundleIdentifier, 'installed artifact evidence.bundleIdentifier', 256, SAFE_ID),
    teamIdentifier: boundedText(item.teamIdentifier, 'installed artifact evidence.teamIdentifier', 32, SAFE_TEAM_ID),
    devices: parseDevices(item.devices, 'installed artifact evidence.devices'),
  };
}

/**
 * Pure, fail-closed readiness check for a future Electron installer/doctor.
 * It intentionally cannot create a driver, inspect macOS devices, open Phone,
 * select input/output, or start a realtime session.
 */
export function inspectCortexCallAudioRuntime(input: InspectCortexCallAudioRuntimeInput): CortexCallAudioRuntimeReadiness {
  if (input.platform !== 'darwin') {
    return { status: 'blocked', blocker: 'cortex_call_audio_unsupported_platform' };
  }
  if (input.descriptor === undefined) {
    return { status: 'blocked', blocker: 'cortex_call_audio_artifact_unavailable' };
  }

  let descriptor: CortexCallAudioRuntimeDescriptor;
  try {
    descriptor = validateCortexCallAudioRuntimeDescriptor(input.descriptor);
  } catch (error) {
    const blocker = error instanceof CortexCallAudioRuntimeContractError ? error.code : 'cortex_call_audio_descriptor_invalid';
    return { status: 'blocked', blocker };
  }
  if (!descriptor.artifact || input.installedArtifact === undefined) {
    return { status: 'blocked', blocker: 'cortex_call_audio_artifact_unavailable' };
  }
  if (!signatureTrusted(descriptor, input.trustedSigningKeys)) {
    return { status: 'blocked', blocker: 'cortex_call_audio_artifact_signature_untrusted' };
  }

  let installed: CortexCallAudioInstalledArtifactEvidence;
  try {
    installed = parseInstalledArtifactEvidence(input.installedArtifact);
  } catch (error) {
    const blocker = error instanceof CortexCallAudioRuntimeContractError ? error.code : 'cortex_call_audio_artifact_integrity_mismatch';
    return { status: 'blocked', blocker };
  }
  const artifact = descriptor.artifact;
  if (
    installed.artifactId !== artifact.artifactId
    || installed.version !== artifact.version
    || installed.sha256 !== artifact.sha256
    || installed.bundleIdentifier !== artifact.bundleIdentifier
    || installed.teamIdentifier !== artifact.teamIdentifier
  ) {
    return { status: 'blocked', blocker: 'cortex_call_audio_artifact_integrity_mismatch' };
  }
  return {
    status: 'ready',
    artifactId: CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
    devices: {
      aiVoice: { ...CORTEX_CALL_AUDIO_AI_VOICE },
      phoneMic: { ...CORTEX_CALL_AUDIO_PHONE_MIC },
      callOutput: { ...CORTEX_CALL_AUDIO_CALL_OUTPUT },
      callCapture: { ...CORTEX_CALL_AUDIO_CALL_CAPTURE },
    },
  };
}

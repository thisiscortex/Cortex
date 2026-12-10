import { createCipheriv, randomBytes } from 'node:crypto';

/**
 * A short-lived sealed target handoff for the Electron-main macOS adapter.
 *
 * It deliberately crosses the authenticated Next -> Electron host boundary as
 * an opaque value: the renderer, MCP child, campaign store, event log, and
 * host HTTP schema never receive the phone number or a URI. Electron decrypts
 * it only immediately before requesting the operating-system Phone handoff.
 */
export const MACOS_CONTINUITY_CAPABILITY_KEY_ENV = 'ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY';
export const MACOS_CONTINUITY_CAPABILITY_AAD = 'cortex.local-concierge.macos-continuity.v1';
export const MACOS_CONTINUITY_CAPABILITY_TTL_MS = 60_000;

const E164 = /^\+[1-9][0-9]{7,14}$/;
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const NONCE = /^[A-Za-z0-9_-]{20,128}$/;

export interface MacosContinuityOperationScope {
  operationId: string;
  campaignId: string;
  attemptId: string;
  candidateId: string;
}

export interface MacosContinuityCapabilityPayload extends MacosContinuityOperationScope {
  phone: string;
  expiresAt: string;
  nonce: string;
}

export class MacosContinuityCapabilityError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = 'MacosContinuityCapabilityError';
  }
}

function capabilityError(message: string, code = 'local_concierge_macos_handoff_unavailable'): never {
  throw new MacosContinuityCapabilityError(message, code);
}

function canonicalIso(value: string): boolean {
  if (typeof value !== 'string' || value.length > 40) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function requireScope(value: MacosContinuityOperationScope): MacosContinuityOperationScope {
  if (!value
    || !OPAQUE_ID.test(value.operationId)
    || !OPAQUE_ID.test(value.campaignId)
    || !OPAQUE_ID.test(value.attemptId)
    || !OPAQUE_ID.test(value.candidateId)) {
    return capabilityError('The macOS handoff operation is invalid.', 'local_concierge_macos_handoff_invalid');
  }
  return value;
}

/**
 * Decode the Electron/Next-only per-launch AES key. The key is not a feature
 * flag and must never be minted as a fallback in a web/server process: a
 * missing desktop launch context fails closed instead.
 */
export function macosContinuityCapabilityKeyFromEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): Buffer {
  const encoded = env[MACOS_CONTINUITY_CAPABILITY_KEY_ENV];
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) {
    return capabilityError('The macOS handoff capability is unavailable.');
  }
  let key: Buffer;
  try {
    key = Buffer.from(encoded, 'base64url');
  } catch {
    return capabilityError('The macOS handoff capability is unavailable.');
  }
  if (key.length !== 32 || key.toString('base64url') !== encoded) {
    return capabilityError('The macOS handoff capability is unavailable.');
  }
  return key;
}

/** Seal one exact E.164 target to one opaque native operation for at most a minute. */
export function mintMacosContinuityCapability(input: {
  key: Buffer;
  operation: MacosContinuityOperationScope;
  phone: string;
  now?: number;
  ttlMs?: number;
}): string {
  const operation = requireScope(input.operation);
  if (!Buffer.isBuffer(input.key) || input.key.length !== 32) {
    return capabilityError('The macOS handoff capability is unavailable.');
  }
  if (typeof input.phone !== 'string' || !E164.test(input.phone)) {
    return capabilityError('The macOS handoff target is invalid.', 'local_concierge_macos_handoff_invalid');
  }
  const now = Number.isFinite(input.now) ? Math.floor(input.now!) : Date.now();
  const ttlMs = Number.isSafeInteger(input.ttlMs)
    ? Math.max(1_000, Math.min(MACOS_CONTINUITY_CAPABILITY_TTL_MS, input.ttlMs!))
    : MACOS_CONTINUITY_CAPABILITY_TTL_MS;
  if (!Number.isSafeInteger(now) || now < 0 || now > 8.64e15) {
    return capabilityError('The macOS handoff clock is invalid.', 'local_concierge_macos_handoff_invalid');
  }
  const payload: MacosContinuityCapabilityPayload = {
    ...operation,
    phone: input.phone,
    expiresAt: new Date(now + ttlMs).toISOString(),
    nonce: randomBytes(24).toString('base64url'),
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', input.key, iv);
  cipher.setAAD(Buffer.from(MACOS_CONTINUITY_CAPABILITY_AAD, 'utf8'));
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${encrypted.toString('base64url')}.${tag.toString('base64url')}`;
}

/** Validate a payload shape in deterministic focused tests without exposing a decryptor to Next routes. */
export function isMacosContinuityCapabilityPayload(value: unknown): value is MacosContinuityCapabilityPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort();
  const expected = ['attemptId', 'campaignId', 'candidateId', 'expiresAt', 'nonce', 'operationId', 'phone'];
  return keys.length === expected.length
    && keys.every((key, index) => key === expected[index])
    && OPAQUE_ID.test(object.operationId as string)
    && OPAQUE_ID.test(object.campaignId as string)
    && OPAQUE_ID.test(object.attemptId as string)
    && OPAQUE_ID.test(object.candidateId as string)
    && typeof object.phone === 'string'
    && E164.test(object.phone)
    && typeof object.expiresAt === 'string'
    && canonicalIso(object.expiresAt)
    && typeof object.nonce === 'string'
    && NONCE.test(object.nonce);
}

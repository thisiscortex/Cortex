import crypto from 'node:crypto';

// Mirror of the Dopamine mobile app (src/dopamine/utils/w3iPairingCrypto.ts). The secret ships in
// both apps, so this obfuscates the QR (api key not readable by eye or a generic QR reader). It is
// not a security boundary: treat the decrypted key as a credential from this point on.
const PAIR_SHARED_SECRET_HEX =
  'a3b2617c8e80b949c02c5e949af6ec1587b30693834f49090071fb018890c708';

export const DOPAMINE_DEFAULT_WEBHOOK_URL = 'https://api.dopamineapp.com/v1/signal-community';

const URI_PROTOCOL = 'w3i-dopamine:';
const URI_VERSION = '2';
const MAX_URI_LENGTH = 2048;
const IV_BYTES = 16;
// HMAC-SHA256 truncated to 128 bits, as the mobile app does: a shorter QR is easier for a webcam to read.
const MAC_BYTES = 16;
const API_KEY_RE = /^[A-Za-z0-9._-]{8,256}$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const TRUSTED_WEBHOOK_HOST = 'api.dopamineapp.com';
const TRUSTED_WEBHOOK_SUFFIX = '.dopamineapp.com';
const MAX_LABEL_LENGTH = 64;

export type PairingErrorCode =
  | 'INVALID_FORMAT'
  | 'UNSUPPORTED_VERSION'
  | 'TAMPERED'
  | 'EXPIRED'
  | 'INVALID_KEY'
  | 'INVALID_NONCE'
  | 'UNTRUSTED_WEBHOOK';

export class PairingError extends Error {
  constructor(readonly code: PairingErrorCode, message: string) {
    super(message);
    this.name = 'PairingError';
  }
}

export interface PairingPayload {
  apiKey: string;
  nonce: string;
  expiresAt: number;
  webhookUrl: string;
  accountLabel?: string;
}

const secret = Buffer.from(PAIR_SHARED_SECRET_HEX, 'hex');
const deriveKey = (label: string) => crypto.createHmac('sha256', secret).update(label).digest();
const encKey = deriveKey('w3i-enc');
const macKey = deriveKey('w3i-mac');

export function isTrustedWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && !url.username
      && !url.password
      && (url.hostname === TRUSTED_WEBHOOK_HOST || url.hostname.endsWith(TRUSTED_WEBHOOK_SUFFIX));
  } catch {
    return false;
  }
}

// Returns the plaintext, or null when the payload is malformed or fails authentication.
export function decryptPairingPayload(data: string): string | null {
  const packed = Buffer.from(data, 'base64url');
  if (packed.length <= IV_BYTES + MAC_BYTES) return null;
  const iv = packed.subarray(0, IV_BYTES);
  const tag = packed.subarray(packed.length - MAC_BYTES);
  const cipherText = packed.subarray(IV_BYTES, packed.length - MAC_BYTES);
  const expected = crypto.createHmac('sha256', macKey).update(Buffer.concat([iv, cipherText])).digest().subarray(0, MAC_BYTES);
  if (!crypto.timingSafeEqual(tag, expected)) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
    return Buffer.concat([decipher.update(cipherText), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function encryptPairingPayload(plaintext: string, iv: Buffer = crypto.randomBytes(IV_BYTES)): string {
  const cipher = crypto.createCipheriv('aes-256-cbc', encKey, iv);
  const cipherText = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = crypto.createHmac('sha256', macKey).update(Buffer.concat([iv, cipherText])).digest().subarray(0, MAC_BYTES);
  return Buffer.concat([iv, cipherText, tag]).toString('base64url');
}

export function parsePairingUri(text: string, now: number = Date.now()): PairingPayload {
  const raw = text.trim();
  if (!raw || raw.length > MAX_URI_LENGTH) {
    throw new PairingError('INVALID_FORMAT', 'This is not a Dopamine pairing code.');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PairingError('INVALID_FORMAT', 'This is not a Dopamine pairing code.');
  }
  if (url.protocol !== URI_PROTOCOL || url.hostname !== 'pair') {
    throw new PairingError('INVALID_FORMAT', 'This is not a Dopamine pairing code.');
  }
  if (url.searchParams.get('v') !== URI_VERSION) {
    throw new PairingError('UNSUPPORTED_VERSION', 'Update Dopamine on your phone and the desktop app, then try again.');
  }
  const data = url.searchParams.get('d');
  const plaintext = data ? decryptPairingPayload(data) : null;
  if (!plaintext) {
    throw new PairingError('TAMPERED', 'This pairing code is damaged or was not made by Dopamine.');
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    throw new PairingError('TAMPERED', 'This pairing code is damaged or was not made by Dopamine.');
  }

  const { k, n, e, w, a } = body;
  if (typeof k !== 'string' || !API_KEY_RE.test(k)) {
    throw new PairingError('INVALID_KEY', 'This pairing code has an invalid key.');
  }
  if (typeof n !== 'string' || !NONCE_RE.test(n)) {
    throw new PairingError('INVALID_NONCE', 'This pairing code is invalid.');
  }
  if (typeof e !== 'number' || !Number.isFinite(e) || e <= now) {
    throw new PairingError('EXPIRED', 'This QR expired. Refresh it on your phone.');
  }
  const webhookUrl = w === undefined ? DOPAMINE_DEFAULT_WEBHOOK_URL : w;
  if (typeof webhookUrl !== 'string' || !isTrustedWebhookUrl(webhookUrl)) {
    throw new PairingError('UNTRUSTED_WEBHOOK', 'This pairing code points to an untrusted server.');
  }
  const accountLabel = typeof a === 'string' && a ? a.slice(0, MAX_LABEL_LENGTH) : undefined;
  return { apiKey: k, nonce: n, expiresAt: e, webhookUrl, accountLabel };
}

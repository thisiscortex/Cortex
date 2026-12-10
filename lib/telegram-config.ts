import fs from 'fs';
import path from 'path';
import { TELEGRAM_CREDENTIALS_FILE, TELEGRAM_SESSION_FILE } from './paths';

// Telegram refuses any MTProto connection without an application api_id /
// api_hash pair. Cortex deliberately does NOT ship one of its own: a shared
// pair would make every user's auto-reply depend on one credential that
// Telegram can rate-limit or revoke for the behaviour of strangers. Each owner
// registers their own application at https://my.telegram.org (API development
// tools) and pastes the pair here, so a restriction only ever affects them.
//
// Both values are secrets and live in a 0600 file outside settings.json, which
// is read by the renderer and copied into support archives. Nothing in this
// module returns api_hash to a caller — only whether one is configured.

export interface TelegramCredentials {
  apiId: number;
  apiHash: string;
}

/** What the renderer is allowed to see: presence, never the values. */
export interface TelegramCredentialsView {
  /** api_id is not secret on its own, and showing it lets the user confirm
   *  which application is linked without revealing the hash. */
  apiId: number | null;
  apiHashConfigured: boolean;
  configured: boolean;
  linked: boolean;
  storage: 'owner-only-local-file';
}

function writeSecret(file: string, contents: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, { mode: 0o600 });
  // writeFileSync only applies `mode` when it creates the file, so an existing
  // file keeps whatever permissions it already had. Re-assert them.
  try { fs.chmodSync(file, 0o600); } catch { /* best-effort on exotic filesystems */ }
}

export function loadTelegramCredentials(): TelegramCredentials | null {
  try {
    const raw = JSON.parse(fs.readFileSync(TELEGRAM_CREDENTIALS_FILE, 'utf8'));
    const apiId = Number(raw?.apiId);
    const apiHash = typeof raw?.apiHash === 'string' ? raw.apiHash.trim() : '';
    if (!Number.isInteger(apiId) || apiId <= 0 || !apiHash) return null;
    return { apiId, apiHash };
  } catch {
    return null;
  }
}

/** True once the account has completed a QR login and a session is stored. */
export function telegramLinked(): boolean {
  try {
    return fs.readFileSync(TELEGRAM_SESSION_FILE, 'utf8').trim().length > 0;
  } catch {
    return false;
  }
}

export function getTelegramCredentialsView(): TelegramCredentialsView {
  const credentials = loadTelegramCredentials();
  return {
    apiId: credentials?.apiId ?? null,
    apiHashConfigured: !!credentials?.apiHash,
    configured: !!credentials,
    linked: telegramLinked(),
    storage: 'owner-only-local-file',
  };
}

export class TelegramConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TelegramConfigError';
  }
}

/**
 * Save the owner's my.telegram.org credentials.
 *
 * An empty `apiHash` keeps the stored one, so the renderer can re-submit the
 * form (to correct an api_id, say) without holding the secret in browser state
 * or round-tripping it through a response body.
 */
export function saveTelegramCredentials(input: unknown): TelegramCredentialsView {
  const record = (input && typeof input === 'object') ? input as Record<string, unknown> : {};
  const current = loadTelegramCredentials();

  const apiId = Number(record.apiId);
  if (!Number.isInteger(apiId) || apiId <= 0) {
    throw new TelegramConfigError('api_id must be the positive integer shown on my.telegram.org.');
  }

  const supplied = typeof record.apiHash === 'string' ? record.apiHash.trim() : '';
  const apiHash = supplied || current?.apiHash || '';
  if (!apiHash) {
    throw new TelegramConfigError('api_hash is required the first time you connect Telegram.');
  }
  // my.telegram.org issues a 32-character lowercase hex hash. Rejecting an
  // obviously wrong value here beats a confusing MTProto error later.
  if (!/^[0-9a-f]{32}$/i.test(apiHash)) {
    throw new TelegramConfigError('api_hash must be the 32-character hex string shown on my.telegram.org.');
  }

  writeSecret(TELEGRAM_CREDENTIALS_FILE, JSON.stringify({ apiId, apiHash }, null, 2) + '\n');
  return getTelegramCredentialsView();
}

/**
 * Forget the stored login. The caller is responsible for stopping the sidecar
 * first; this only removes local state.
 *
 * `revokeCredentials` also drops the api_id/api_hash pair. Unlinking normally
 * keeps them, because the owner will usually re-link the same application.
 */
export function clearTelegramSession(options: { revokeCredentials?: boolean } = {}): void {
  try { fs.rmSync(TELEGRAM_SESSION_FILE, { force: true }); } catch { /* already gone */ }
  if (options.revokeCredentials) {
    try { fs.rmSync(TELEGRAM_CREDENTIALS_FILE, { force: true }); } catch { /* already gone */ }
  }
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteJson, readJson, removeFile } from './paths.mjs';
import { isSealedGoogleCloudCredential, openGoogleCloudCredential, sealGoogleCloudCredential } from './credential-vault.mjs';

export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
// Google expires refresh tokens of External apps in Testing after 7 days.
export const TESTING_TOKEN_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

const CLIENT_ID = /^\d{6,}-[a-z0-9]+\.apps\.googleusercontent\.com$/;
const CLIENT_SECRET = /^GOCSPX-[A-Za-z0-9_-]{8,}$/;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUDIENCES = ['external-testing', 'internal', 'external-production'];
const MAX_CLIENT_FILE_BYTES = 64 * 1024;

export class CredentialError extends Error {
  constructor(message, code = 'invalid_client') {
    super(message);
    this.code = code;
  }
}

function fail(message, code) {
  throw new CredentialError(message, code);
}

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  return EMAIL.test(email) ? email : '';
}

/** Reads a "Download JSON" client file. Only a Desktop ("installed") client
 * can use the loopback redirect this app listens on. */
function readClientFile(jsonPath) {
  if (typeof jsonPath !== 'string' || !path.isAbsolute(jsonPath)) fail('jsonPath must be an absolute path.');
  let real;
  try {
    real = fs.realpathSync(jsonPath);
  } catch {
    fail(`No file at ${jsonPath}.`, 'client_file_missing');
  }
  const roots = [os.homedir(), os.tmpdir()].map((root) => fs.realpathSync(root));
  if (!roots.some((root) => real.startsWith(root + path.sep))) fail('The client JSON must be inside your home or temporary folder.');
  const stat = fs.statSync(real);
  if (!stat.isFile() || stat.size > MAX_CLIENT_FILE_BYTES) fail('The client JSON is not a small regular file.');
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(real, 'utf8'));
  } catch {
    fail('The client file is not valid JSON.');
  }
  if (parsed?.web) fail('This is a Web application client. Create a Desktop app OAuth client instead.', 'wrong_client_type');
  if (!parsed?.installed) fail('The file is not a Google OAuth client download (no "installed" section).');
  return {
    clientId: parsed.installed.client_id,
    clientSecret: parsed.installed.client_secret,
    projectId: parsed.installed.project_id,
  };
}

/** Validates what `google_cloud_save_client` received; never echoes the secret. */
export function validateClientInput(input) {
  const source = input?.jsonPath !== undefined ? readClientFile(input.jsonPath) : input ?? {};
  const clientId = String(source.clientId ?? '').trim();
  const clientSecret = String(source.clientSecret ?? '').trim();
  const projectId = String(source.projectId ?? '').trim();
  const audience = String(input?.audience ?? 'external-testing');
  if (!CLIENT_ID.test(clientId)) fail('clientId must look like 123456789012-abc….apps.googleusercontent.com.');
  if (!CLIENT_SECRET.test(clientSecret)) fail('clientSecret must be the GOCSPX-… value shown when the client was created.');
  if (projectId && !PROJECT_ID.test(projectId)) fail('projectId is not a valid Google Cloud project ID.');
  if (!AUDIENCES.includes(audience)) fail(`audience must be one of ${AUDIENCES.join(', ')}.`);
  return { clientId, clientSecret, projectId: projectId || null, audience };
}

function credentialRecord(file, kind, validate) {
  const stored = readJson(file);
  if (stored === null && !fs.existsSync(file)) return null;
  const sealed = isSealedGoogleCloudCredential(stored);
  const value = sealed ? openGoogleCloudCredential(kind, stored) : stored;
  if (!validate(value)) fail('Secure local credentials could not be opened.', 'google_credentials_unreadable');
  // Replacing the original file only after sealing succeeds removes legacy
  // plaintext in place without deleting the only surviving record on error.
  if (!sealed) atomicWriteJson(file, sealGoogleCloudCredential(kind, value));
  return value;
}

export function saveClient(paths, client) {
  const previous = readClient(paths);
  atomicWriteJson(paths.client, sealGoogleCloudCredential('client', { type: 'installed', ...client, savedAt: new Date().toISOString() }));
  // Replacing the client or its secret invalidates the previous grant.
  if (previous && (previous.clientId !== client.clientId || previous.clientSecret !== client.clientSecret)) {
    clearGoogleCloudGrant(paths);
  }
}

export function readClient(paths) {
  return credentialRecord(paths.client, 'client', (client) =>
    !!client && CLIENT_ID.test(client.clientId ?? '') && CLIENT_SECRET.test(client.clientSecret ?? ''));
}

export function writeAdc(paths, { client, refreshToken, email, scopes }) {
  if (!refreshToken) fail('Google did not return a refresh token.', 'no_refresh_token');
  atomicWriteJson(paths.adc, sealGoogleCloudCredential('adc', {
    type: 'authorized_user',
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: refreshToken,
    ...(client.projectId ? { quota_project_id: client.projectId } : {}),
  }));
  const authorizedAt = new Date();
  atomicWriteJson(paths.meta, {
    email: email || null,
    scopes,
    audience: client.audience,
    clientId: client.clientId,
    projectId: client.projectId,
    authorizedAt: authorizedAt.toISOString(),
    expectedExpiry: client.audience === 'external-testing'
      ? new Date(authorizedAt.getTime() + TESTING_TOKEN_LIFETIME_MS).toISOString()
      : null,
  });
}

export function readAdc(paths) {
  const adc = credentialRecord(paths.adc, 'adc', (adc) => adc?.type === 'authorized_user' &&
    typeof adc.refresh_token === 'string' && adc.refresh_token.length > 0 &&
    CLIENT_ID.test(adc.client_id ?? '') && CLIENT_SECRET.test(adc.client_secret ?? ''));
  if (!adc) return null;
  const client = readClient(paths);
  // A crash during a client replacement must not restore an old grant.
  return client?.clientId === adc.client_id && client.clientSecret === adc.client_secret ? adc : null;
}

export function migrateGoogleCloudCredentials(paths) {
  readClient(paths);
  readAdc(paths);
}

export function hasGoogleCloudCredentialRecords(paths) {
  return fs.existsSync(paths.client) || fs.existsSync(paths.adc);
}

export function clearGoogleCloudGrant(paths) {
  return ['adc', 'meta'].filter((key) => removeFile(paths[key]));
}

/** Decodes an id_token that came straight from Google's token endpoint over
 * TLS; its signature is not re-verified because it never crossed a third party. */
export function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return payload.email_verified === false ? '' : normalizeEmail(payload.email);
  } catch {
    return '';
  }
}

/** Exchanges the stored refresh token once, to learn whether it still works. */
export async function exchangeRefresh(paths, fetchImpl = fetch) {
  const adc = readAdc(paths);
  if (!adc) return { ok: false, error: 'not_configured' };
  let response;
  try {
    response = await fetchImpl(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: adc.client_id,
        client_secret: adc.client_secret,
        refresh_token: adc.refresh_token,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: 'network_error' };
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok && typeof body.access_token === 'string' && body.access_token) {
    return { ok: true, token: body.access_token, expiresIn: Number(body.expires_in) || 0 };
  }
  if (body.error === 'invalid_grant') return { ok: false, error: 'reauthorization_required' };
  if (body.error === 'invalid_client' || body.error === 'unauthorized_client') return { ok: false, error: 'client_rejected' };
  return { ok: false, error: 'token_endpoint_error' };
}

export async function probeRefresh(paths, fetchImpl = fetch) {
  const result = await exchangeRefresh(paths, fetchImpl);
  return result.ok ? { ok: true } : result;
}

export function resetCredentials(paths) {
  return ['client', 'adc', 'meta'].filter((key) => removeFile(paths[key]));
}

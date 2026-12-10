import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE,
  SWEET_WALLET_DASHBOARD_AUTH_SESSION_FILE,
  SWEET_WALLET_DASHBOARD_DEVICE_ID_FILE,
} from '@/lib/paths';
import { writePrivateStateFile } from '@/lib/private-state';
import {
  DEFAULT_SWEET_GRAPHQL_ENDPOINT,
  clearSweetWalletDashboardSession,
  loadSweetWalletDashboardSession,
  normalizeSweetWalletApp,
  SELECTABLE_SWEET_WALLET_APPS,
  redactSweetWalletDashboardConfig,
  saveSweetWalletDashboardSession,
  type SweetWalletApp,
} from '@/lib/sweet-wallet-dashboard/config';
import { verifySweetRelayIdentity } from '@/lib/sweet-wallet-dashboard/client';
import { SWEET_AUTH_PROVIDERS, SWEET_AUTH_LAUNCH_REFRESH_MS, type SweetAuthProvider, type SweetWalletDashboardAuthStatus } from './auth-types';
export type { SweetWalletDashboardAuthStatus } from './auth-types';

const AUTH_SESSION_TTL_MS = 10 * 60 * 1_000;
const AUTH_RESULT_TTL_MS = 10 * 60 * 1_000;
const RELAY_CONFIG = {
  google: { path: '/auth/cortex/google', env: 'CORTEX_SWEET_GOOGLE_RELAY_URL' },
  apple: { path: '/auth/cortex/apple', env: 'CORTEX_SWEET_APPLE_RELAY_URL' },
} as const;

type AuthSession = {
  schemaVersion: 1;
  app: SweetWalletApp;
  phase: 'launch' | 'oauth' | 'verifying';
  attemptId: string;
  ticket?: string;
  appleTicket?: string;
  provider?: SweetAuthProvider;
  state?: string;
  nonce?: string;
  privateKey?: string;
  callbackUri: string;
  expiresAt: string;
};

type AuthResult = {
  schemaVersion: 1;
  app: SweetWalletApp;
  state: 'signed_in' | 'cancelled' | 'provider_denied' | 'exchange_error';
  message: string;
  updatedAt: string;
};

function readPrivateJson<T>(filePath: string, maxBytes: number): T | null {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function relayUrl(provider: SweetAuthProvider): string {
  const config = RELAY_CONFIG[provider];
  const value = (process.env[config.env] || new URL(config.path, DEFAULT_SWEET_GRAPHQL_ENDPOINT).toString()).trim();
  try {
    const parsed = new URL(value);
    const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname);
    if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))
      || parsed.username || parsed.password || parsed.search || parsed.hash
      || parsed.pathname !== config.path) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function base64Url(value: Buffer): string {
  return value.toString('base64url');
}

function randomToken(bytes = 32): string {
  return base64Url(crypto.randomBytes(bytes));
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function loopbackCallbackUri(origin: string, provider: SweetAuthProvider = 'google'): string {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error('Sweet sign-in requires a valid local Cortex origin.');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'http:' || !loopback || parsed.username || parsed.password) {
    throw new Error('Sweet sign-in requires Cortex on an HTTP loopback origin.');
  }
  const port = parsed.port ? Number(parsed.port) : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Sweet sign-in received an invalid Cortex port.');
  const authority = port === 80 ? '127.0.0.1' : `127.0.0.1:${port}`;
  return `http://${authority}/api/appstore/sweet-wallet-dashboard/auth/callback/${provider}`;
}

function loadAuthSession(): AuthSession | null {
  const session = readPrivateJson<AuthSession>(SWEET_WALLET_DASHBOARD_AUTH_SESSION_FILE, 16_384);
  if (!session || session.schemaVersion !== 1 || !['launch', 'oauth', 'verifying'].includes(session.phase)) return null;
  if (session.provider !== undefined && !Object.hasOwn(SWEET_AUTH_PROVIDERS, session.provider)) return null;
  if (!session.callbackUri || !Number.isFinite(Date.parse(session.expiresAt))) return null;
  if (Date.parse(session.expiresAt) <= Date.now()) {
    fs.rmSync(SWEET_WALLET_DASHBOARD_AUTH_SESSION_FILE, { force: true });
    if (session.phase !== 'launch') {
      try {
        writeAuthResult(normalizeSweetWalletApp(session.app, 'sweet'), 'cancelled', `${SWEET_AUTH_PROVIDERS[session.provider || 'google'].label} sign-in expired. Please try again.`);
      } catch { /* discard invalid legacy state */ }
    }
    return null;
  }
  try {
    if (!session.attemptId) {
      session.attemptId = randomToken();
      writeAuthSession(session);
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(session.attemptId)) return null;
    return { ...session, app: normalizeSweetWalletApp(session.app, 'sweet') };
  } catch {
    return null;
  }
}

function loadAuthResult(): AuthResult | null {
  const result = readPrivateJson<AuthResult>(SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE, 16_384);
  if (!result || result.schemaVersion !== 1 || !Number.isFinite(Date.parse(result.updatedAt))) return null;
  if (Date.parse(result.updatedAt) + AUTH_RESULT_TTL_MS <= Date.now()) {
    fs.rmSync(SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE, { force: true });
    return null;
  }
  try {
    return { ...result, app: normalizeSweetWalletApp(result.app, 'sweet') };
  } catch {
    return null;
  }
}

function writeAuthSession(session: AuthSession): void {
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_AUTH_SESSION_FILE, `${JSON.stringify(session)}\n`);
}

function writeAuthResult(app: SweetWalletApp, state: AuthResult['state'], message: string): void {
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE, `${JSON.stringify({
    schemaVersion: 1,
    app,
    state,
    message: message.slice(0, 500),
    updatedAt: new Date().toISOString(),
  } satisfies AuthResult)}\n`);
}

function clearAuthSession(): void {
  fs.rmSync(SWEET_WALLET_DASHBOARD_AUTH_SESSION_FILE, { force: true });
}

function deviceId(): string {
  try {
    const value = fs.readFileSync(SWEET_WALLET_DASHBOARD_DEVICE_ID_FILE, 'utf8').trim();
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)) return value;
  } catch {
    // Mint below.
  }
  const value = crypto.randomUUID();
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_DEVICE_ID_FILE, `${value}\n`);
  return value;
}

function issueLaunchSession(origin: string, app: SweetWalletApp): AuthSession {
  const session: AuthSession = {
    schemaVersion: 1,
    app,
    phase: 'launch',
    attemptId: randomToken(),
    ticket: randomToken(),
    appleTicket: app === 'sweet' ? randomToken() : undefined,
    callbackUri: loopbackCallbackUri(origin),
    expiresAt: new Date(Date.now() + AUTH_SESSION_TTL_MS).toISOString(),
  };
  writeAuthSession(session);
  return session;
}

export function sweetWalletDashboardAuthStatus(origin: string, requestedApp?: unknown): SweetWalletDashboardAuthStatus {
  const dashboardSession = loadSweetWalletDashboardSession();
  const signedIn = !!dashboardSession?.accessToken;
  let session = loadAuthSession();
  const app = dashboardSession?.app || normalizeSweetWalletApp(requestedApp, session?.app || 'sweet');
  if (!dashboardSession && !SELECTABLE_SWEET_WALLET_APPS.includes(app)) {
    throw new Error('Choose a supported Web3Intelligence Earning Dashboard app.');
  }
  const googleRelay = relayUrl('google');
  const appleRelay = relayUrl('apple');
  const storedResult = loadAuthResult();
  const result = storedResult?.app === app ? storedResult : null;
  const googleReason = googleRelay ? null : 'Google sign-in needs a valid Sweet-owned HTTPS relay URL.';
  const appleReason = app !== 'sweet'
    ? 'Choose the Sweet tab to sign in with Apple. You can switch apps after signing in.'
    : appleRelay ? null : 'Apple sign-in needs a valid Sweet-owned HTTPS relay URL.';
  if (!signedIn && (googleRelay || !appleReason) && (!session || session.app !== app
    || (session.phase === 'launch' && (Date.parse(session.expiresAt) <= Date.now() + SWEET_AUTH_LAUNCH_REFRESH_MS
      || (!appleReason && !session.appleTicket))))) session = issueLaunchSession(origin, app);
  const waiting = session?.phase === 'oauth' || session?.phase === 'verifying';
  const startPath = !signedIn && googleRelay && session?.phase === 'launch' && session.ticket
    ? `/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=${encodeURIComponent(session.ticket)}`
    : null;
  const appleStartPath = !signedIn && !appleReason && session?.phase === 'launch' && session.appleTicket
    ? `/api/appstore/sweet-wallet-dashboard/auth/start/apple?ticket=${encodeURIComponent(session.appleTicket)}`
    : null;
  return {
    app,
    state: signedIn ? 'signed_in' : waiting ? 'waiting_for_browser' : result?.state || 'signed_out',
    signedIn,
    message: signedIn ? null : result?.message || null,
    pendingProvider: !signedIn && waiting ? session?.provider || 'google' : null,
    launchExpiresAt: !signedIn && session?.phase === 'launch' ? session.expiresAt : null,
    attemptId: !signedIn ? session?.attemptId || null : null,
    attemptExpiresAt: !signedIn ? session?.expiresAt || null : null,
    pendingPhase: !signedIn && waiting ? session?.phase === 'verifying' ? 'verifying' : 'browser' : null,
    providers: {
      google: { available: !!googleRelay && !!startPath, startPath, reason: googleReason },
      apple: {
        available: !!appleStartPath,
        startPath: appleStartPath,
        reason: appleReason,
      },
    },
  };
}

export function beginSweetWalletGoogleSignIn(ticket: string): string {
  return beginSweetWalletSignIn('google', ticket);
}

export function beginSweetWalletAppleSignIn(ticket: string): string {
  return beginSweetWalletSignIn('apple', ticket);
}

export function beginSweetWalletSignIn(provider: SweetAuthProvider, ticket: string): string {
  const url = relayUrl(provider);
  if (!url) throw new Error(`Sweet ${SWEET_AUTH_PROVIDERS[provider].label} relay is not configured.`);
  const launch = loadAuthSession();
  const providerTicket = provider === 'apple' ? launch?.appleTicket : launch?.ticket;
  if (!launch || launch.phase !== 'launch' || !providerTicket || !safeEqual(providerTicket, ticket)) {
    throw new Error('This Sweet sign-in link is invalid or expired. Return to Web3Intelligence Earning Dashboard and press Continue again.');
  }
  if (!SELECTABLE_SWEET_WALLET_APPS.includes(launch.app)) {
    throw new Error('Choose a supported Web3Intelligence Earning Dashboard app.');
  }
  if (provider === 'apple' && launch.app !== 'sweet') throw new Error('Apple sign-in currently starts from the Sweet tab.');
  const callbackUri = loopbackCallbackUri(new URL(launch.callbackUri).origin, provider);
  const state = randomToken();
  const nonce = randomToken();
  const keys = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { format: 'der', type: 'spki' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  });
  writeAuthSession({
    schemaVersion: 1,
    app: launch.app,
    phase: 'oauth',
    attemptId: launch.attemptId,
    provider,
    state,
    nonce,
    privateKey: keys.privateKey,
    callbackUri,
    expiresAt: new Date(Date.now() + AUTH_SESSION_TTL_MS).toISOString(),
  });
  fs.rmSync(SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE, { force: true });
  const relay = new URL(url);
  const callbackPort = new URL(launch.callbackUri).port || '80';
  relay.searchParams.set('callback_port', callbackPort);
  relay.searchParams.set('state', state);
  relay.searchParams.set('nonce', nonce);
  relay.searchParams.set('public_key', keys.publicKey.toString('base64url'));
  relay.searchParams.set('device_id', deviceId());
  relay.searchParams.set('app', launch.app);
  return relay.toString();
}

function base64UrlBuffer(value: unknown, minBytes: number, maxBytes: number, label: string): Buffer {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length > maxBytes * 2) {
    throw new Error(`Sweet relay ${label} is invalid.`);
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.length < minBytes || decoded.length > maxBytes || decoded.toString('base64url') !== value) {
    throw new Error(`Sweet relay ${label} is invalid.`);
  }
  return decoded;
}

function decryptSweetRelay(relay: string, session: AuthSession): { accessToken: string; refreshToken: string } {
  if (!session.privateKey || relay.length > 65_536) throw new Error('Sweet relay session is incomplete.');
  const envelopeBytes = base64UrlBuffer(relay, 64, 48_000, 'envelope');
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(envelopeBytes.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('Sweet relay envelope is unreadable.');
  }
  if (envelope.schemaVersion !== 1 || envelope.algorithm !== 'RSA-OAEP-256+A256GCM') {
    throw new Error('Sweet relay envelope version is unsupported.');
  }
  const wrappedKey = base64UrlBuffer(envelope.wrappedKey, 256, 512, 'wrapped key');
  const iv = base64UrlBuffer(envelope.iv, 12, 12, 'initialization vector');
  const tag = base64UrlBuffer(envelope.tag, 16, 16, 'authentication tag');
  const ciphertext = base64UrlBuffer(envelope.ciphertext, 32, 32_768, 'ciphertext');
  let plaintext: Buffer;
  try {
    const key = crypto.privateDecrypt({
      key: session.privateKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    }, wrappedKey);
    if (key.length !== 32) throw new Error('invalid key');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Sweet relay envelope could not be authenticated.');
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(plaintext.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('Sweet relay session is unreadable.');
  }
  const issuedAt = Number(payload.issuedAt);
  const expiresAt = Number(payload.expiresAt);
  const now = Date.now();
  if (payload.schemaVersion !== 1 || typeof payload.state !== 'string' || !session.state
    || !safeEqual(payload.state, session.state) || !Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)
    || expiresAt <= now - 5 * 60_000 || issuedAt > now + 5 * 60_000 || expiresAt <= issuedAt
    || expiresAt - issuedAt > 3 * 60_000) {
    throw new Error('Sweet relay session is expired or does not match this sign-in.');
  }
  const accessToken = typeof payload.accessToken === 'string' ? payload.accessToken.trim() : '';
  const refreshToken = typeof payload.refreshToken === 'string' ? payload.refreshToken.trim() : '';
  if (!accessToken || !refreshToken || accessToken.length > 16_384 || refreshToken.length > 16_384) {
    throw new Error('Sweet relay did not return a valid session.');
  }
  return { accessToken, refreshToken };
}

type SweetRelayCallback = {
  relay?: string | null;
  state?: string | null;
  error?: string | null;
};

export async function completeSweetWalletGoogleSignIn(input: SweetRelayCallback): Promise<void> {
  return completeSweetWalletSignIn('google', input);
}

export async function completeSweetWalletAppleSignIn(input: SweetRelayCallback): Promise<void> {
  return completeSweetWalletSignIn('apple', input);
}

export async function completeSweetWalletSignIn(provider: SweetAuthProvider, input: SweetRelayCallback): Promise<void> {
  const session = loadAuthSession();
  const label = SWEET_AUTH_PROVIDERS[provider].label;
  // Records written before provider support belong only to Google.
  if (!session || session.phase !== 'oauth' || (session.provider || 'google') !== provider
    || (provider === 'apple' && session.app !== 'sweet')
    || !session.state || !input.state || !safeEqual(session.state, input.state)) {
    throw new Error('Sweet sign-in callback state did not match. Return to W3I and try again.');
  }
  // Changing phase consumes callback authority while retaining only the
  // attempt-bound cancellation capability during asynchronous verification.
  writeAuthSession({ ...session, phase: 'verifying', privateKey: undefined });
  if (input.error) {
    clearAuthSession();
    const state = input.error === 'access_denied' ? 'cancelled' : input.error === 'exchange_error' ? 'exchange_error' : 'provider_denied';
    const message = input.error === 'access_denied' ? `${label} sign-in was cancelled.`
      : provider === 'apple' && input.error === 'hidden_email_not_supported'
        ? 'Apple marked the email shared with Sweet as private (Hide My Email). This may be a saved choice from an earlier sign-in. Check Apple Account > Sign in with Apple > Sweet, or use Google.'
        : input.error === 'exchange_error' ? `Sweet could not complete ${label} sign-in. Please try again.`
          : `Sweet could not authorize ${label} sign-in. Please try again.`;
    writeAuthResult(session.app, state, message);
    throw new Error(message);
  }
  if (!input.relay) {
    clearAuthSession();
    const message = `Sweet ${label} relay did not return a session.`;
    writeAuthResult(session.app, 'exchange_error', message);
    throw new Error(message);
  }
  try {
    const tokens = decryptSweetRelay(input.relay, session);
    await verifySweetRelayIdentity(tokens, session.app);
    const current = loadAuthSession();
    if (current?.attemptId !== session.attemptId || current.phase !== 'verifying') {
      throw new Error('This sign-in was cancelled or replaced. Start again from Sweet Wallet Dashboard.');
    }
    saveSweetWalletDashboardSession({ ...tokens, app: session.app });
    clearAuthSession();
    writeAuthResult(session.app, 'signed_in', `Signed in to Sweet with ${label}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not complete Sweet sign-in.';
    const current = loadAuthSession();
    if (current?.attemptId === session.attemptId && current.phase === 'verifying') {
      clearAuthSession();
      writeAuthResult(session.app, 'exchange_error', message);
    }
    throw error;
  }
}

export function cancelSweetWalletSignIn(attemptId: string): boolean {
  const session = loadAuthSession();
  if (!session || !safeEqual(session.attemptId, attemptId)) return false;
  clearAuthSession();
  const label = session.provider ? SWEET_AUTH_PROVIDERS[session.provider].label : 'Sweet';
  writeAuthResult(session.app, 'cancelled', `${label} sign-in was cancelled. You can try again.`);
  // A completed Sweet session is deliberately not removed by cancellation.
  return true;
}

export function signOutSweetWalletDashboard(): ReturnType<typeof redactSweetWalletDashboardConfig> {
  clearSweetWalletDashboardSession();
  clearAuthSession();
  fs.rmSync(SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE, { force: true });
  return redactSweetWalletDashboardConfig();
}

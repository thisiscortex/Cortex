import {
  createLocalGoogleCloud,
  GOOGLE_ACCOUNT_SCOPES,
  restoreLocalGmailAccess,
  revokeLocalGoogleGrant,
} from '@/lib/google-account/google-cloud-host';
import { isTrustedLoopbackIntentRequest, readBoundedJsonObject } from '@/lib/meta-model-api/request-security';
import { resolveScopes } from '../../../scripts/google-cloud-mcp/scopes.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const scopeGroups = {
  gmail: ['gmail.modify', 'gmail.compose'],
  drive: ['drive'],
  sheets: ['sheets'],
  docs: ['docs'],
  calendar: ['calendar'],
} as const;
const services = Object.keys(scopeGroups) as Array<keyof typeof scopeGroups>;
const scopeUrls = Object.fromEntries(services.map(service => [
  service, resolveScopes([...scopeGroups[service]]).scopes.map((entry: { scope: string }) => entry.scope),
])) as Record<keyof typeof scopeGroups, string[]>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUS_CACHE_CONNECTED_MS = 30_000;
const STATUS_CACHE_IDLE_MS = 5_000;
const STATUS_CACHE_PENDING_MS = 1_000;

type GoogleStatus = {
  client?: { audience?: string } | null;
  account?: string | null;
  authorizationWorks?: boolean | null;
  authorized?: boolean;
  grantedScopes?: string[];
  expectedExpiry?: string | null;
  authorization?: { status?: string; error?: { code?: string }; expiresAt?: string } | null;
};

const host = globalThis as typeof globalThis & {
  __cortexGoogleAccount?: {
    queue: Promise<unknown>;
    pending?: { url: string; expiresAt: number };
    status?: { promise: Promise<GoogleStatus>; expiresAt: number };
  };
};
const connection = host.__cortexGoogleAccount ??= { queue: Promise.resolve() };

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

function trusted(request: Request) {
  return isTrustedLoopbackIntentRequest(request, 'x-cortex-google-account', '1');
}

function serialized<T>(run: () => Promise<T>): Promise<T> {
  const operation = connection.queue.then(run);
  connection.queue = operation.catch(() => {});
  return operation;
}

async function getGoogleStatus(force = false, verify = false): Promise<GoogleStatus> {
  if (!force && connection.status && connection.status.expiresAt > Date.now()) return connection.status.promise;
  const promise = createLocalGoogleCloud().then(async ({ cloud }) => {
    if (!verify) return await cloud.status(false) as GoogleStatus;
    const result = await cloud.call('google_cloud_status', {});
    if ('isError' in result && result.isError) throw new Error('google_status_unavailable');
    return result.json as GoogleStatus;
  });
  connection.status = { promise, expiresAt: Date.now() + STATUS_CACHE_IDLE_MS };
  try {
    const status = await promise;
    if (connection.status?.promise === promise) {
      const ttl = status.authorization?.status === 'waiting'
        ? STATUS_CACHE_PENDING_MS
        : status.authorizationWorks ? STATUS_CACHE_CONNECTED_MS : STATUS_CACHE_IDLE_MS;
      connection.status.expiresAt = Date.now() + ttl;
    }
    return status;
  }
  catch (error) {
    if (connection.status?.promise === promise) connection.status = undefined;
    throw error;
  }
}

function missingServices(status: GoogleStatus) {
  const granted = new Set(status.grantedScopes ?? []);
  return services.filter(service => !scopeUrls[service].every(scope => granted.has(scope)));
}

function publicStatus(status: GoogleStatus) {
  const missing = missingServices(status);
  const account = typeof status.account === 'string' && status.account.length <= 320 && EMAIL.test(status.account)
    ? status.account : null;
  if (status.authorization?.status === 'waiting') return { state: 'action-required', action: 'consent', account, missing };
  // A personal app left in Testing (Google locks Publish for many personal
  // apps) is connected too; its 7-day grant shows up later as not working,
  // and "Connect" then goes straight to the consent screen again.
  if (status.authorizationWorks && account) {
    return { state: 'connected', account, missing };
  }
  if (connection.pending && ['failed', 'expired', 'cancelled'].includes(status.authorization?.status ?? '')) {
    connection.pending = undefined;
    return { state: 'error', account, missing, error: 'google_consent_incomplete' };
  }
  return { state: 'disconnected', account, missing };
}

function googleConsentUrl(value: unknown): string {
  try {
    if (typeof value !== 'string' || value.length > 8192) return '';
    const url = new URL(value);
    return url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth'
      && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export async function GET(request: Request) {
  if (!trusted(request)) return json({ error: 'forbidden' }, 403);
  try {
    const status = await getGoogleStatus();
    const result = publicStatus(status);
    if (result.state === 'connected' && result.missing.length === 0 && connection.pending) {
      await restoreLocalGmailAccess();
      connection.pending = undefined;
    }
    return json(result);
  } catch {
    return json({ state: 'error', account: null, missing: services, error: 'google_status_unavailable' });
  }
}

export async function POST(request: Request) {
  if (!trusted(request)) return json({ error: 'forbidden' }, 403);
  try {
    const input = await readBoundedJsonObject(request, 1024, 'Google account');
    if (input.action === 'disconnect') return await serialized(async () => {
      await revokeLocalGoogleGrant();
      connection.pending = undefined;
      connection.status = undefined;
      return json({ state: 'disconnected', account: null, missing: services });
    });
    if (input.action !== 'connect') return json({ error: 'invalid_action' }, 400);
    return await serialized(async () => {
      let status = await getGoogleStatus(true, true);
      const missing = missingServices(status);
      const waiting = status.authorization?.status === 'waiting';
      if (waiting && connection.pending && connection.pending.expiresAt > Date.now()) {
        return json({ state: 'action-required', action: 'consent', account: status.account ?? null, missing,
          url: connection.pending.url });
      }
      // A consent someone else started (the agent tool) left no link here, so a
      // new one replaces it below; only the newest link can complete.
      const current = publicStatus(status);
      if (current.state === 'connected' && missing.length === 0) {
        await restoreLocalGmailAccess();
        return json(current);
      }
      // A saved client (Production, Internal or Testing) only needs consent;
      // the setup wizard runs when there is no client yet, or when a newly
      // requested service may still need its API enabled.
      if (!status.client || (missing.length > 0 && input.setupComplete !== true)) {
        return json({ state: 'preparing', needsSetup: true, account: current.account, missing });
      }
      const expectedEmail = typeof input.account === 'string' && input.account.length <= 320 && EMAIL.test(input.account)
        ? input.account : current.account;
      const { cloud } = await createLocalGoogleCloud();
      const result = await cloud.call('google_cloud_authorize', {
        scopes: [...GOOGLE_ACCOUNT_SCOPES],
        ...(expectedEmail ? { expectedEmail } : {}),
      });
      const url = googleConsentUrl(result.json?.authUrl);
      if (!url) return json({ state: 'error', error: 'google_consent_unavailable', account: current.account, missing }, 502);
      connection.pending = { url, expiresAt: Date.now() + 9 * 60_000 };
      connection.status = undefined;
      return json({ state: 'action-required', action: 'consent', account: current.account, missing, url });
    });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    return json({ state: 'error', error: code === 'google_revoke_failed' ? code : 'google_connection_unavailable' }, 502);
  }
}

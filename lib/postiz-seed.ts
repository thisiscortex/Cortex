import { appendInstallLog } from './install-log';
import { POSTIZ_PRODUCT_ID } from './appstore';
import { postizOpenUrl } from './postiz-config';
import { waitForPostiz } from './postiz-ready';

// First-run admin for the self-hosted Postiz stack.
//
// Postiz ships no default account: whoever registers first becomes the
// organization SUPERADMIN, so a fresh install otherwise lands the user on a
// registration screen. Cortex seeds that first account by calling Postiz's own
// POST /api/auth/register — never by writing to Postgres — so password hashing,
// organization creation and the `Organization.apiKey` that the MCP bridge reads
// (postizOrgApiKey in postiz-config.ts) all stay Postiz's business and keep
// working across image bumps.
//
// The seed is derived from live state rather than a marker file: registering an
// existing email returns 400 "Email already exists", which is a success for our
// purposes. That makes the call idempotent and self-healing — if the Postgres
// volume is ever wiped, the next install or Open re-creates the account.
//
// These are convenience credentials for a stack that binds to localhost only.
// Override them (before the first install, or before wiping the volume) with
// CORTEX_POSTIZ_ADMIN_EMAIL / CORTEX_POSTIZ_ADMIN_PASSWORD, and change the
// password from the Postiz UI if the machine is shared.
const DEFAULT_ADMIN_EMAIL = 'admin@gmail.com';
const DEFAULT_ADMIN_PASSWORD = '123456';
const DEFAULT_ADMIN_COMPANY = 'Cortex';

// Postiz enforces 3..64 chars on the password and 3..128 on the company name
// (CreateOrgUserDto); anything outside that is rejected before a user is made.
const PASSWORD_MIN = 3;
const PASSWORD_MAX = 64;

const REGISTER_TIMEOUT_MS = 15_000;

export interface PostizAdminCredentials {
  email: string;
  password: string;
  company: string;
}

export type PostizSeedOutcome = 'created' | 'existing' | 'not-ready' | 'failed';

export interface PostizSeedResult {
  outcome: PostizSeedOutcome;
  email: string;
  error?: string;
  /** Session token from a fresh registration, when Postiz handed one back. */
  jwt?: string;
}

declare global {
  // Deduplicate the install-path and Open-path seeds across Next.js hot reloads.
  // eslint-disable-next-line no-var
  var __postizSeedAdmin: Promise<PostizSeedResult> | undefined;
}

function envValue(name: string): string {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

/** The account Cortex seeds, after environment overrides. */
export function postizAdminCredentials(): PostizAdminCredentials {
  const password = envValue('CORTEX_POSTIZ_ADMIN_PASSWORD') || DEFAULT_ADMIN_PASSWORD;
  return {
    email: (envValue('CORTEX_POSTIZ_ADMIN_EMAIL') || DEFAULT_ADMIN_EMAIL).toLowerCase(),
    password: password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX
      ? password
      : DEFAULT_ADMIN_PASSWORD,
    company: envValue('CORTEX_POSTIZ_ADMIN_COMPANY') || DEFAULT_ADMIN_COMPANY,
  };
}

/**
 * Postiz signs a caller in by setting an `auth` cookie on its register/login
 * responses. Server-side fetch keeps cookies out of any browser jar, so the JWT
 * is pulled off the header and handed to whoever needs it.
 */
function authCookieFrom(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const raw = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [response.headers.get('set-cookie') || ''];
  for (const entry of raw) {
    const match = /(?:^|,\s*)auth=([^;,]+)/.exec(entry || '');
    if (match?.[1]) return decodeURIComponent(match[1]).trim();
  }
  return '';
}

/**
 * Log the seeded admin in and return its session token, or '' when the account
 * is gone or its password was changed in the Postiz UI. Callers treat an empty
 * string as "leave the browser at the sign-in screen".
 */
export async function postizAdminJwt(): Promise<string> {
  const admin = postizAdminCredentials();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REGISTER_TIMEOUT_MS);
  try {
    const response = await fetch(`${postizOpenUrl()}/api/auth/login`, {
      method: 'POST',
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: admin.email,
        password: admin.password,
        provider: 'LOCAL',
      }),
    });
    if (response.status < 200 || response.status >= 300) {
      const detail = (await response.text().catch(() => '')).trim();
      appendInstallLog(POSTIZ_PRODUCT_ID, 'seed', `could not sign in as ${admin.email}: ${detail || `HTTP ${response.status}`}`);
      return '';
    }
    return authCookieFrom(response);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : 'unknown error';
    appendInstallLog(POSTIZ_PRODUCT_ID, 'seed', `could not sign in as ${admin.email}: ${detail}`);
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function register(baseUrl: string, admin: PostizAdminCredentials): Promise<PostizSeedResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REGISTER_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: admin.email,
        password: admin.password,
        company: admin.company,
        provider: 'LOCAL',
      }),
    });

    if (response.status >= 200 && response.status < 300) {
      return { outcome: 'created', email: admin.email, jwt: authCookieFrom(response) };
    }

    // Postiz reports every registration failure as a 400 with a plain-text
    // message; the only one that is not a problem is the account already
    // existing (a repair, a reinstall over a kept volume, or a second Open).
    const detail = (await response.text().catch(() => '')).trim();
    if (response.status === 400 && /already exists/i.test(detail)) {
      return { outcome: 'existing', email: admin.email };
    }
    return {
      outcome: 'failed',
      email: admin.email,
      error: detail || `Postiz rejected the seed with HTTP ${response.status}`,
    };
  } catch (cause) {
    return {
      outcome: 'failed',
      email: admin.email,
      error: cause instanceof Error ? cause.message : 'Could not reach the Postiz register endpoint',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function seedAdmin(waitMs: number): Promise<PostizSeedResult> {
  const admin = postizAdminCredentials();
  const baseUrl = postizOpenUrl();

  if (!(await waitForPostiz(baseUrl, waitMs))) {
    const error = 'Postiz did not start serving HTTP in time; the admin account was not seeded.';
    appendInstallLog(POSTIZ_PRODUCT_ID, 'seed', error);
    return { outcome: 'not-ready', email: admin.email, error };
  }

  const result = await register(baseUrl, admin);
  const message = {
    created: `seeded admin account ${admin.email}`,
    existing: `admin account ${admin.email} already exists; left untouched`,
    failed: `could not seed admin account ${admin.email}: ${result.error}`,
    'not-ready': 'Postiz was not ready',
  }[result.outcome];
  appendInstallLog(POSTIZ_PRODUCT_ID, 'seed', message);
  return result;
}

/**
 * Make sure the seeded admin exists on a running stack. Safe to call on every
 * install and every Open: concurrent callers share one in-flight attempt, and
 * an account that is already there is a no-op.
 *
 * `waitMs` bounds the readiness wait — the install path calls this right after
 * `docker compose up -d` and needs the full boot window, while the Open path
 * has already waited for readiness and only needs a short confirmation.
 */
export function ensurePostizAdminSeeded(waitMs?: number): Promise<PostizSeedResult> {
  if (global.__postizSeedAdmin) return global.__postizSeedAdmin;
  const attempt = seedAdmin(waitMs ?? 90_000).catch((cause) => {
    const error = cause instanceof Error ? cause.message : 'Unexpected Postiz seed failure';
    appendInstallLog(POSTIZ_PRODUCT_ID, 'seed', `failed: ${error}`);
    return { outcome: 'failed' as const, email: postizAdminCredentials().email, error };
  });
  global.__postizSeedAdmin = attempt;
  void attempt.then(() => {
    if (global.__postizSeedAdmin === attempt) global.__postizSeedAdmin = undefined;
  });
  return attempt;
}

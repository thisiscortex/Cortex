import { appendInstallLog } from './install-log';
import { POSTIZ_PRODUCT_ID } from './appstore';
import { loadPostizConfig } from './postiz-config';
import { postizAdminJwt } from './postiz-seed';

// Postiz's sign-in state is one cookie (`auth`) in the embedded browser's
// Electron session partition — the frontend's proxy.ts routes on nothing else.
// Only the desktop main process can read or write that partition, so both sides
// of the lifecycle go over the existing internal-browser bridge:
//
//  • after an install, the account seeded by postiz-seed.ts exists only in
//    Postgres; without the cookie, Open still lands on the sign-up screen. So
//    Cortex signs the browser in with a token from Postiz's own login endpoint.
//  • on uninstall the database is wiped, so the cookie has to go too — it
//    points at an account that no longer exists, and the next install reuses
//    the same origin.

const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:3221/api/internal-browser';
const REQUEST_TIMEOUT_MS = 5_000;

function bridgeUrl(): string {
  const configured = (process.env.ELECTRON_INTERNAL_BROWSER_URL || '').trim();
  if (!configured) return DEFAULT_BRIDGE_URL;
  try {
    const url = new URL(configured);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : DEFAULT_BRIDGE_URL;
  } catch {
    return DEFAULT_BRIDGE_URL;
  }
}

async function callBridge(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(bridgeUrl(), {
      method: 'POST',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.error) {
      const detail = typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`;
      throw new Error(detail);
    }
    return data as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Carry the seeded admin's session into the embedded browser so Open lands on
 * the dashboard rather than the sign-up screen.
 *
 * Best-effort by design, and deliberately does nothing when the browser already
 * holds a session: whoever is signed in there — a different account, or this
 * one after a password change — stays signed in. Returns true only when a
 * cookie was actually written.
 */
export async function ensurePostizBrowserSignedIn(preferredJwt?: string): Promise<boolean> {
  const { port } = loadPostizConfig();
  try {
    const status = await callBridge({ action: 'postiz-session-status', port });
    if (status?.signedIn === true) return false;
  } catch {
    // No desktop bridge (browser-only dev, or the app is not running): there is
    // no session to seed. Skip quietly rather than paying for a login round-trip.
    return false;
  }

  // A registration that just happened already handed back a token; otherwise
  // sign in for one.
  const jwt = (preferredJwt || '').trim() || await postizAdminJwt();
  if (!jwt) return false;

  try {
    const result = await callBridge({ action: 'postiz-sign-in', port, jwt });
    const applied = result?.applied === true;
    if (applied) appendInstallLog(POSTIZ_PRODUCT_ID, 'open', 'signed the embedded browser in as the seeded admin');
    return applied;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    appendInstallLog(POSTIZ_PRODUCT_ID, 'open', `could not sign the embedded browser in: ${detail}`);
    return false;
  }
}

/**
 * Best-effort: drop the Postiz cookies and per-origin storage the embedded
 * browser holds. Never throws — running outside the desktop app (or with the
 * browser bridge down) leaves nothing to clear, and that must not fail an
 * otherwise successful uninstall.
 */
export async function clearPostizBrowserSession(): Promise<boolean> {
  const { port } = loadPostizConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(bridgeUrl(), {
      method: 'POST',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'postiz-clear-site-data', port }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.error) {
      const detail = typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`;
      appendInstallLog(POSTIZ_PRODUCT_ID, 'uninstall', `could not clear the embedded browser session: ${detail}`);
      return false;
    }
    appendInstallLog(POSTIZ_PRODUCT_ID, 'uninstall', `cleared the embedded browser session for port ${port}`);
    return true;
  } catch {
    // No desktop bridge listening — nothing is holding a Postiz session.
    appendInstallLog(POSTIZ_PRODUCT_ID, 'uninstall', 'no embedded browser session to clear');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

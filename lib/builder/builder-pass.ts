// Builder Pass: the license that unlocks publishing a mini app.
//
// The user pastes a license key in the Builder studio. The hosted service
// (thisiscortex `/api/builder-pass`) is the only judge of whether a key is
// valid — Cortex never holds the list of keys. A key is saved on this Mac only
// after the service accepted it, and re-checked when its cached verdict ages.

import fs from 'fs';
import path from 'path';
import { CORTEX_DATA_DIR } from '../paths';
import { ACTIVE_PRODUCT_ID } from '../product/profile';
import { readJsonFile, writePrivateJson } from './fsutil';

// Per machine user, like the App Store license (see lib/appstore-subscription.ts).
const BUILDER_PASS_FILE = path.join(CORTEX_DATA_DIR, 'builder-pass.json');

const BUILDER_PASS_API_URL = process.env.BUILDER_PASS_VERIFY_URL
  || `${(process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '')}/api/builder-pass`;

// Checkout + receipt use the same hosted endpoint as Cortex access, with the
// `builder` product type, so a Builder Pass is bought like Cortex Pro was.
const BUILDER_PASS_CHECKOUT_API_URL = process.env.APP_STORE_SUBSCRIPTION_URL
  || `${(process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '')}/api/appstore/subscription`;

const HOSTED_REQUEST_TIMEOUT_MS = 15_000;
/** How long an accepted key is trusted before asking the service again. */
const ACTIVE_CACHE_TTL_MS = 10 * 60_000;

const LICENSE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{5,255}$/;

export interface BuilderPassStatus {
  /** True only when the service accepted the saved key. */
  active: boolean;
  /** A key is saved on this Mac (it may still be rejected or unverified). */
  hasKey: boolean;
  /** The saved key with its middle hidden, for display. */
  maskedKey: string | null;
  checkedAt: string;
  /** End of the paid period, for display only; absent when the service reports none. */
  periodEndsAt?: string;
  /** False when the service could not be reached; `active` is then unknown. */
  authoritative: boolean;
  error?: string;
}

interface StoredPass {
  licenseKey: string;
}

let cached: { value: BuilderPassStatus; at: number } | null = null;

export function normalizeBuilderPassKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return LICENSE_KEY_PATTERN.test(value) ? value : null;
}

export function maskBuilderPassKey(key: string): string {
  return key.length <= 8 ? '••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

/** The key saved on this Mac, unchecked (callers that need a verdict use the status). */
export function getSavedBuilderPassKey(): string | null {
  return loadKey();
}

function loadKey(): string | null {
  return normalizeBuilderPassKey(readJsonFile<Partial<StoredPass>>(BUILDER_PASS_FILE, {}).licenseKey);
}

/** The hosted product the Builder Pass belongs to: each product sells its own. */
export const BUILDER_PASS_PRODUCT_TYPE = ACTIVE_PRODUCT_ID === 'w3i' ? 'w3i_builder' : 'builder';

function errorWithCode(message: string, code: string, cause?: unknown): Error {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

/** The failure behind a status that could not be verified, for local diagnostics only. */
export const builderPassUnavailableCauses = new WeakMap<BuilderPassStatus, unknown>();

/** Asks the hosted service about one key. Throws on transport/protocol failure. */
async function verifyWithService(licenseKey: string): Promise<{ valid: boolean; periodEndsAt?: string }> {
  let response: Response;
  try {
    response = await fetch(BUILDER_PASS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ licenseKey, productType: BUILDER_PASS_PRODUCT_TYPE }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(HOSTED_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw errorWithCode(
      (error as { name?: string } | null)?.name === 'TimeoutError'
        ? 'The Builder Pass service did not respond in time.'
        : 'Could not reach the Builder Pass service.',
      'BUILDER_PASS_UNAVAILABLE',
      error,
    );
  }
  const payload = await response.json().catch(() => null) as { ok?: unknown; valid?: unknown; error?: unknown; periodEndsAt?: unknown } | null;
  // A malformed key is a definitive "no", not an outage.
  if (response.status === 400 && payload?.error === 'invalid_license_key') return { valid: false };
  if (!response.ok || payload?.ok !== true || typeof payload.valid !== 'boolean') {
    throw errorWithCode('The Builder Pass service returned an invalid response.', 'BUILDER_PASS_UNAVAILABLE');
  }
  const end = payload.periodEndsAt;
  return { valid: payload.valid, ...(typeof end === 'string' && Number.isFinite(Date.parse(end)) ? { periodEndsAt: end } : {}) };
}

function statusFor(key: string | null, active: boolean, authoritative: boolean, error?: string): BuilderPassStatus {
  return {
    active,
    hasKey: Boolean(key),
    maskedKey: key ? maskBuilderPassKey(key) : null,
    checkedAt: new Date().toISOString(),
    authoritative,
    ...(error ? { error } : {}),
  };
}

export async function getBuilderPassStatus(options: { force?: boolean } = {}): Promise<BuilderPassStatus> {
  // Only an accepted verdict is reused: a just-entered key must never read as
  // rejected because of a stale negative.
  if (!options.force && cached?.value.active && Date.now() - cached.at < ACTIVE_CACHE_TTL_MS) {
    return cached.value;
  }
  const key = loadKey();
  if (!key) {
    cached = null;
    return statusFor(null, false, true);
  }
  try {
    const { valid, periodEndsAt } = await verifyWithService(key);
    const value: BuilderPassStatus = {
      ...statusFor(key, valid, true, valid ? undefined : 'This Builder Pass license is no longer valid.'),
      ...(periodEndsAt ? { periodEndsAt } : {}),
    };
    cached = valid ? { value, at: Date.now() } : null;
    console.log(JSON.stringify({ event: 'builder.pass.checked', valid }));
    return value;
  } catch (error) {
    console.warn(JSON.stringify({ event: 'builder.pass.unavailable', message: (error as Error).message }));
    // A recent accepted verdict outlives a brief outage; it still ages out.
    if (cached?.value.active && Date.now() - cached.at < ACTIVE_CACHE_TTL_MS) return cached.value;
    const unavailable = statusFor(key, false, false, (error as Error).message);
    builderPassUnavailableCauses.set(unavailable, error);
    return unavailable;
  }
}

/** Verifies a key with the service and saves it only if it is accepted. */
export async function activateBuilderPass(raw: unknown): Promise<BuilderPassStatus> {
  const key = normalizeBuilderPassKey(raw);
  if (!key) throw errorWithCode('Enter a valid Builder Pass license key.', 'BUILDER_PASS_INVALID');
  const { valid, periodEndsAt } = await verifyWithService(key);
  if (!valid) throw errorWithCode('This Builder Pass license key is not valid.', 'BUILDER_PASS_INVALID');
  writePrivateJson(BUILDER_PASS_FILE, { licenseKey: key } satisfies StoredPass);
  const value: BuilderPassStatus = { ...statusFor(key, true, true), ...(periodEndsAt ? { periodEndsAt } : {}) };
  cached = { value, at: Date.now() };
  console.log(JSON.stringify({ event: 'builder.pass.activated', key: value.maskedKey }));
  return value;
}

/** Forgets the saved key on this Mac. Does not cancel the membership at Whop. */
export function removeBuilderPass(): BuilderPassStatus {
  const key = loadKey();
  try {
    fs.unlinkSync(BUILDER_PASS_FILE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw errorWithCode('Could not remove the Builder Pass license from this computer.', 'BUILDER_PASS_REMOVE_FAILED', error);
    }
  }
  cached = null;
  console.log(JSON.stringify({ event: 'builder.pass.removed', key: key ? maskBuilderPassKey(key) : null }));
  return statusFor(null, false, true);
}

/** For publish paths: throws unless the saved Builder Pass is active. */
export async function requireBuilderPass(): Promise<BuilderPassStatus> {
  const status = await getBuilderPassStatus();
  if (!status.active) {
    throw errorWithCode(
      status.error || 'Publishing a mini app needs a Builder Pass.',
      status.authoritative ? 'BUILDER_PASS_REQUIRED' : 'BUILDER_PASS_UNAVAILABLE',
    );
  }
  return status;
}

async function builderCheckoutRequest(body: Record<string, string>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(BUILDER_PASS_CHECKOUT_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ productType: BUILDER_PASS_PRODUCT_TYPE, ...body }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw errorWithCode('Could not reach the Builder Pass service.', 'BUILDER_PASS_UNAVAILABLE');
  }
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || payload?.ok !== true) {
    const message = typeof payload?.message === 'string' ? payload.message : 'The Builder Pass service could not complete this request.';
    throw errorWithCode(message, 'BUILDER_PASS_UNAVAILABLE');
  }
  return payload;
}

/** A Whop checkout link for the Builder Pass product. */
export async function createBuilderPassCheckout(interval?: unknown): Promise<{ purchaseUrl: string }> {
  if (interval !== undefined && interval !== 'month' && interval !== 'year') {
    throw errorWithCode('Choose monthly or yearly billing.', 'BUILDER_PASS_INVALID');
  }
  const payload = await builderCheckoutRequest({ action: 'checkout', ...(interval === 'year' ? { interval } : {}) });
  if (typeof payload.purchaseUrl !== 'string' || !/^https:\/\//.test(payload.purchaseUrl)) {
    throw errorWithCode('The Builder Pass service returned an invalid checkout URL.', 'BUILDER_PASS_UNAVAILABLE');
  }
  return { purchaseUrl: payload.purchaseUrl };
}

/**
 * Turns a Whop receipt into a saved license: the hosted service resolves the
 * receipt to the membership's key (and refuses another product's), then the
 * normal activation path verifies and stores it.
 */
export async function redeemBuilderPassReceipt(receiptId: unknown): Promise<BuilderPassStatus> {
  const id = typeof receiptId === 'string' ? receiptId.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,199}$/.test(id)) {
    throw errorWithCode('Whop returned an invalid receipt ID.', 'BUILDER_PASS_INVALID');
  }
  const payload = await builderCheckoutRequest({ action: 'receipt', receiptId: id });
  return activateBuilderPass(payload.licenseKey);
}

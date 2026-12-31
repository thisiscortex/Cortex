import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { CORTEX_DATA_DIR, SETTINGS_FILE } from './paths';
import { ACTIVE_PRODUCT_ID } from './product/profile';
import { BUILDER_PASS_PRODUCT_TYPE, builderPassUnavailableCauses, getBuilderPassStatus, getSavedBuilderPassKey } from './builder/builder-pass';

// The Whop entitlement belongs to the machine's user, not to a checkout. It is
// deliberately anchored to CORTEX_DATA_DIR rather than STATE_DIR: STATE_DIR
// follows CORTEX_PROJECT_DIR, which moves between launches (a fresh .app falls
// back to the data dir, setup.command then repoints it at a checkout). A moved
// STATE_DIR used to strand a redeemed license on disk and read as "never
// subscribed". CORTEX_DATA_DIR still varies by product name, so a development
// build keeps its own entitlement, which is the isolation we do want.
const SUBSCRIPTION_STATE_FILE = path.join(CORTEX_DATA_DIR, 'appstore-subscription.json');
// Where redeems landed before the anchor moved. Read-only, migrated on first hit.
const LEGACY_SUBSCRIPTION_STATE_FILE = path.join(path.dirname(SETTINGS_FILE), 'appstore-subscription.json');
/**
 * How long to wait on the hosted subscription service.
 *
 * This MUST exceed the hosted service's own upstream budget, which is 12s
 * against Whop (`lib/api/appstore-subscription.ts` in `thisiscortex`,
 * `whopRequest`). At 12s here the two raced: when Whop hung, our abort fired
 * marginally before the service's own `502 {"error":"whop_unreachable"}`
 * arrived, so the real cause was replaced by a generic "could not reach"
 * — pointing at the network, or at the user's licence, instead of at Whop.
 * That misdiagnosis cost real time once.
 *
 * 20s leaves the upstream room to answer and still bounds a wedged request.
 * If the hosted service's Whop timeout is ever raised, raise this with it.
 */
const HOSTED_REQUEST_TIMEOUT_MS = 20_000;

const SUBSCRIPTION_API_URL = process.env.APP_STORE_SUBSCRIPTION_URL
  || `${(process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '')}/api/appstore/subscription`;
const GITHUB_SOURCE_TOKEN_API_URL = process.env.APP_STORE_GITHUB_SOURCE_TOKEN_URL
  || `${(process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '')}/api/github/source-token`;

export interface AppStoreSubscriptionStatus {
  configured: boolean;
  checkoutConfigured: boolean;
  subscribed: boolean;
  status: string | null;
  expiresAt: string | null;
  cancelAtPeriodEnd: boolean;
  manageUrl: string | null;
  checkedAt: string;
  /** Builder Pass period end, for display only: entitlement never depends on it. */
  periodEndsAt?: string;
  /**
   * Whether this answer actually reflects entitlement state. A hosted verdict
   * and a definitive "no license on this machine" are both authoritative; a
   * status we could not verify (service unreachable, malformed response) is
   * not, and callers must not persist it over a known-good result.
   */
  authoritative: boolean;
  error?: string;
}

interface LocalSubscriptionState {
  whopLicenseKey: string;
}

export interface GitHubSourceCredential {
  token: string;
  expiresAt: string;
  repositoryId: string;
  permissions: { contents: 'read' };
}

// How long the App Store panel may show a status before re-checking. Short,
// because this drives what the user reads on screen.
const STATUS_CACHE_TTL_MS = 30_000;
// How long an install/open gate may reuse an already-verified entitlement.
// Longer on purpose: the gate is clicked far more often than a subscription
// changes, and every click used to cost a hosted round trip.

let cachedStatus: { value: AppStoreSubscriptionStatus; at: number } | null = null;
const unavailableStatusCauses = new WeakMap<AppStoreSubscriptionStatus, unknown>();
let licenseMutation: Promise<void> = Promise.resolve();

/**
 * Treat the hosted boolean as one input, not the complete entitlement decision.
 * This keeps an old/malformed response from authorizing access after its
 * explicit expiry has passed.
 */
export function isActiveAppStoreSubscription(
  status: Pick<AppStoreSubscriptionStatus, 'subscribed' | 'expiresAt'> | null | undefined,
  now = Date.now(),
): boolean {
  if (!status?.subscribed) return false;
  if (!status.expiresAt) return true;
  const expiry = Date.parse(status.expiresAt);
  return Number.isFinite(expiry) && expiry > now;
}

function normalizeSubscriptionStatus(status: AppStoreSubscriptionStatus): AppStoreSubscriptionStatus {
  // The hosted service does not send `authoritative`; reaching it at all is
  // what makes the verdict authoritative, so it is stamped here rather than
  // trusted from the payload.
  const verified = { ...status, authoritative: true };
  return isActiveAppStoreSubscription(verified) ? verified : { ...verified, subscribed: false };
}

function normalizeWhopLicenseKey(raw: unknown): string | null {
  const value = String(raw || '').trim();
  return /^[A-Za-z0-9][A-Za-z0-9_-]{5,255}$/.test(value) ? value : null;
}

function readWhopLicenseKeyFrom(file: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LocalSubscriptionState>;
    return normalizeWhopLicenseKey(parsed.whopLicenseKey);
  } catch {
    return null;
  }
}

function loadWhopLicenseKey(): string | null {
  const current = readWhopLicenseKeyFrom(SUBSCRIPTION_STATE_FILE);
  if (current) return current;

  // One-time migration for installs that redeemed against the old STATE_DIR
  // anchor. Adopting the key is what matters; a failed copy must not lock the
  // user out, so the write is best effort and the key is returned either way.
  if (SUBSCRIPTION_STATE_FILE === LEGACY_SUBSCRIPTION_STATE_FILE) return null;
  const legacy = readWhopLicenseKeyFrom(LEGACY_SUBSCRIPTION_STATE_FILE);
  if (!legacy) return null;
  try {
    saveWhopLicenseKey(legacy);
    console.log(JSON.stringify({
      event: 'appstore.license.migrated',
      from: LEGACY_SUBSCRIPTION_STATE_FILE,
      to: SUBSCRIPTION_STATE_FILE,
    }));
  } catch (error) {
    console.warn(JSON.stringify({
      event: 'appstore.license.migration_failed',
      from: LEGACY_SUBSCRIPTION_STATE_FILE,
      to: SUBSCRIPTION_STATE_FILE,
      message: error instanceof Error ? error.message : String(error),
    }));
  }
  return legacy;
}

function saveWhopLicenseKey(licenseKey: string): void {
  const normalized = normalizeWhopLicenseKey(licenseKey);
  if (!normalized) throw new Error('Whop returned an invalid software license key.');
  const state: LocalSubscriptionState = { whopLicenseKey: normalized };
  const directory = path.dirname(SUBSCRIPTION_STATE_FILE);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${path.basename(SUBSCRIPTION_STATE_FILE)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, SUBSCRIPTION_STATE_FILE);
    fs.chmodSync(SUBSCRIPTION_STATE_FILE, 0o600);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* rename completed or write failed */ }
  }
}

function isPublicSubscriptionStatus(value: unknown): value is Omit<AppStoreSubscriptionStatus, 'authoritative'> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const status = value as Partial<AppStoreSubscriptionStatus>;
  if (
    status.configured !== true
    || status.checkoutConfigured !== true
    || typeof status.subscribed !== 'boolean'
    || (status.status !== null && typeof status.status !== 'string')
    || (status.expiresAt !== null && typeof status.expiresAt !== 'string')
    || typeof status.cancelAtPeriodEnd !== 'boolean'
    || (status.manageUrl !== null && typeof status.manageUrl !== 'string')
    || typeof status.checkedAt !== 'string'
    || !Number.isFinite(Date.parse(status.checkedAt))
  ) return false;
  if (status.expiresAt !== null && !Number.isFinite(Date.parse(status.expiresAt))) return false;
  if (status.manageUrl !== null) {
    try {
      const url = new URL(status.manageUrl);
      if (url.protocol !== 'https:' || !url.hostname) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function serializeLicenseMutation<T>(operation: () => T | Promise<T>): Promise<T> {
  const next = licenseMutation.then(operation, operation);
  licenseMutation = next.then(() => undefined, () => undefined);
  return next;
}

/**
 * Adopt a license after a trusted flow has already received its hosted status.
 * It accepts an inactive membership so the customer can still reach its
 * billing portal, but the existing install/open gate remains active-only.
 */
export async function adoptRestoredAppStoreSubscription(
  rawLicenseKey: unknown,
  rawStatus: unknown,
): Promise<AppStoreSubscriptionStatus> {
  const licenseKey = normalizeWhopLicenseKey(rawLicenseKey);
  if (!licenseKey || !isPublicSubscriptionStatus(rawStatus)) {
    throw new Error('The purchase restoration service returned an invalid license response.');
  }
  const status = normalizeSubscriptionStatus({ ...rawStatus, authoritative: true });
  return serializeLicenseMutation(() => {
    saveWhopLicenseKey(licenseKey);
    cachedStatus = { value: status, at: Date.now() };
    return status;
  });
}

/**
 * Forgets the Cortex Pass license on this Mac, in the current and the legacy
 * location (a leftover legacy file would be migrated straight back). Does not
 * cancel the membership at Whop.
 */
export async function removeAppStoreSubscription(): Promise<AppStoreSubscriptionStatus> {
  return serializeLicenseMutation(() => {
    for (const file of [SUBSCRIPTION_STATE_FILE, LEGACY_SUBSCRIPTION_STATE_FILE]) {
      try {
        fs.unlinkSync(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new Error('Could not remove the Cortex Pass license from this computer.', { cause: error });
        }
      }
    }
    const value = missingLicenseStatus();
    cachedStatus = { value, at: Date.now() };
    console.log(JSON.stringify({ event: 'appstore.license.removed' }));
    return value;
  });
}

function unavailableStatus(message: string): AppStoreSubscriptionStatus {
  return {
    configured: false,
    checkoutConfigured: false,
    subscribed: false,
    status: null,
    expiresAt: null,
    cancelAtPeriodEnd: false,
    manageUrl: null,
    checkedAt: new Date().toISOString(),
    authoritative: false,
    error: message,
  };
}

function missingLicenseStatus(): AppStoreSubscriptionStatus {
  return {
    configured: true,
    checkoutConfigured: true,
    subscribed: false,
    status: null,
    expiresAt: null,
    cancelAtPeriodEnd: false,
    manageUrl: null,
    checkedAt: new Date().toISOString(),
    authoritative: true,
  };
}

/** `AbortSignal.timeout` rejects with a TimeoutError; a dead host does not. */
function isTimeout(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === 'TimeoutError';
}

class HostedSubscriptionError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
  }
}

function isDefinitiveLicenseRejection(error: unknown): error is HostedSubscriptionError {
  return error instanceof HostedSubscriptionError
    && (error.code === 'invalid_license_id' || error.code === 'membership_product_mismatch');
}

async function hostedRequest(
  action: 'status' | 'checkout' | 'receipt' | 'cancel_cortex_renewal' | 'pricing',
  input: { licenseId?: string; receiptId?: string; builderLicenseId?: string } = {},
): Promise<any> {
  let response: Response;
  try {
    response = await fetch(SUBSCRIPTION_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action, ...input, productType: ACTIVE_PRODUCT_ID }),
      cache: 'no-store',
      signal: AbortSignal.timeout(HOSTED_REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    // A timeout and a refused connection are different problems with different
    // fixes, and the old message described both as "could not reach".
    throw new Error(isTimeout(cause)
      ? 'The subscription service did not respond in time.'
      : 'Could not reach the subscription service.', { cause });
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok !== true) {
    throw new HostedSubscriptionError(
      typeof payload?.error === 'string' ? payload.error : 'subscription_verification_failed',
      payload?.message || 'The subscription service could not verify access.',
      response.status,
    );
  }
  return payload;
}

export interface PassPrice {
  currency: string;
  price: number;
  initialPrice: number;
  trialDays: number;
  billingDays: number | null;
}
export interface PassPricing { access: PassPrice | null; builder: PassPrice | null; builderYearly: PassPrice | null }

const PRICING_CACHE_MS = 5 * 60_000;
let cachedPricing: { value: PassPricing; at: number } | null = null;

/**
 * The prices come from the Whop plans the hosted checkout sells. A failed lookup is
 * not an error for the caller: it returns null and the offer shows its fallback prices.
 */
export async function getPassPricing(): Promise<PassPricing | null> {
  if (cachedPricing && Date.now() - cachedPricing.at < PRICING_CACHE_MS) return cachedPricing.value;
  try {
    const payload = await hostedRequest('pricing');
    const pricing = payload?.pricing as PassPricing | undefined;
    if (!pricing || typeof pricing !== 'object') return null;
    cachedPricing = {
      value: { access: pricing.access ?? null, builder: pricing.builder ?? null, builderYearly: pricing.builderYearly ?? null },
      at: Date.now(),
    };
    return cachedPricing.value;
  } catch {
    return cachedPricing?.value ?? null;
  }
}

export async function adoptCapturedAppStoreLicense(rawLicenseKey: unknown): Promise<AppStoreSubscriptionStatus> {
  const licenseKey = normalizeWhopLicenseKey(rawLicenseKey);
  if (!licenseKey) throw new Error('Whop returned an invalid software license key.');
  const payload = await hostedRequest('status', { licenseId: licenseKey });
  return adoptRestoredAppStoreSubscription(licenseKey, payload.status);
}

/**
 * Cortex access: the Cortex Pass subscription, or a Builder Pass. The Builder
 * Pass ($99) includes Cortex access, so an active one entitles the install and
 * every gate that reads this status. It is layered on top and never cached into
 * the Cortex Pass state, so removing the pass takes the access away again.
 */
export async function getAppStoreSubscriptionStatus(options: { force?: boolean } = {}): Promise<AppStoreSubscriptionStatus> {
  const own = await getOwnSubscriptionStatus(options);
  if (isActiveAppStoreSubscription(own)) return own;
  try {
    const pass = await getBuilderPassStatus(options);
    if (pass.active) {
      return {
        configured: true,
        checkoutConfigured: true,
        subscribed: true,
        status: 'builder_pass',
        expiresAt: null,
        cancelAtPeriodEnd: false,
        manageUrl: null,
        checkedAt: pass.checkedAt,
        authoritative: true,
      };
    }
    // A saved Builder Pass the service could not check is "unknown", not "no
    // access": the Cortex Pass verdict alone must not lock its holder out.
    if (pass.hasKey && !pass.authoritative) {
      return { ...own, authoritative: false, ...(pass.error ? { error: pass.error } : {}) };
    }
  } catch {
    // A Builder Pass check that fails must not hide the Cortex Pass verdict.
  }
  return own;
}

/** The Cortex Pass alone (no Builder Pass layered on), with whether a key is saved on this Mac. */
export async function getCortexPassLicenseState(
  options: { force?: boolean } = {},
): Promise<AppStoreSubscriptionStatus & { hasKey: boolean; maskedKey: string | null }> {
  const key = loadWhopLicenseKey();
  const status = await getOwnSubscriptionStatus(options);
  return {
    ...status,
    hasKey: Boolean(key),
    maskedKey: key ? (key.length <= 8 ? '••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`) : null,
  };
}

async function getOwnSubscriptionStatus(options: { force?: boolean } = {}): Promise<AppStoreSubscriptionStatus> {
  if (!options.force && cachedStatus && Date.now() - cachedStatus.at < STATUS_CACHE_TTL_MS) {
    return cachedStatus.value;
  }

  const licenseId = loadWhopLicenseKey();
  if (!licenseId) {
    // Logged with the resolved path: "no license" and "license written under a
    // different state root" look identical from the UI, and this is the only
    // place that can tell an operator which one it was.
    console.log(JSON.stringify({
      event: 'appstore.license.absent',
      expectedAt: SUBSCRIPTION_STATE_FILE,
      legacyAt: LEGACY_SUBSCRIPTION_STATE_FILE,
    }));
    const value = missingLicenseStatus();
    cachedStatus = { value, at: Date.now() };
    return value;
  }

  try {
    const payload = await hostedRequest('status', { licenseId });
    const rawValue = payload.status as AppStoreSubscriptionStatus;
    if (!rawValue || typeof rawValue.subscribed !== 'boolean') {
      throw new Error('The subscription service returned an invalid response.');
    }
    const value = normalizeSubscriptionStatus(rawValue);
    cachedStatus = { value, at: Date.now() };
    return value;
  } catch (error) {
    if (isDefinitiveLicenseRejection(error)) {
      const value = { ...missingLicenseStatus(), error: error.message };
      cachedStatus = { value, at: Date.now() };
      return value;
    }
    const value = unavailableStatus(error instanceof Error ? error.message : 'Could not verify the App Store subscription.');
    unavailableStatusCauses.set(value, error);
    return value;
  }
}

export async function createAppStoreCheckout(): Promise<{ purchaseUrl: string; status: AppStoreSubscriptionStatus }> {
  const payload = await hostedRequest('checkout');
  if (typeof payload?.purchaseUrl !== 'string' || !/^https:\/\//.test(payload.purchaseUrl)) {
    throw new Error('The subscription service returned an invalid checkout URL.');
  }
  return { purchaseUrl: payload.purchaseUrl, status: payload.status as AppStoreSubscriptionStatus };
}

export async function redeemAppStoreReceipt(receiptId: string): Promise<AppStoreSubscriptionStatus> {
  const normalizedReceiptId = String(receiptId || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,199}$/.test(normalizedReceiptId)) {
    throw new Error('Whop returned an invalid receipt ID.');
  }
  const payload = await hostedRequest('receipt', { receiptId: normalizedReceiptId });
  const licenseKey = normalizeWhopLicenseKey(payload?.licenseKey);
  const status = payload?.status as AppStoreSubscriptionStatus | undefined;
  if (!licenseKey || !status || typeof status.subscribed !== 'boolean' || !isActiveAppStoreSubscription(status)) {
    throw new Error('Whop could not verify an active software license from this receipt.');
  }
  return adoptRestoredAppStoreSubscription(licenseKey, status);
}

/**
 * The App Store's own entitlement is the Builder Pass, not the Cortex Pass: a
 * Cortex Pass only opens Cortex itself. The pass is reported in the shape the
 * storefront already reads, so its banner and gates need no second model.
 */
export async function getAppStoreProStatus(options: { force?: boolean } = {}): Promise<AppStoreSubscriptionStatus> {
  const pass = await getBuilderPassStatus(options);
  const status: AppStoreSubscriptionStatus = {
    configured: true,
    checkoutConfigured: true,
    subscribed: pass.active,
    status: pass.active ? 'builder_pass' : null,
    expiresAt: null,
    ...(pass.active && pass.periodEndsAt ? { periodEndsAt: pass.periodEndsAt } : {}),
    cancelAtPeriodEnd: false,
    manageUrl: null,
    checkedAt: pass.checkedAt,
    authoritative: pass.authoritative,
    ...(pass.error ? { error: pass.error } : {}),
  };
  const cause = builderPassUnavailableCauses.get(pass);
  if (cause !== undefined) unavailableStatusCauses.set(status, cause);
  return status;
}

export async function requireActiveAppStoreSubscription(): Promise<AppStoreSubscriptionStatus> {
  // The Builder Pass check reuses a recent accepted verdict itself, and never a negative.
  const status = await getAppStoreProStatus();
  if (!isActiveAppStoreSubscription(status)) {
    const cause = unavailableStatusCauses.get(status);
    const error = new Error(
      status.error || 'A Builder Pass is required to install or open App Store products.',
      cause === undefined ? undefined : { cause },
    );
    (error as Error & { code?: string }).code = status.authoritative ? 'subscription_required' : 'subscription_unavailable';
    throw error;
  }
  return status;
}

export async function requestGitHubSourceCredential(appId: string): Promise<GitHubSourceCredential> {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(appId)) {
    throw new Error('Could not authorize the app source download.');
  }
  // App Store installs need the Builder Pass, so its key is the one presented; the
  // access license is only a fallback for the hosted service to judge.
  const builderKey = getSavedBuilderPassKey();
  const licenseId = builderKey || loadWhopLicenseKey();
  const productType = builderKey ? BUILDER_PASS_PRODUCT_TYPE : ACTIVE_PRODUCT_ID;
  if (!licenseId) {
    throw new Error('Complete the Whop purchase before downloading this app.');
  }
  let response: Response;
  try {
    response = await fetch(GITHUB_SOURCE_TOKEN_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ licenseId, app_id: appId, productType }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(HOSTED_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(isTimeout(error)
      ? 'The app source authorization did not respond in time.'
      : 'Could not authorize the app source download.');
  }

  const payload = await response.json().catch(() => ({}));
  const credential = payload?.credential;
  const expiry = Date.parse(credential?.expiresAt || '');
  if (
    !response.ok
    || payload?.ok !== true
    || typeof credential?.token !== 'string'
    || credential.token.length < 10
    || credential.token.length > 8192
    || !Number.isFinite(expiry)
    || expiry <= Date.now() + 60_000
    || typeof credential?.repositoryId !== 'string'
    || !/^\d+$/.test(credential.repositoryId)
    || credential?.permissions?.contents !== 'read'
  ) {
    throw new Error('The app source download authorization was rejected.');
  }

  return {
    token: credential.token,
    expiresAt: credential.expiresAt,
    repositoryId: credential.repositoryId,
    permissions: { contents: 'read' },
  };
}

/**
 * Right after a Builder Pass is bought: it includes Cortex access, so a Cortex
 * Pass this Mac also holds should stop renewing. Best effort by design — the
 * purchase has already succeeded, and a failure here must never undo or hide it.
 * Access on the Cortex Pass runs to the end of the period already paid for.
 */
export async function stopCortexPassRenewalForBuilderPass(): Promise<{ canceled: boolean }> {
  const cortexKey = loadWhopLicenseKey();
  const builderKey = getSavedBuilderPassKey();
  if (!cortexKey || !builderKey) return { canceled: false };
  try {
    const payload = await hostedRequest('cancel_cortex_renewal', { licenseId: cortexKey, builderLicenseId: builderKey });
    const canceled = payload?.canceled === true;
    console.log(JSON.stringify({ event: 'appstore.cortex_pass.renewal_stopped', canceled, reason: payload?.reason ?? null, detail: payload?.detail ?? null }));
    return { canceled };
  } catch (error) {
    console.warn(JSON.stringify({
      event: 'appstore.cortex_pass.renewal_stop_failed',
      message: error instanceof Error ? error.message : String(error),
    }));
    return { canceled: false };
  }
}

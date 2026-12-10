import { BUNDLED_APP_STORE_PRODUCTS, fetchAppStoreCatalog } from './appstore';
import { passTierFor, type PassTier } from './appstore-pass-tier';
import {
  getAppStoreSubscriptionStatus,
  isActiveAppStoreSubscription,
  requireActiveAppStoreSubscription,
  type AppStoreSubscriptionStatus,
} from './appstore-subscription';

// Product-aware entitlement for install gates. The Builder Pass opens every app;
// a product bundled with the Cortex Pass also opens with Cortex access (a Cortex
// Pass, or a Builder Pass which includes it). Anything unknown stays Builder-only.

const TIER_CACHE_TTL_MS = 10 * 60_000;
let tierCache: { byId: Map<string, PassTier | null>; at: number } | null = null;

async function loadTiers(): Promise<Map<string, PassTier | null>> {
  if (tierCache && Date.now() - tierCache.at < TIER_CACHE_TTL_MS) return tierCache.byId;
  let products = BUNDLED_APP_STORE_PRODUCTS;
  try {
    products = await fetchAppStoreCatalog();
  } catch {
    // Offline or listing down: the bundled entries still resolve; the rest stay Builder-only.
  }
  const byId = new Map(products.map((product) => [product.id, passTierFor(product)]));
  tierCache = { byId, at: Date.now() };
  return byId;
}

export async function passTierForProductId(productId: string): Promise<PassTier | null> {
  return (await loadTiers()).get(productId) ?? null;
}

/**
 * Throws like {@link requireActiveAppStoreSubscription} (same `code`s) unless the
 * user's passes cover this product.
 */
export async function requireProductEntitlement(productId: string): Promise<AppStoreSubscriptionStatus> {
  try {
    return await requireActiveAppStoreSubscription();
  } catch (builderError) {
    if ((await passTierForProductId(productId)) !== 'cortex') throw builderError;
    const access = await getAppStoreSubscriptionStatus();
    if (isActiveAppStoreSubscription(access)) return access;
    const error = new Error(access.error || 'A Cortex Pass or Builder Pass is required to install this app.');
    (error as Error & { code?: string }).code = access.authoritative ? 'subscription_required' : 'subscription_unavailable';
    throw error;
  }
}

import apiClient from '@/lib/api-client';
import type { AppStoreSubscription } from '../session-workspace/types';

/**
 * App Store subscription helpers shared by the storefront UI. Lives here —
 * not in the SessionsApp coordinator — so panels can import values without
 * pulling the whole coordinator module into their chunk (import cycle).
 * Pure functions plus one thin API call; no component state.
 */
export function hasActiveAppStoreSubscription(subscription: AppStoreSubscription | null, now = Date.now()): boolean {
  if (!subscription?.subscribed) return false;
  if (!subscription.expiresAt) return true;
  const expiry = Date.parse(subscription.expiresAt);
  return Number.isFinite(expiry) && expiry > now;
}

export async function createAppStoreCheckoutUrl(): Promise<string> {
  const res = await apiClient.fetch('/api/appstore/subscription', { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.purchaseUrl !== 'string') {
    throw new Error(data.error || 'Could not start Whop checkout.');
  }
  return data.purchaseUrl;
}

export function formatSubscriptionExpiry(subscription: AppStoreSubscription): string {
  if (!subscription.expiresAt) return subscription.subscribed ? 'Active with no expiry date' : 'No active subscription';
  const expires = new Date(subscription.expiresAt);
  if (Number.isNaN(expires.getTime())) return 'Expiry date unavailable';
  const formatted = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(expires);
  const remainingDays = Math.max(0, Math.ceil((expires.getTime() - Date.now()) / 86_400_000));
  if (!subscription.subscribed) return `Expired ${formatted}`;
  const prefix = subscription.cancelAtPeriodEnd ? 'Access ends' : 'Renews';
  return `${prefix} ${formatted} · ${remainingDays} day${remainingDays === 1 ? '' : 's'} left`;
}

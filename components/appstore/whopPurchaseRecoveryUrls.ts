import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';

export function isWhopSignInUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && ['whop.com', 'www.whop.com'].includes(url.hostname.toLowerCase())
      && url.pathname.replace(/\/+$/, '').toLowerCase() === '/login';
  } catch { return false; }
}

export function isWhopLicenseRecoveryUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  try {
    const url = new URL(rawUrl);
    const experience = ACTIVE_PRODUCT_ID === 'w3i' ? 'exp_QWDizcyqJtn3pH' : 'exp_UVtS1YqNEhUNTC';
    const path = url.pathname.replace(/\/+$/, '');
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    // The Software app's own page, or whop.com's page that frames it (Cortex's store slug).
    if (host === 'software.apps.whop.com') return path === `/${experience}/app`;
    return ACTIVE_PRODUCT_ID !== 'w3i'
      && (host === 'whop.com' || host === 'www.whop.com')
      && path === `/cortex-b811/${experience}/app`;
  } catch {
    return false;
  }
}

export function isWhopLicenseRecoveryStartUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  try {
    const url = new URL(rawUrl);
    const expectedRedirect = ACTIVE_PRODUCT_ID === 'w3i'
      ? 'https://software.apps.whop.com/exp_QWDizcyqJtn3pH/app'
      : 'https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app';
    return url.protocol === 'https:'
      && url.hostname.toLowerCase() === 'whop.com'
      && url.pathname.replace(/\/+$/, '') === '/core/app/launch'
      && url.searchParams.get('redirect') === expectedRedirect;
  } catch {
    return false;
  }
}

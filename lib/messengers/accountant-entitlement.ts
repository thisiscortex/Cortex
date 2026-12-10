import { requireActiveAppStoreSubscription } from '../appstore-subscription';
import { readAppInstallState } from '../appstore/state';

/**
 * Auto-reply starts regardless of this answer. It decides only whether the
 * worker handles company groups, so an unreachable entitlement service costs
 * Accountant for this run and never the free direct-message replies.
 */
export async function isAccountantEntitled(): Promise<boolean> {
  if (readAppInstallState('whatsapp-autoreply').status !== 'installed') return false;
  try {
    await requireActiveAppStoreSubscription();
    return true;
  } catch {
    return false;
  }
}

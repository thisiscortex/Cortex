import { builderApi } from '../cortex-builder/builderApi';
import { BUILDER_PASS_CHANGED_EVENT, type BuilderPassStatus } from '../cortex-builder/mini-app/useBuilderPass';
import type { AppStoreSubscription } from '../session-workspace/types';
import type { ActivatedPass } from './passActivated';
import { hasActiveAppStoreSubscription } from './subscriptionUi';

/** Which pass a key may unlock. `any` tries the Cortex Pass, then the Builder Pass. */
export type PassLicenseTarget = 'any' | 'builder';

export type PassLicenseFailure = 'invalid' | 'inactive' | 'unavailable';

export class PassLicenseError extends Error {
  constructor(readonly reason: PassLicenseFailure, message: string) {
    super(message);
  }
}

const UNAVAILABLE = /reach|unavailable|timed out|timeout|network|fetch failed/i;

function announceChanged(detail?: BuilderPassStatus): void {
  window.dispatchEvent(new CustomEvent(BUILDER_PASS_CHANGED_EVENT, detail ? { detail } : undefined));
}

/**
 * Turns one license key into the pass it belongs to. The server is the only
 * judge of a key, so the key is offered to each pass in turn. A key that is
 * found but belongs to an expired or canceled membership is reported as
 * `inactive` (never as success), so a restore moves on to the next candidate.
 */
export async function redeemPassLicense(rawKey: string, target: PassLicenseTarget = 'any'): Promise<ActivatedPass> {
  const key = rawKey.trim();
  if (!key) throw new PassLicenseError('invalid', 'Enter a license key.');
  let inactive = false;
  let transport = false;

  if (target === 'any') {
    try {
      const res = await fetch('/api/appstore/subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'license', licenseId: key }),
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'License rejected.');
      if (hasActiveAppStoreSubscription(body as AppStoreSubscription)) {
        announceChanged();
        return 'cortex';
      }
      inactive = true;
    } catch (error) {
      if (UNAVAILABLE.test(error instanceof Error ? error.message : '')) transport = true;
    }
  }

  try {
    const pass = await builderApi<BuilderPassStatus>('pass', {
      method: 'POST',
      body: JSON.stringify({ action: 'license', licenseKey: key }),
    });
    announceChanged(pass);
    return 'builder';
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'BUILDER_PASS_UNAVAILABLE') transport = true;
  }

  if (inactive) throw new PassLicenseError('inactive', 'This license is not active.');
  if (transport) throw new PassLicenseError('unavailable', 'Could not reach the license service.');
  throw new PassLicenseError('invalid', 'This license key is not valid.');
}

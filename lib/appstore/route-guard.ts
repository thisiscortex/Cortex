import { NextResponse } from 'next/server';
import {
  enginePackageFor,
  PackageSourceError,
  resolveInstallPackage,
  type ResolvedAppPackage,
} from './package-source';
import { requireActiveAppStoreSubscription } from '../appstore-subscription';

/**
 * Shared guards for the manifest-driven App Store routes.
 *
 * Installed packages resolve without network; a first install resolves
 * through the signed registry. Existing product-specific routes remain in
 * place until each product is migrated to this common contract.
 *
 * These bodies used to live in `app/api/appstore/apps/[id]/_shared.ts`, and
 * that file still re-exports them so every existing import keeps working. They
 * moved here when `/api/file-preview/*` — a route that is about a document
 * rather than about one app id — needed the same entitlement check. A guard
 * reachable only from inside one route folder is a guard the next caller
 * copies.
 */

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export type GuardFailure = { failed: true; response: NextResponse };
export type GuardSuccess = { failed: false; app: ResolvedAppPackage };

export async function guard(idParam: string): Promise<GuardFailure | GuardSuccess> {
  try {
    await requireActiveAppStoreSubscription();
  } catch (error) {
    const code = (error as { code?: string }).code === 'subscription_required'
      ? 'subscription_required'
      : 'subscription_unavailable';
    return {
      failed: true,
      response: json(
        { error: error instanceof Error ? error.message : 'A subscription is required.', code },
        code === 'subscription_required' ? 402 : 503,
      ),
    };
  }

  try {
    const runtime = enginePackageFor(idParam);
    if (runtime.handled) {
      if ('error' in runtime) throw runtime.error;
      return { failed: false, app: runtime.app };
    }
    return { failed: false, app: await resolveInstallPackage(idParam) };
  } catch (error) {
    if (error instanceof PackageSourceError) {
      return { failed: true, response: json({ error: error.message, code: error.code }, 404) };
    }
    return {
      failed: true,
      response: json(
        { error: error instanceof Error ? error.message : 'That app id is invalid.', code: 'invalid_app_id' },
        400,
      ),
    };
  }
}

import { NextResponse } from 'next/server';
import { isUserInterfaceRequest } from '@/lib/builder/guard';
import {
  adoptCapturedAppStoreLicense,
  createAppStoreCheckout,
  getAppStoreProStatus,
  getAppStoreSubscriptionStatus,
  requireActiveAppStoreSubscription,
  getCortexPassLicenseState,
  redeemAppStoreReceipt,
  removeAppStoreSubscription,
} from '@/lib/appstore-subscription';
import { appendInstallLog } from '@/lib/install-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function diagnosticError(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== undefined && current !== null && parts.length < 5 && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      const message = current.message.replace(/[\r\n]+/g, ' ').slice(0, 1_000);
      parts.push(`${current.name}: ${message}`);
      current = current.cause;
    } else {
      parts.push(String(current).replace(/[\r\n]+/g, ' ').slice(0, 1_000));
      break;
    }
  }
  return parts.join(' <- caused by ');
}

export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  if (query.get('gate') === '1') {
    const requestedAppId = query.get('appId');
    const appId = requestedAppId && /^[a-z0-9][a-z0-9-]{0,63}$/.test(requestedAppId)
      ? requestedAppId
      : null;
    try {
      return NextResponse.json(await requireActiveAppStoreSubscription(), {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    } catch (error) {
      if (appId) appendInstallLog(appId, 'open', `subscription gate diagnostic: ${diagnosticError(error)}`);
      const code = (error as { code?: string }).code === 'subscription_required'
        ? 'subscription_required'
        : 'subscription_unavailable';
      return NextResponse.json(
        {
          error: error instanceof Error ? error.message : 'Could not verify App Store access.',
          code,
        },
        {
          status: code === 'subscription_required' ? 402 : 503,
          headers: { 'Cache-Control': 'private, no-store, max-age=0' },
        },
      );
    }
  }

  const force = query.get('refresh') === '1';
  // `scope=access` is Cortex access (Cortex Pass or Builder Pass), which the access
  // gate reads. Everything else — the storefront, paid app windows — needs the product's
  // App Store pass (the Builder Pass on Cortex, the product's own pass elsewhere).
  if (query.get('scope') === 'cortex') {
    return NextResponse.json(await getCortexPassLicenseState({ force }), {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  }
  const status = query.get('scope') === 'access'
    ? await getAppStoreSubscriptionStatus({ force })
    : await getAppStoreProStatus({ force });
  return NextResponse.json(status, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  });
}

export async function POST(req: Request) {
  try {
    const raw = await req.text();
    const body = raw ? await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'The App Store subscription request is invalid.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
      );
    }
    if (body?.action === 'remove') {
      // Removing a license is the user's own click, never the MCP child or another page.
      if (!isUserInterfaceRequest(req) || Object.keys(body).length !== 1) {
        return NextResponse.json(
          { error: 'Removing the license needs the Cortex settings.' },
          { status: 403, headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
        );
      }
      return NextResponse.json(await removeAppStoreSubscription(), {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    }
    if (body?.action === 'receipt') {
      return NextResponse.json(await redeemAppStoreReceipt(body.receiptId), {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    }
    if (body?.action === 'license') {
      return NextResponse.json(await adoptCapturedAppStoreLicense(body.licenseId), {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    }
    if (body?.action !== undefined && body.action !== 'checkout') {
      return NextResponse.json(
        { error: 'The App Store subscription action is invalid.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
      );
    }
    if (body?.action === undefined && Object.keys(body).length !== 0) {
      return NextResponse.json(
        { error: 'The App Store subscription action is invalid.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
      );
    }
    return NextResponse.json(await createAppStoreCheckout(), {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not start Whop checkout.' },
      {
        status: 503,
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      },
    );
  }
}

import { NextResponse } from 'next/server';
import { isUserInterfaceRequest } from '@/lib/builder/guard';
import {
  adoptCapturedAppStoreLicense,
  createAppStoreCheckout,
  getAppStoreProStatus,
  getAppStoreSubscriptionStatus,
  getCortexPassLicenseState,
  redeemAppStoreReceipt,
  removeAppStoreSubscription,
} from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const force = params.get('refresh') === '1';
  // `scope=access` is Cortex access (Cortex Pass or Builder Pass), which the access
  // gate reads. Everything else — the storefront, paid app windows — needs the Builder Pass.
  if (params.get('scope') === 'cortex') {
    return NextResponse.json(await getCortexPassLicenseState({ force }), {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  }
  const status = params.get('scope') === 'access'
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

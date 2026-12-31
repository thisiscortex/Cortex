import { NextResponse } from 'next/server';
import { stopCortexPassRenewalForBuilderPass } from '@/lib/appstore-subscription';
import { exactObject, isUserInterfaceRequest, jsonBody } from '@/lib/builder/guard';
import {
  activateBuilderPass,
  createBuilderPassCheckout,
  getBuilderPassStatus,
  redeemBuilderPassReceipt,
  removeBuilderPass,
} from '@/lib/builder/builder-pass';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The pass is a license, not a Builder feature: it also unlocks Cortex itself
// (the access gate sells it), so it works before Cortex Builder is installed.
async function withPass<T>(run: () => Promise<T>): Promise<NextResponse> {
  try {
    return NextResponse.json(await run());
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Builder Pass request failed', ...(typeof code === 'string' ? { code } : {}) },
      { status: 400 },
    );
  }
}

export async function GET(req: Request) {
  const force = new URL(req.url).searchParams.get('refresh') === '1';
  return withPass(async () => getBuilderPassStatus({ force }));
}

// Entering or removing a license is the user's act, so only a click in the
// Builder studio may do it — never the MCP child or another page on this port.
function requireStudio(req: Request): NextResponse | null {
  return isUserInterfaceRequest(req)
    ? null
    : NextResponse.json({ error: 'Changing the Builder Pass needs the Builder studio', code: 'BUILDER_PASS_REQUIRES_STUDIO' }, { status: 403 });
}

export async function POST(req: Request) {
  const denied = requireStudio(req);
  if (denied) return denied;
  return withPass(async () => {
    const raw = await jsonBody(req);
    // Bought in the Cortex browser like Cortex Pro: checkout link, then the receipt.
    if (raw && typeof raw === 'object' && (raw as { action?: unknown }).action === 'checkout') {
      const body = exactObject<{ action: 'checkout'; interval?: unknown }>(raw, ['action', 'interval']);
      return createBuilderPassCheckout(body.interval);
    }
    if (raw && typeof raw === 'object' && (raw as { action?: unknown }).action === 'receipt') {
      const body = exactObject<{ action: 'receipt'; receiptId?: unknown }>(raw, ['action', 'receiptId']);
      const status = await redeemBuilderPassReceipt(body.receiptId);
      // The pass includes Cortex access, so a Cortex Pass bought earlier stops renewing.
      await stopCortexPassRenewalForBuilderPass();
      return status;
    }
    // A license found by Whop purchase recovery (the access gate's Restore purchase).
    if (raw && typeof raw === 'object' && (raw as { action?: unknown }).action === 'license') {
      const body = exactObject<{ action: 'license'; licenseKey?: unknown }>(raw, ['action', 'licenseKey']);
      const status = await activateBuilderPass(body.licenseKey);
      await stopCortexPassRenewalForBuilderPass();
      return status;
    }
    if (raw && typeof raw === 'object' && (raw as { action?: unknown }).action === 'remove') {
      exactObject<{ action: 'remove' }>(raw, ['action']);
      return removeBuilderPass();
    }
    throw new Error('Unsupported Builder Pass request');
  });
}

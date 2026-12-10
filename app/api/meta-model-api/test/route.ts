import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { NextResponse } from 'next/server';
import { metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { probeMetaModelApi } from '@/lib/meta-model-api/client';
import { invalidateAgentModelCatalog } from '@/lib/agent-models';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), ok: false, code: 'meta_request_forbidden', error: 'Meta connection checks must be requested from Cortex.' }, { status: 403 });
  }
  if (!metaModelApiFeatureEnabled()) {
    return NextResponse.json({
      enabled: false,
      ok: false,
      code: 'meta_disabled',
      error: `Meta has not been turned on for this ${ACTIVE_PRODUCT_PROFILE.marketingName} app yet.`,
    }, { status: 409 });
  }
  try {
    const probe = await probeMetaModelApi();
    invalidateAgentModelCatalog('meta');
    return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), ok: true, models: probe.models });
  } catch (error: any) {
    return NextResponse.json({
      enabled: metaModelApiFeatureEnabled(),
      ok: false,
      error: error?.message || 'Could not connect to Meta. Please try again.',
      code: typeof error?.code === 'string' ? error.code : 'meta_request_failed',
    }, { status: error?.status || 502 });
  }
}

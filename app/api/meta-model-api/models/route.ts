import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { NextResponse } from 'next/server';
import { metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { probeMetaModelApi } from '@/lib/meta-model-api/client';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), code: 'meta_request_forbidden', error: 'Meta models must be requested from Cortex.' }, { status: 403 });
  }
  if (!metaModelApiFeatureEnabled()) {
    return NextResponse.json({
      enabled: false,
      code: 'meta_disabled',
      error: `Meta has not been turned on for this ${ACTIVE_PRODUCT_PROFILE.marketingName} app yet.`,
    }, { status: 409 });
  }
  try {
    const probe = await probeMetaModelApi();
    return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), models: probe.models });
  } catch (error: any) {
    return NextResponse.json({
      enabled: metaModelApiFeatureEnabled(),
      error: error?.message || 'Could not load Meta models. Please try again.',
      code: typeof error?.code === 'string' ? error.code : 'meta_request_failed',
    }, { status: error?.status || 502 });
  }
}

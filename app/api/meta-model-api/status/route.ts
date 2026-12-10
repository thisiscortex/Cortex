import { NextResponse } from 'next/server';
import { metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { metaModelApiStatus } from '@/lib/meta-model-api/client';
import { metaAccessMode } from '@/lib/meta-model-api/access-mode';
import { museCodeStatus } from '@/lib/meta-model-api/muse-code-host';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ code: 'meta_request_forbidden', error: 'Meta status must be requested from Cortex.' }, { status: 403 });
  }
  const mode = metaAccessMode();
  if (!metaModelApiFeatureEnabled()) {
    return NextResponse.json({ enabled: false, mode, configured: false, source: mode === 'subscription' ? 'subscription' : 'none' });
  }
  if (mode === 'subscription') {
    const muse = await museCodeStatus();
    return NextResponse.json({
      enabled: metaModelApiFeatureEnabled(), mode,
      configured: muse.connected, source: 'subscription',
      muse,
    });
  }
  return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), mode, ...metaModelApiStatus() });
}

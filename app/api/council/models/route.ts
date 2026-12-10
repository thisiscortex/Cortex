import { NextResponse } from 'next/server';
import { listCouncilProviders } from '@/lib/council/config';
import { loadSettings } from '@/lib/settings';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/council/models — provider connection state + live model catalogs for
// the pre-run picker, plus the saved roster/chairman and default provider so the
// UI can pre-select sensible defaults.
export async function GET(req: Request) {
  // Listing every provider includes a Meta catalog probe whenever the feature
  // is enabled. Require the same Cortex loopback intent even if the user will
  // ultimately choose only established Council members.
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({
      code: 'council_request_forbidden',
      error: 'Council models must be requested from Cortex.',
    }, { status: 403 });
  }
  try {
    const settings = loadSettings();
    const providers = await listCouncilProviders();
    return NextResponse.json({
      providers,
      defaultProvider: settings.defaultProvider,
      saved: settings.council,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to list council providers.' }, { status: 400 });
  }
}

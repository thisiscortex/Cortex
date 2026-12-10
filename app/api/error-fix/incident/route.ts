import { NextResponse } from 'next/server';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import { diagnosticId } from '@/lib/self-debug/schema';
import { normalizeFeatureTarget } from '@/lib/self-debug/features';
import { captureExistingFeature, captureUnknownFeature } from '@/lib/self-debug/feature-adapters';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isTrustedMetaModelApiRequest(request)) return NextResponse.json({ error: 'Diagnostic snapshots must be requested from Cortex.' }, { status: 403 });
  const query = new URL(request.url).searchParams;
  const epoch = query.get('epoch');
  const target = normalizeFeatureTarget({ feature: query.get('feature'), appId: query.get('appId'),
    pageId: query.get('pageId') || 'unavailable', epoch: epoch === null ? null : Number(epoch),
    operationId: query.get('operationId'), provider: query.get('provider'), slug: query.get('slug'), sessionId: query.get('sessionId') });
  if (!target) return NextResponse.json({ error: 'A valid feature target is required.' }, { status: 400 });
  const id = query.get('incidentId');
  if (id && !diagnosticId(id)) return NextResponse.json({ error: 'Invalid incident identity.' }, { status: 400 });
  try {
    const incident = id ? captureExistingFeature({ version: 2, incidentId: id, target, capturedAt: Date.now() }) : captureUnknownFeature(target);
    return NextResponse.json({ incident }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) { return NextResponse.json({ error: error.message }, { status: error.status || 503 }); }
}

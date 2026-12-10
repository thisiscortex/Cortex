import { NextResponse } from 'next/server';
import { deleteStoredMetaApiKey, metaModelApiFeatureEnabled, metaModelApiCredentialStatus, saveMetaApiKey } from '@/lib/meta-model-api/config';
import { resetMetaCredentialProxy } from '@/lib/meta-model-api/proxy';
import { invalidateAgentModelCatalog } from '@/lib/agent-models';
import { isTrustedMetaModelApiRequest, readMetaModelApiConfigBody } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), ...metaModelApiCredentialStatus() });
}

export async function POST(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ error: 'Meta setup must be requested from Cortex.' }, { status: 403 });
  }
  let body: Record<string, unknown>;
  try {
    body = await readMetaModelApiConfigBody(req);
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Invalid JSON body.' }, { status: error?.status || 400 });
  }
  try {
    const status = saveMetaApiKey(body.apiKey);
    await resetMetaCredentialProxy();
    invalidateAgentModelCatalog('meta');
    return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), ...status });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not save your Meta key.' }, { status: error?.status || 500 });
  }
}

export async function DELETE(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ error: 'Meta setup must be requested from Cortex.' }, { status: 403 });
  }
  try {
    deleteStoredMetaApiKey();
    await resetMetaCredentialProxy();
    invalidateAgentModelCatalog('meta');
    return NextResponse.json({ enabled: metaModelApiFeatureEnabled(), ...metaModelApiCredentialStatus() });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not remove your Meta key.' }, { status: error?.status || 500 });
  }
}

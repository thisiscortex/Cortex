import { NextResponse } from 'next/server';
import { metaAccessMode, saveMetaAccessMode } from '@/lib/meta-model-api/access-mode';
import { isTrustedMetaModelApiRequest, readMetaModelApiConfigBody } from '@/lib/meta-model-api/request-security';
import { invalidateAgentModelCatalog } from '@/lib/agent-models';
import { closeMuseCodeHosts } from '@/lib/meta-model-api/muse-code-host';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ mode: metaAccessMode() });
}

export async function POST(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ error: 'Meta setup must be requested from Cortex.' }, { status: 403 });
  }
  try {
    const body = await readMetaModelApiConfigBody(req);
    const mode = saveMetaAccessMode(body.mode);
    invalidateAgentModelCatalog('meta');
    await closeMuseCodeHosts();
    return NextResponse.json({ mode });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not save the Meta access mode.' }, { status: error?.status || 500 });
  }
}

import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { NextResponse } from 'next/server';
import { cancelMuseLogin, getMuseLogin, startMuseLogin } from '@/lib/meta-model-api/muse-code-login';
import { metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { isTrustedMetaModelApiRequest, readMetaModelApiConfigBody } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function GET(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) return NextResponse.json({ error: 'Meta sign-in must be requested from Cortex.' }, { status: 403, headers });
  const id = new URL(req.url).searchParams.get('id');
  const login = id ? getMuseLogin(id) : null;
  return login ? NextResponse.json(login, { headers })
    : NextResponse.json({ error: 'Sign-in session not found. Start sign-in again.' }, { status: id ? 404 : 400, headers });
}

export async function POST(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) return NextResponse.json({ error: 'Meta sign-in must be requested from Cortex.' }, { status: 403, headers });
  try {
    const body = await readMetaModelApiConfigBody(req);
    if (body.action === 'stop' && typeof body.id === 'string') {
      const login = await cancelMuseLogin(body.id);
      return login ? NextResponse.json(login, { headers }) : NextResponse.json({ error: 'Sign-in session not found.' }, { status: 404, headers });
    }
    if (body.action !== 'start') return NextResponse.json({ error: 'Unsupported sign-in action.' }, { status: 400, headers });
    if (!metaModelApiFeatureEnabled()) return NextResponse.json({ error: `Meta is not enabled in this ${ACTIVE_PRODUCT_PROFILE.marketingName} app.`, code: 'meta_disabled' }, { status: 409, headers });
    return NextResponse.json(startMuseLogin(), { headers });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not start Meta sign-in.' }, { status: error?.status || 500, headers });
  }
}

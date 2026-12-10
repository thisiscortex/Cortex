import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { readBrainSelection, setBrainSelection } from '@/lib/perspectives/session';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';
import { isPerspectiveRef } from '@/lib/perspectives/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function providerFor(req: Request) {
  return normalizeEngineKind(new URL(req.url).searchParams.get('provider'));
}

function errorResponse(error: unknown) {
  const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 500;
  return NextResponse.json({ error: error instanceof Error && !('code' in error) ? error.message : 'Could not read Brain state.' }, { status });
}

function historyQuery(req: Request) {
  const params = new URL(req.url).searchParams;
  const integer = (name: string, max = Number.MAX_SAFE_INTEGER) => {
    const value = params.get(name);
    if (value === null) return undefined;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max || (name === 'historyLimit' && Number(value) < 1)) {
      throw Object.assign(new Error(`Invalid ${name}.`), { status: 400 });
    }
    return Number(value);
  };
  const before = integer('historyBefore'), after = integer('historyAfter'), limit = integer('historyLimit', 100);
  const cursor = params.get('historyCursor') ?? undefined;
  if (before !== undefined && after !== undefined && before < after) throw Object.assign(new Error('Invalid history range.'), { status: 400 });
  if (cursor !== undefined && (!cursor || cursor.length > 512 || !/^[A-Za-z0-9_.:-]+$/.test(cursor))) throw Object.assign(new Error('Invalid historyCursor.'), { status: 400 });
  return { before, after, limit, cursor };
}

export async function GET(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  const provider = providerFor(req);
  if (!provider) return NextResponse.json({ error: 'provider must name a local Cortex provider' }, { status: 400 });
  const { slug, sessionId } = await params;
  try { return NextResponse.json(readBrainSelection(provider, slug, sessionId, historyQuery(req)), { headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return errorResponse(error); }
}

export async function PUT(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  if (!isTrustedPerspectiveMutation(req)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403 });
  const provider = providerFor(req);
  if (!provider) return NextResponse.json({ error: 'provider must name a local Cortex provider' }, { status: 400 });
  const body = await req.json().catch(() => null);
  const ref = body?.ref === null ? null : isPerspectiveRef(body?.ref) ? body.ref : undefined;
  if (ref === undefined) return NextResponse.json({ error: 'ref must be null or a valid { id, revision }.' }, { status: 400 });
  const { slug, sessionId } = await params;
  try {
    return NextResponse.json(setBrainSelection(provider, slug, sessionId, ref), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error); }
}

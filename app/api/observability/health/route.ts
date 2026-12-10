import { timingSafeEqual } from 'node:crypto';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const token = process.env.ELECTRON_OBSERVABILITY_TOKEN;
  const supplied = request.headers.get('authorization');
  const expected = token ? `Bearer ${token}` : null;
  if (!expected || !supplied || request.headers.has('origin') || Buffer.byteLength(supplied) !== Buffer.byteLength(expected)
    || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return new Response(null, { status: 403 });
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}

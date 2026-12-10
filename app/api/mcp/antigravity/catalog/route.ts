import { NextResponse } from 'next/server';
import { AntigravityCatalogError, listAntigravityMcpCatalog } from '@/lib/antigravity-mcp-catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const query = (new URL(request.url).searchParams.get('q') || '').trim();
  if (query.length > 200) return NextResponse.json({ error: 'Search is too long' }, { status: 400 });
  try {
    return NextResponse.json({ entries: await listAntigravityMcpCatalog(query) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const failure = error instanceof AntigravityCatalogError ? error : new AntigravityCatalogError('catalog_unavailable');
    return NextResponse.json({ error: failure.message, code: failure.code }, { status: failure.code === 'desktop_unavailable' ? 503 : 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

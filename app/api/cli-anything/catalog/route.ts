import { NextResponse } from 'next/server';
import { getCliAnythingCatalog } from '@/lib/cli-anything/catalog';
import { isTrustedCliAnythingRequest } from '@/lib/cli-anything/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isTrustedCliAnythingRequest(request)) {
    return NextResponse.json({ error: 'CLI-Anything catalog must be requested by Cortex.' }, { status: 403 });
  }
  const url = new URL(request.url);
  const refresh = url.searchParams.get('refresh') === '1';
  const query = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 120);
  const category = (url.searchParams.get('category') || '').trim().toLowerCase().slice(0, 80);
  const snapshot = await getCliAnythingCatalog({ refresh });
  const items = snapshot.items.filter((item) => (!query
    || `${item.id} ${item.displayName} ${item.description} ${item.category}`.toLowerCase().includes(query))
    && (!category || item.category.toLowerCase() === category));
  return NextResponse.json({ ...snapshot, items }, {
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

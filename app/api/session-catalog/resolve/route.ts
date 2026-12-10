import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import {
  readSessionCatalog,
  refreshSessionCatalog,
  resolveSessionCatalogRows,
  SessionCatalogPageError,
} from '@/lib/session-catalog/service';
import type { SessionCatalogResolveRef } from '@/lib/session-catalog/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(value: unknown, init?: ResponseInit): NextResponse {
  const response = NextResponse.json(value, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/** Resolve bounded, visible catalog metadata for session-pin and active-row overlays. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as { provider?: unknown; refs?: unknown } | null;
    const provider = normalizeEngineKind(typeof body?.provider === 'string' ? body.provider : null);
    if (!provider || !Array.isArray(body?.refs)) {
      return json({ error: 'provider and refs are required', code: 'invalid_request' }, { status: 400 });
    }
    if (!readSessionCatalog(provider)) await refreshSessionCatalog(provider);
    return json(resolveSessionCatalogRows({
      provider,
      refs: body.refs as SessionCatalogResolveRef[],
    }));
  } catch (error) {
    if (error instanceof SessionCatalogPageError) {
      return json({ error: error.message, code: error.code }, { status: error.status });
    }
    return json({
      error: error instanceof Error ? error.message : 'Could not resolve session catalog rows',
      code: 'catalog_unavailable',
    }, { status: 503 });
  }
}

import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { prepareSessionForkRequest, SessionForkServiceError } from '@/lib/session-fork/service';
import { SessionForkRequestStoreError } from '@/lib/session-fork/request-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const sourceProvider = normalizeEngineKind(typeof body?.sourceProvider === 'string' ? body.sourceProvider : null);
  const targetProvider = normalizeEngineKind(typeof body?.targetProvider === 'string' ? body.targetProvider : null);
  if (!sourceProvider || !targetProvider) {
    return NextResponse.json({ error: 'A supported source and target provider are required.', code: 'fork_request_invalid' }, { status: 400 });
  }
  try {
    const prepared = prepareSessionForkRequest({
      sourceProvider,
      sourceSlug: typeof body?.sourceSlug === 'string' ? body.sourceSlug : '',
      sourceSessionId: typeof body?.sourceSessionId === 'string' ? body.sourceSessionId : '',
      targetProvider,
      clientRequestId: typeof body?.clientRequestId === 'string' ? body.clientRequestId : '',
      cutoff: body?.cutoff,
    });
    return NextResponse.json(prepared, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionForkRequestStoreError) {
      const status = error.code === 'idempotency_conflict' ? 409 : error.code === 'invalid_request' ? 400 : 503;
      return NextResponse.json({ error: error.message, code: `fork_${error.code}` }, { status });
    }
    if (error instanceof SessionForkServiceError) {
      const status = error.code === 'conflict' || error.code === 'source_changed' ? 409
        : error.code === 'source_active' ? 422
          : error.code === 'invalid_request' ? 400 : 404;
      return NextResponse.json({ error: error.message, code: `fork_${error.code}` }, { status });
    }
    return NextResponse.json({ error: 'The fork draft could not be prepared.', code: 'fork_prepare_failed' }, { status: 503 });
  }
}

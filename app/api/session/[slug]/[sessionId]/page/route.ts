import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import {
  readSessionOpeningPreview,
  SessionTranscriptPageServiceError,
} from '@/lib/session-transcripts/page-service';

import { sessionTranscriptPageHttp } from '@/lib/session-transcripts/page-http';
import { withSessionDiagnostics, diagnosticErrorCode } from '@/lib/self-debug/server';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Worker-backed page route for the three Codex-format local transcript stores. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  return withSessionDiagnostics(req, async () => {
  const { slug, sessionId } = await params;
  const url = new URL(req.url);
  try {
    const provider = normalizeEngineKind(url.searchParams.get('provider'));
    if (provider && chatLockForTarget({ provider, slug, sessionId })) {
      readChatLockConversation({ provider, slug, sessionId });
    }
    if (url.searchParams.get('preview') === '1' && !url.searchParams.has('cursor')) {
      const preview = await readSessionOpeningPreview({ provider, slug, sessionId });
      return preview
        ? NextResponse.json(preview, { headers: { 'Cache-Control': 'no-store' } })
        : new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }
    return await sessionTranscriptPageHttp({
      provider,
      slug,
      sessionId,
      cursor: url.searchParams.get('cursor'),
      limit: url.searchParams.get('limit'),
      direction: url.searchParams.get('direction'),
      preview: url.searchParams.get('preview'),
      signal: req.signal,
    }, req.headers.get('if-none-match'));
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    if (error instanceof SessionTranscriptPageServiceError) {
      diagnosticErrorCode(error.code);
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (typeof (error as { status?: unknown })?.status === 'number') {
      const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'session_unavailable';
      diagnosticErrorCode(code);
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'The transcript page is unavailable.', code },
        { status: (error as { status: number }).status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    diagnosticErrorCode('page_worker_unavailable');
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'The transcript page could not be read.', code: 'page_worker_unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  });
}

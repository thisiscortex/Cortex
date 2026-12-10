import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { readBoundedJsonObject } from '@/lib/meta-model-api/request-security';
import {
  MAX_FEEDBACK_DESCRIPTION_CHARS,
  SESSION_FEEDBACK_INTENT_HEADER,
  SessionFeedbackError,
  sendSessionFeedback,
} from '@/lib/session-feedback/send-feedback';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = MAX_FEEDBACK_DESCRIPTION_CHARS * 4 + 1024;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  // A custom header plus JSON makes this a non-simple request, so another
  // origin cannot trigger a send (and a transcript upload) through the browser.
  if (request.headers.get(SESSION_FEEDBACK_INTENT_HEADER) !== '1') {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const { slug, sessionId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await readBoundedJsonObject(request, MAX_BODY_BYTES, 'Feedback');
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 400;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid request.' }, { status });
  }

  const provider = normalizeEngineKind(typeof body.provider === 'string' ? body.provider : null);
  if (!provider) {
    return NextResponse.json({ error: 'A supported local provider is required.' }, { status: 400 });
  }
  if (typeof body.description !== 'string') {
    return NextResponse.json({ error: 'Describe the issue.' }, { status: 400 });
  }

  try {
    const result = await sendSessionFeedback({
      provider,
      slug,
      sessionId,
      description: body.description,
      includeTranscript: body.includeTranscript !== false,
    });
    return NextResponse.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionFeedbackError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error('[session-feedback] unexpected error', error);
    return NextResponse.json({ error: 'The feedback could not be sent.' }, { status: 500 });
  }
}

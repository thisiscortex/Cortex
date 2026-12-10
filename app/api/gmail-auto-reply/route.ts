import { NextResponse } from 'next/server';
import { controlGmailAutoReply, gmailAutoReplyRuntime, gmailAutoReplyStatus } from '@/lib/gmail-auto-reply/runtime';
import { GmailAutoReplyError } from '@/lib/gmail-auto-reply/worker';
import { isTrustedLoopbackIntentRequest, readBoundedJsonObject } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

function trusted(request: Request) {
  return isTrustedLoopbackIntentRequest(request, 'x-cortex-gmail-auto-reply', '1');
}

function failed(error: unknown) {
  const failure = error as { code?: unknown; status?: unknown } | null;
  const code = failure?.code;
  if (typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code)) {
    return json({ error: code }, error instanceof GmailAutoReplyError ? 409 : 502);
  }
  if (typeof failure?.status === 'number' && [400, 413, 415].includes(failure.status)) {
    return json({ error: 'invalid_request' }, failure.status);
  }
  return json({ error: 'gmail_auto_reply_unavailable' }, 500);
}

export async function GET(request: Request) {
  if (!trusted(request)) return json({ error: 'forbidden' }, 403);
  try {
    return json(await gmailAutoReplyStatus());
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request) {
  if (!trusted(request)) return json({ error: 'forbidden' }, 403);
  try {
    const body = await readBoundedJsonObject(request, 2 * 1024 * 1024, 'Gmail Auto-Reply');
    const app = gmailAutoReplyRuntime();
    if (body.action === 'preview') return json({ preview: await app.preview(body.rules ?? (await app.worker.state()).rules, request.signal) });
    if (typeof body.action !== 'string' || !['save', 'provider', 'source', 'connect', 'enable', 'disable'].includes(body.action)) {
      return json({ error: 'invalid_action' }, 400);
    }
    return json(await controlGmailAutoReply(body.action, { rules: body.rules, provider: body.provider, source: body.source }));
  } catch (error) {
    return failed(error);
  }
}

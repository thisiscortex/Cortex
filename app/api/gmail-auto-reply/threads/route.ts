import { NextResponse } from 'next/server';
import { gmailAutoReplyAppInstalled } from '@/lib/gmail-auto-reply/app';
import { controlGmailAutoReply, gmailAutoReplyThreads } from '@/lib/gmail-auto-reply/runtime';
import { isTrustedLoopbackIntentRequest, readBoundedJsonObject } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

function failed(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'thread_not_found') return json({ error: code }, 404);
  if (code === 'invalid_thread') return json({ error: 'invalid_request' }, 400);
  return json({ error: 'gmail_auto_reply_unavailable' }, 500);
}

function refused(request: Request) {
  if (!isTrustedLoopbackIntentRequest(request, 'x-cortex-gmail-auto-reply', '1')) return json({ error: 'forbidden' }, 403);
  if (!gmailAutoReplyAppInstalled()) return json({ error: 'app_not_installed' }, 409);
  return null;
}

/**
 * The Gmail threads Auto-Reply answered or held for review, for the sidebar's
 * Auto-reply tab: `GET` lists them (newest first), `GET ?id=<threadId>` reads
 * one. The add-on's MCP reads the same journal through the host bridge.
 */
export async function GET(request: Request) {
  const refusal = refused(request);
  if (refusal) return refusal;
  const id = new URL(request.url).searchParams.get('id');
  try {
    return json(await gmailAutoReplyThreads(id === null ? {} : { threadId: id }));
  } catch (error) {
    return failed(error);
  }
}

/** `POST {action: 'resolve', threadId, messageId}` clears a held message's review flag. Nothing is sent. */
export async function POST(request: Request) {
  const refusal = refused(request);
  if (refusal) return refusal;
  try {
    const body = await readBoundedJsonObject(request, 4 * 1024, 'Gmail thread');
    if (body.action !== 'resolve') return json({ error: 'invalid_request' }, 400);
    return json(await controlGmailAutoReply('resolve', { threadId: body.threadId, messageId: body.messageId }));
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && [400, 413, 415].includes(status)) return json({ error: 'invalid_request' }, status);
    return failed(error);
  }
}

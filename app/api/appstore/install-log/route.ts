import { NextResponse } from 'next/server';
import { assertSafeAppId } from '@/lib/appstore/fs';
import { appendInstallLog } from '@/lib/install-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_CHARS = 8_192;
const MAX_MESSAGE_CHARS = 2_000;

/** A renderer-side failure, recorded for support. It changes nothing but the log. */
export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  if (origin) {
    let host: string | null = null;
    try { host = new URL(origin).host; } catch { /* a malformed Origin is a mismatch */ }
    if (host !== req.headers.get('host')) {
      return NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });
    }
  }
  const text = await req.text();
  if (text.length > MAX_BODY_CHARS) return NextResponse.json({ error: 'Request too large.' }, { status: 413 });
  let body: { productId?: unknown; message?: unknown } | null = null;
  try { body = JSON.parse(text); } catch { /* answered below */ }
  if (!body || typeof body.message !== 'string' || !body.message.trim() || typeof body.productId !== 'string') {
    return NextResponse.json({ error: 'productId and message are required.' }, { status: 400 });
  }
  try { assertSafeAppId(body.productId, 'product id'); } catch {
    return NextResponse.json({ error: 'Invalid product id.' }, { status: 400 });
  }
  // One line per report: a message cannot forge a later log entry.
  const message = body.message.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_CHARS);
  appendInstallLog(body.productId, 'ui', `error shown: ${message}`);
  return NextResponse.json({ ok: true });
}

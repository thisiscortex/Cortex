import { NextResponse } from 'next/server';
import { updateLocalTtsLease } from '@/lib/voice/tts-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 256;

/** Keep the warm local Pocket process only while a renderer voice session owns it. */
export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) {
    return NextResponse.json({ error: 'Cross-origin voice lease' }, { status: 403 });
  }
  const reader = req.body?.getReader();
  if (!reader) return NextResponse.json({ error: 'Missing body' }, { status: 400 });
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return NextResponse.json({ error: 'Body too large' }, { status: 413 });
      }
      chunks.push(value);
    }
  } catch {
    return NextResponse.json({ error: 'Could not read body' }, { status: 400 });
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const action = body && typeof body === 'object' && 'action' in body ? body.action : null;
  const leaseId = body && typeof body === 'object' && 'leaseId' in body ? body.leaseId : null;
  if ((action !== 'keepalive' && action !== 'release') || typeof leaseId !== 'string'
    || !updateLocalTtsLease(action, leaseId)) {
    return NextResponse.json({ error: 'Invalid voice lease' }, { status: 400 });
  }
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}

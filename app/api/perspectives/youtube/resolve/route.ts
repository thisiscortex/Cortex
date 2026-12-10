import { NextResponse } from 'next/server';
import { resolveYoutubeSource } from '@/lib/perspectives/youtube';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

async function requestBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16 * 1024) {
        await reader.cancel();
        throw Object.assign(new Error('YouTube resolve request is too large.'), { status: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
}

export async function POST(request: Request) {
  try {
    const body = await requestBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'url')) {
      return NextResponse.json({ error: 'Provide only a YouTube url.' }, { status: 400, headers });
    }
    const url = (body as { url?: unknown }).url;
    if (typeof url !== 'string' || !url.trim() || url.length > 2048 || /[\x00-\x1f\x7f]/.test(url)) {
      return NextResponse.json({ error: 'url must be a nonempty YouTube URL or channel handle, at most 2048 characters.' }, { status: 400, headers });
    }
    return NextResponse.json(await resolveYoutubeSource(url.trim(), request.signal), { headers });
  } catch (error) {
    const status = (error as { status?: unknown })?.status === 413 ? 413 : 422;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not resolve this YouTube source.' }, { status, headers });
  }
}

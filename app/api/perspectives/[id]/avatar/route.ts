import { NextResponse } from 'next/server';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';
import { readPerspective, readPerspectiveAvatar, savePerspectiveAvatar } from '@/lib/perspectives/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const avatar = readPerspectiveAvatar(id);
    if (!avatar) return NextResponse.json({ error: 'Brain avatar not found.' }, { status: 404 });
    const body = avatar.bytes.buffer.slice(avatar.bytes.byteOffset, avatar.bytes.byteOffset + avatar.bytes.byteLength) as ArrayBuffer;
    return new Response(body, {
      headers: {
        'Content-Type': avatar.mimeType,
        'Content-Length': String(avatar.bytes.length),
        'Cache-Control': avatar.builtIn ? 'public, max-age=31536000, immutable' : 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Brain avatar not found.' }, { status: 404 });
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedPerspectiveMutation(req)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403 });
  const { id } = await params;
  try {
    if (!readPerspective(id)) return NextResponse.json({ error: 'Brain not found.' }, { status: 404 });
    const mimeType = req.headers.get('content-type')?.split(';')[0].trim();
    if (mimeType !== 'image/jpeg' && mimeType !== 'image/png' && mimeType !== 'image/webp') {
      return NextResponse.json({ error: 'Choose a JPEG, PNG, or WebP image.' }, { status: 415 });
    }
    const contentLength = Number(req.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > 1024 * 1024) {
      return NextResponse.json({ error: 'Avatar images must be 1 MB or smaller.' }, { status: 413 });
    }
    const bytes = new Uint8Array(await req.arrayBuffer());
    const perspective = savePerspectiveAvatar(id, { bytes, mimeType });
    if (!perspective) return NextResponse.json({ error: 'The avatar file is invalid or larger than 1 MB.' }, { status: 422 });
    return NextResponse.json({ perspective }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not update this avatar.' }, { status: 422 });
  }
}

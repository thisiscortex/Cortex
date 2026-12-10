import { NextResponse } from 'next/server';
import { visualizeRequestAllowed } from '@/lib/visualize/origin';
import { MAX_WEB_ARTIFACT_BYTES, registerWebArtifact } from '@/lib/web-artifacts/registry';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (!visualizeRequestAllowed(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw) > MAX_WEB_ARTIFACT_BYTES * 2 + 16 * 1024) throw new Error('Registration is too large');
    const body = JSON.parse(raw);
    return NextResponse.json(registerWebArtifact(body?.html, body?.messageId, body?.title));
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Website preview unavailable',
      code: 'web_artifact_unavailable',
    }, { status: 400 });
  }
}

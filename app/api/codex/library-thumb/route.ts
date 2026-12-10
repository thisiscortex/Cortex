import { NextResponse } from 'next/server';
import { codexFetchLibraryFile } from '@/lib/codex-web';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ESTUARY_PREFIX = 'https://chatgpt.com/backend-api/estuary/content';

// Proxy a pre-signed 256px library thumbnail (the thumbnail_url from
// global/search) so the side-chat image results render cheap previews without
// pulling full-size files. The URL is validated to the chatgpt.com estuary host
// before fetching — never an arbitrary destination (SSRF guard).
export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get('u') || '';
  if (!url.startsWith(ESTUARY_PREFIX)) {
    return NextResponse.json({ error: 'Invalid thumbnail url' }, { status: 400 });
  }
  try {
    const { contentType, buffer } = await codexFetchLibraryFile({ url });
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not load thumbnail' }, { status: 500 });
  }
}

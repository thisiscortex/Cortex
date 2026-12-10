import { NextResponse } from 'next/server';
import { codexFetchFile } from '@/lib/codex-web';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Proxy a ChatGPT image asset so the browser can render it in the transcript.
// The file bytes sit behind the Bearer token, so the browser can't load them
// directly — the GET conversation route points <img> tags here by file id.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // ChatGPT file ids look like file_<hex> / file-<hex>; keep it strict so this
  // proxy can't be coerced into fetching arbitrary backend paths.
  if (!/^file[-_][A-Za-z0-9]+$/.test(id)) {
    return NextResponse.json({ error: 'Invalid file id' }, { status: 400 });
  }

  try {
    const { contentType, buffer } = await codexFetchFile(id);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        // Files are immutable once uploaded; cache aggressively in the client.
        'Cache-Control': 'private, max-age=86400',
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not load file' }, { status: 500 });
  }
}

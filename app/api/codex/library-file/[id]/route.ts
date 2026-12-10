import { NextResponse } from 'next/server';
import { codexFetchLibraryFile } from '@/lib/codex-web';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Proxy a full ChatGPT library file (image or document) by its file id. The
// bytes sit behind the Bearer token, so the browser can't fetch them directly —
// the side-chat search points image downloads and document previews here.
// Served inline; the client anchor's `download` attribute forces a download.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^file[-_][A-Za-z0-9]+$/.test(id)) {
    return NextResponse.json({ error: 'Invalid file id' }, { status: 400 });
  }
  try {
    const { contentType, buffer } = await codexFetchLibraryFile({ fileId: id });
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': 'inline',
        // Library files are immutable once uploaded; cache in the client.
        'Cache-Control': 'private, max-age=86400',
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not load file' }, { status: 500 });
  }
}

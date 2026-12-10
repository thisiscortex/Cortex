import { NextResponse } from 'next/server';
import {
  getCookies,
  claudeFetchFile,
  claudeLoginRequiredPayload,
  isClaudeLoginRequiredError,
} from '@/lib/claude';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Proxy a Claude.ai image asset so the browser can render it in the transcript.
// Variant is "thumbnail" (default, small) or "preview" (larger). The org is
// resolved from cookies, so callers only need the file uuid.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ uuid: string }> },
) {
  const { uuid } = await params;
  if (!/^[a-f0-9-]{36}$/i.test(uuid)) {
    return NextResponse.json({ error: 'Invalid file id' }, { status: 400 });
  }

  const variant = new URL(req.url).searchParams.get('variant') === 'preview' ? 'preview' : 'thumbnail';

  try {
    const cookies = await getCookies();
    const orgId = cookies.lastActiveOrg;
    if (!orgId) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }

    const { contentType, buffer } = await claudeFetchFile(
      `/api/${orgId}/files/${uuid}/${variant}`,
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        // Files are immutable once uploaded; cache aggressively in the client.
        'Cache-Control': 'private, max-age=86400',
      },
    });
  } catch (e: any) {
    if (isClaudeLoginRequiredError(e)) {
      return NextResponse.json(claudeLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message || 'Could not load file' }, { status: 500 });
  }
}

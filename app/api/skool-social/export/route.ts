import fs from 'node:fs';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { SKOOL_PRODUCT_ID } from '@/lib/appstore';
import { resolveSkoolMembersCsvDownload, SkoolExportDownloadError } from '@/lib/skool-export-download';
import { loadSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The transcript-facing download boundary for the fixed per-group Skool CSV.
 * It does not accept a filesystem path and always rejects an email-bearing
 * artifact, even if an older sidecar export happened to create one.
 */
export async function GET(request: Request) {
  if (loadSettings().installedProducts[SKOOL_PRODUCT_ID] !== true) {
    return NextResponse.json({ error: 'Skool Social is not installed.' }, { status: 404, headers: NO_STORE });
  }

  try {
    const exportFile = resolveSkoolMembersCsvDownload(new URL(request.url).searchParams.get('group'));
    const stream = Readable.toWeb(fs.createReadStream(exportFile.file)) as ReadableStream<Uint8Array>;
    return new NextResponse(stream, {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${exportFile.filename}"`,
        'Content-Length': String(exportFile.size),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof SkoolExportDownloadError) {
      const status = error.code === 'invalid_group'
        ? 400
        : error.code === 'email_redacted_required'
          ? 409
          : 404;
      return NextResponse.json({ error: error.message, code: error.code }, { status, headers: NO_STORE });
    }
    return NextResponse.json({ error: 'Could not prepare that Skool CSV export.' }, { status: 500, headers: NO_STORE });
  }
}

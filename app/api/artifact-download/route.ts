import fs from 'node:fs';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { ArtifactDownloadError, resolveSandboxCsvArtifact } from '@/lib/artifact-download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** Serve only an explicitly linked, local, regular CSV artifact as a download. */
export async function GET(request: Request) {
  try {
    const artifact = resolveSandboxCsvArtifact(new URL(request.url).searchParams.get('path'));
    const stream = Readable.toWeb(fs.createReadStream(artifact.file)) as ReadableStream<Uint8Array>;
    return new NextResponse(stream, {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${artifact.filename}"`,
        'Content-Length': String(artifact.size),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof ArtifactDownloadError) {
      const status = error.code === 'invalid_artifact'
        ? 400
        : error.code === 'forbidden'
          ? 403
          : error.code === 'too_large'
            ? 413
            : 404;
      return NextResponse.json({ error: error.message, code: error.code }, { status, headers: NO_STORE });
    }
    return NextResponse.json({ error: 'Could not prepare that CSV download.' }, { status: 500, headers: NO_STORE });
  }
}

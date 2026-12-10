import { NextResponse } from 'next/server';
import { readComputerUsePreview } from '@/lib/computer-use-preview-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const entry = readComputerUsePreview(id);
  if (!entry) {
    return NextResponse.json(
      { error: 'Computer-use preview not found.', code: 'computer_use_preview_not_found' },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }
  return new NextResponse(new Uint8Array(entry.bytes), {
    status: 200,
    headers: {
      ...NO_STORE_HEADERS,
      'Content-Type': entry.mimeType,
      'Content-Disposition': 'inline',
      'Content-Length': String(entry.byteLength),
    },
  });
}

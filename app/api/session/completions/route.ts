import { NextResponse } from 'next/server';
import { readSessionCompletions } from '@/lib/session-completion-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseAfter(url: URL): number | null {
  const values = url.searchParams.getAll('after');
  if (values.length === 0) return null;
  if (values.length !== 1 || !/^(?:0|[1-9]\d*)$/.test(values[0])) throw new Error('after must be one non-negative integer');
  const after = Number(values[0]);
  if (!Number.isSafeInteger(after)) throw new Error('after must be one non-negative integer');
  return after;
}

/** Electron's read-only, no-store completion-feed bridge. */
export async function GET(req: Request) {
  try {
    return NextResponse.json(readSessionCompletions(parseAfter(new URL(req.url))), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json(
      { error: 'after must be one non-negative integer' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

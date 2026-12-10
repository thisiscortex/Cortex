import { NextResponse } from 'next/server';
import { readDiskSpace } from '@/lib/disk-space/read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

/** Free space on the volume(s) Cortex writes to: `{ freeBytes, totalBytes, level }`. Never contains a path. */
export async function GET(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });
  const reading = await readDiskSpace();
  return NextResponse.json(reading, { headers: { 'Cache-Control': 'no-store' } });
}

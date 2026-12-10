import { NextResponse } from 'next/server';
import { scanYoutubeChannel } from '@/lib/perspectives/youtube';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.channelUrl !== 'string') return NextResponse.json({ error: 'channelUrl is required' }, { status: 400 });
  try {
    return NextResponse.json(await scanYoutubeChannel(body.channelUrl), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not scan this YouTube channel' }, { status: 422 });
  }
}

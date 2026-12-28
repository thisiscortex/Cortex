import { NextResponse } from 'next/server';
import { installedCallbotApp } from '@/lib/callbot-config';
import { listCallbotSessions, readCallbotSession } from '@/lib/callbot-sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Call history of the installed CallBot; `?id=` returns one transcript. */
export async function GET(req: Request) {
  if (!installedCallbotApp()) return NextResponse.json({ installed: false, sessions: [] });
  const id = new URL(req.url).searchParams.get('id');
  if (id === null) return NextResponse.json({ installed: true, sessions: await listCallbotSessions() });
  const found = await readCallbotSession(id);
  if (!found) return NextResponse.json({ error: 'Call not found.' }, { status: 404 });
  return NextResponse.json(found);
}

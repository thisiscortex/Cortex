import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { findSessionForkLinks } from '@/lib/session-fork/target-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SESSION_IDS = 500;

/** Parents of the sessions the sidebar already lists. The caller names the ids,
 * so this never enumerates forks of sessions that Chat Lock has hidden. */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const input = body && typeof body === 'object' ? body as { provider?: unknown; sessionIds?: unknown } : {};
  const provider = normalizeEngineKind(typeof input.provider === 'string' ? input.provider : null);
  const sessionIds = input.sessionIds;
  if (!provider || !Array.isArray(sessionIds) || sessionIds.length > MAX_SESSION_IDS
    || !sessionIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 512)) {
    return NextResponse.json({ error: `A provider and at most ${MAX_SESSION_IDS} sessionIds are required.` }, { status: 400 });
  }
  const links = findSessionForkLinks({ provider, sessionIds: sessionIds as string[] });
  return NextResponse.json({ links }, { headers: { 'Cache-Control': 'no-store' } });
}

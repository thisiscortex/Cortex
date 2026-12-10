import { NextResponse } from 'next/server';
import { approvalTurnSessionId } from '@/lib/approval-registry';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { readCurrentSessionUsage } from '@/lib/usage/session-usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const token = request.headers.get('X-Cortex-Capability') || '';
  const sessionId = internalBrowserCapabilitySessionId(token, new URL(request.url).origin);
  const turn = turnId && sessionId && approvalTurnSessionId(turnId) === sessionId
    ? activeTurnSnapshot(turnId) : null;
  if (!turn || turn.stopRequested) return NextResponse.json({ error: 'Current-session usage requires an active provider turn.' }, { status: 403 });
  const scope = new URL(request.url).searchParams.get('scope') || 'both';
  if (scope !== 'session' && scope !== 'last-message' && scope !== 'both') {
    return NextResponse.json({ error: 'Invalid usage scope.' }, { status: 400 });
  }
  if (!turn.slug || !turn.sessionId) {
    return NextResponse.json({ error: 'This session has not been persisted yet. Ask again after the first turn finishes.' }, { status: 409 });
  }
  try {
    return NextResponse.json(await readCurrentSessionUsage({ provider: turn.provider, slug: turn.slug,
      sessionId: turn.sessionId, scope, completedBefore: turn.startedAt }), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'The current session usage record is unavailable.' }, { status: 404 });
  }
}

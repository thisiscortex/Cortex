import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { mintSessionForkFirstSendCapability } from '@/lib/session-fork/capability';
import { readSessionForkSnapshot, SessionForkSnapshotError } from '@/lib/session-fork/snapshot';
import { readSessionForkFirstSendDispatch, SessionForkDispatchError } from '@/lib/session-fork/dispatch';
import { sessionForkTargetCwd } from '@/lib/session-fork/folder-fork';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ forkId: string }> }) {
  const { forkId } = await context.params;
  const body = await request.json().catch(() => null) as { provider?: unknown } | null;
  const provider = normalizeEngineKind(typeof body?.provider === 'string' ? body.provider : null);
  if (!provider) return NextResponse.json({ error: 'A supported target provider is required.', code: 'fork_target_invalid' }, { status: 400 });
  try {
    const snapshot = readSessionForkSnapshot({ forkId });
    const cwd = sessionForkTargetCwd(forkId, snapshot.manifest);
    if (!cwd) {
      return NextResponse.json({ error: 'This legacy fork draft has no verified working directory.', code: 'fork_cwd_unavailable' }, { status: 409 });
    }
    if (readSessionForkFirstSendDispatch({ forkId })) {
      return NextResponse.json({ error: 'This fork already has an unresolved first-send dispatch.', code: 'fork_reconciliation_required' }, { status: 409 });
    }
    return NextResponse.json({ capability: mintSessionForkFirstSendCapability({ forkId, provider, cwd }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionForkSnapshotError && error.code === 'snapshot_missing') {
      return NextResponse.json({ error: 'The fork draft was not found.', code: 'fork_not_found' }, { status: 404 });
    }
    if (error instanceof SessionForkDispatchError && error.code === 'reconciliation_required') {
      return NextResponse.json({ error: error.message, code: 'fork_reconciliation_required' }, { status: 409 });
    }
    return NextResponse.json({ error: 'The fork draft is unavailable.', code: 'fork_unavailable' }, { status: 422 });
  }
}

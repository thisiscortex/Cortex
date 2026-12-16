import { NextResponse } from 'next/server';
import { readSessionForkLineage } from '@/lib/session-fork/inherited';
import { SessionForkSnapshotError } from '@/lib/session-fork/snapshot';
import { readDurableSessionForkTarget, SessionForkTargetStoreError } from '@/lib/session-fork/target-store';
import { readSessionForkFirstSendDispatch, SessionForkDispatchError } from '@/lib/session-fork/dispatch';
import { isSessionForkFolderCopy, sessionForkTargetCwd } from '@/lib/session-fork/folder-fork';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ forkId: string }> }) {
  const { forkId } = await context.params;
  try {
    const snapshot = readSessionForkLineage({ forkId });
    const target = readDurableSessionForkTarget({ forkId });
    let dispatch: ReturnType<typeof readSessionForkFirstSendDispatch> = null;
    let reconciliationRequired = false;
    if (!target) {
      try {
        dispatch = readSessionForkFirstSendDispatch({ forkId });
      } catch (error) {
        if (!(error instanceof SessionForkDispatchError) || error.code !== 'reconciliation_required') throw error;
        reconciliationRequired = true;
      }
    }
    return NextResponse.json({
      forkId,
      state: target ? 'adopted' : dispatch || reconciliationRequired ? 'reconciliation_required' : 'ready_draft',
      source: snapshot.manifest.boundary.source,
      boundary: snapshot.manifest.boundary,
      // The child's folder: a copied folder for a folder fork, else the parent's own cwd.
      cwd: sessionForkTargetCwd(forkId, snapshot.manifest),
      folderFork: isSessionForkFolderCopy(forkId),
      messageCount: snapshot.manifest.messageCount,
      omissions: snapshot.manifest.omissions,
      target,
      ...(dispatch ? { dispatch: { provider: dispatch.provider, createdAt: dispatch.createdAt } } : {}),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionForkSnapshotError && error.code === 'snapshot_missing') {
      return NextResponse.json({ error: 'The fork was not found.', code: 'fork_not_found' }, { status: 404 });
    }
    if (error instanceof SessionForkTargetStoreError && error.code === 'target_corrupt') {
      return NextResponse.json({ error: error.message, code: 'fork_target_corrupt' }, { status: 409 });
    }
    if (error instanceof SessionForkDispatchError && error.code === 'reconciliation_required') {
      return NextResponse.json({ error: error.message, code: 'fork_reconciliation_required' }, { status: 409 });
    }
    return NextResponse.json({ error: 'The fork state is unavailable.', code: 'fork_unavailable' }, { status: 422 });
  }
}

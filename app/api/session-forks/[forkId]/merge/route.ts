import { NextResponse } from 'next/server';
import { createSessionForkMerge, SessionForkMergeError } from '@/lib/session-fork/merge';
import { SessionForkSnapshotError } from '@/lib/session-fork/snapshot';
import { SessionForkTargetStoreError } from '@/lib/session-fork/target-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUS: Record<SessionForkMergeError['code'], number> = {
  not_adopted: 409,
  folder_fork: 409,
  child_active: 422,
  child_unavailable: 404,
  nothing_to_merge: 409,
};

export async function POST(_request: Request, context: { params: Promise<{ forkId: string }> }) {
  const { forkId } = await context.params;
  try {
    const merge = createSessionForkMerge({ forkId });
    return NextResponse.json({
      mergeId: merge.mergeId,
      parent: merge.parent,
      turnCount: merge.turnCount,
    }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionForkMergeError) {
      return NextResponse.json({ error: error.message, code: `merge_${error.code}` }, { status: STATUS[error.code] });
    }
    if (error instanceof SessionForkSnapshotError && error.code === 'snapshot_missing') {
      return NextResponse.json({ error: 'The fork was not found.', code: 'fork_not_found' }, { status: 404 });
    }
    if (error instanceof SessionForkTargetStoreError) {
      return NextResponse.json({ error: error.message, code: 'fork_target_corrupt' }, { status: 409 });
    }
    return NextResponse.json({ error: 'The session could not be merged.', code: 'merge_failed' }, { status: 503 });
  }
}

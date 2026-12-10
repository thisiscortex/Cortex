import { NextResponse } from 'next/server';
import { copySessionForkFolder, SessionForkFolderError } from '@/lib/session-fork/folder-fork';
import { SessionForkSnapshotError } from '@/lib/session-fork/snapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUS: Record<SessionForkFolderError['code'], number> = {
  source_unavailable: 404,
  invalid_destination: 400,
  destination_not_empty: 409,
  already_copied: 409,
  copy_failed: 500,
};

export async function POST(request: Request, context: { params: Promise<{ forkId: string }> }) {
  const { forkId } = await context.params;
  const body = await request.json().catch(() => null) as { destination?: unknown } | null;
  const destination = typeof body?.destination === 'string' ? body.destination.trim() : '';
  if (!destination) {
    return NextResponse.json({ error: 'A destination folder is required.', code: 'folder_fork_invalid_request' }, { status: 400 });
  }
  try {
    const cwd = await copySessionForkFolder({ forkId, destination });
    return NextResponse.json({ cwd }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionForkFolderError) {
      return NextResponse.json({ error: error.message, code: `folder_fork_${error.code}` }, { status: STATUS[error.code] });
    }
    if (error instanceof SessionForkSnapshotError && error.code === 'snapshot_missing') {
      return NextResponse.json({ error: 'The fork draft was not found.', code: 'fork_not_found' }, { status: 404 });
    }
    return NextResponse.json({ error: 'The project folder could not be copied.', code: 'folder_fork_copy_failed' }, { status: 500 });
  }
}

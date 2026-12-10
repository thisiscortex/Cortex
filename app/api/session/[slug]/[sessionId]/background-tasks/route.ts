import { NextResponse } from 'next/server';
import { backgroundTaskErrorResponse } from '@/lib/background-tasks/http';
import { backgroundTaskTarget, listBackgroundTasks } from '@/lib/background-tasks/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Lists the session's background tasks (newest first) from its transcript.
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  const { slug, sessionId } = await params;
  try {
    const provider = backgroundTaskTarget(new URL(req.url).searchParams.get('provider'), slug, sessionId);
    const tasks = await listBackgroundTasks(provider, slug, sessionId);
    return NextResponse.json({ tasks }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return backgroundTaskErrorResponse(error);
  }
}

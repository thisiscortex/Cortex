import { NextResponse } from 'next/server';
import { backgroundTaskErrorResponse } from '@/lib/background-tasks/http';
import { backgroundTaskTarget, stopBackgroundTask } from '@/lib/background-tasks/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; sessionId: string; taskId: string }> };

// Stops one running background shell. `stopped: false` means it had already
// finished — a harmless no-op. The turn itself keeps running.
export async function POST(req: Request, { params }: Params) {
  const { slug, sessionId, taskId } = await params;
  try {
    const provider = backgroundTaskTarget(new URL(req.url).searchParams.get('provider'), slug, sessionId);
    return NextResponse.json(await stopBackgroundTask(provider, slug, sessionId, taskId), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return backgroundTaskErrorResponse(error);
  }
}

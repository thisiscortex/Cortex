import { NextResponse } from 'next/server';
import { backgroundTaskErrorResponse } from '@/lib/background-tasks/http';
import { backgroundTaskTarget, readBackgroundTaskOutput } from '@/lib/background-tasks/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; sessionId: string; taskId: string }> };

// The last 16 KB of one task's output (Claude's output file, or Codex's recorded/streamed output).
export async function GET(req: Request, { params }: Params) {
  const { slug, sessionId, taskId } = await params;
  try {
    const provider = backgroundTaskTarget(new URL(req.url).searchParams.get('provider'), slug, sessionId);
    const output = await readBackgroundTaskOutput(provider, slug, sessionId, taskId);
    return NextResponse.json(output, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return backgroundTaskErrorResponse(error);
  }
}

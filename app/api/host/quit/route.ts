import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { stopAllDevelopRunsForQuit } from '@/lib/builder/develop-run';
import { interruptDaemonTurnsForShutdown } from '@/lib/engines/codex-app-server';
import { releaseAllHeldClaudeSessions } from '@/lib/engines/claude-held-sessions';
import { heldCodexThreadIds, releaseAllHeldCodexThreads } from '@/lib/engines/codex-held-threads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Electron main calls this from `before-quit`. Its token is minted per launch
// for Electron main and this server only; no renderer preload receives it.
function authorized(request: Request): boolean {
  const expected = process.env.ELECTRON_HOST_QUIT_TOKEN || '';
  const supplied = request.headers.get('x-cortex-host-quit-token') || '';
  if (!expected || expected.length !== supplied.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

export async function POST(request: Request) {
  if (!authorized(request)) return new NextResponse(null, { status: 403 });
  // Started first and run alongside the rest: Electron waits only 7 s for this route.
  const developRuns = stopAllDevelopRunsForQuit().catch((error) => {
    console.warn('[host-quit] could not stop Builder development apps', error instanceof Error ? error.message : error);
    return 0;
  });
  const interruptedDaemonTurns = await interruptDaemonTurnsForShutdown();
  if (interruptedDaemonTurns) {
    console.info('[host-quit] interrupted Codex daemon turns before quitting', { count: interruptedDaemonTurns });
  }
  // Processes kept for background terminals end with Cortex, gracefully here
  // (Codex records each terminal as ended) rather than by the exit hook's kill.
  const releasedHeldThreads = heldCodexThreadIds().length;
  await releaseAllHeldCodexThreads();
  if (releasedHeldThreads) {
    console.info('[host-quit] released Codex threads held for background terminals', { count: releasedHeldThreads });
  }
  await releaseAllHeldClaudeSessions('quit');
  const stoppedDevelopRuns = await developRuns;
  return NextResponse.json({ interruptedDaemonTurns, releasedHeldThreads, stoppedDevelopRuns }, { headers: { 'Cache-Control': 'no-store' } });
}

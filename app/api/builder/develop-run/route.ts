import { exactObject, isMcpRequest, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import {
  electronDevelopRunProgress,
  electronDevelopRunStatus,
  restartElectronDevelopRun,
  startElectronDevelopRun,
  stopElectronDevelopRun,
} from '@/lib/builder/develop-run';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

/** The conversation's MCP and the user's own click in the Builder session panel
 *  may run the dev app; any other caller is refused. */
function requireConversationOrClick(req: Request): NextResponse | null {
  return isMcpRequest(req) || isUserInterfaceRequest(req) ? null : NextResponse.json(
    { error: 'Running the Cortex development app is available only through Builder MCP or the Builder session panel', code: 'DEVELOP_RUN_REQUIRES_CONVERSATION' },
    { status: 403 },
  );
}

/** The MCP reads the full run with its log tail; Cortex's own progress card
 *  reads the tail-free progress view only. */
export async function GET(req: Request) {
  if (isUserInterfaceRequest(req)) return withBuilder(async () => ({ progress: electronDevelopRunProgress() }));
  if (!isMcpRequest(req)) return requireConversationOrClick(req)!;
  return withBuilder(async () => ({ run: electronDevelopRunStatus() }));
}

export async function POST(req: Request) {
  const rejected = requireConversationOrClick(req);
  if (rejected) return rejected;
  // A click gets the tail-free progress view, the same one the UI reads.
  const click = isUserInterfaceRequest(req);
  return withBuilder(async () => {
    const body = exactObject<{ action?: string }>(await jsonBody(req), ['action']);
    if (body.action === 'stop') {
      const result = stopElectronDevelopRun();
      return click ? { stopped: result.stopped, progress: electronDevelopRunProgress() } : result;
    }
    let run;
    if (body.action === 'start') run = await startElectronDevelopRun();
    else if (body.action === 'restart') run = await restartElectronDevelopRun();
    else throw new Error('Unknown development run action');
    return click ? { progress: electronDevelopRunProgress() } : { run };
  });
}

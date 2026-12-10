import { NextResponse } from 'next/server';
import { actOnCortexApp, cortexAppState } from '@/lib/builder/cortex-app';
import { exactObject, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { latestChatInFolder } from '@/lib/builder/mini-apps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

// Cortex's row in the session toolbar's app list. Only the user's own click:
// the agent runs the development app through Builder MCP.
function refused(req: Request): NextResponse | null {
  return isUserInterfaceRequest(req) ? null : NextResponse.json(
    { error: 'The Cortex app list is available only to Cortex’s own window', code: 'CORTEX_APP_UI_ONLY' },
    { status: 403 },
  );
}

export async function GET(req: Request) {
  const rejected = refused(req);
  if (rejected) return rejected;
  const wantsChat = new URL(req.url).searchParams.get('chat') === '1';
  return withBuilder(async () => wantsChat ? { chat: await latestChatInFolder(cortexAppState().path) } : { app: cortexAppState() });
}

export async function POST(req: Request) {
  const rejected = refused(req);
  if (rejected) return rejected;
  return withBuilder(async () => {
    const body = exactObject<{ action?: unknown }>(await jsonBody(req), ['action']);
    return { app: await actOnCortexApp(body.action) };
  });
}

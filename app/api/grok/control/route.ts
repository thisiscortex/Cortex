import { NextResponse } from 'next/server';
import { requestWebConversationBridge } from '@/lib/web-conversation-bridge';
import { webConversationRouteError } from '@/lib/web-conversation-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type GrokControlAction = 'auth-status' | 'warm' | 'reconnect';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const action = String((body as { action?: unknown })?.action || '') as GrokControlAction;

  if (action !== 'auth-status' && action !== 'warm' && action !== 'reconnect') {
    return NextResponse.json(
      { error: 'Unsupported Grok control action.', code: 'WEB_HISTORY_INVALID_REQUEST' },
      { status: 400 },
    );
  }

  try {
    const result = await requestWebConversationBridge('grok-web', action, {});
    return NextResponse.json(result);
  } catch (error) {
    const failure = webConversationRouteError(error);
    return NextResponse.json(failure.payload, { status: failure.status });
  }
}

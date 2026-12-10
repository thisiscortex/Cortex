import { NextResponse } from 'next/server';
import { act, isActionName, OpenbotError } from '@/lib/openbot-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * The only way into a bot's computer.
 *
 * Everything — the dashboard, the MCP bridge, a future AG-UI bot — goes through
 * `act()`, so there is exactly one place where the policy is evaluated and the
 * audit row is written. A second path that skipped it would make the trail a
 * record of some of what happened.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as {
    botId?: string;
    action?: string;
    input?: Record<string, unknown>;
  };
  if (!isActionName(body.action)) {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
  // Provenance only; both callers are on loopback and equally trusted. It is
  // recorded because the first question anybody asks of a refusal is whether a
  // session or a person asked for it.
  const actor = req.headers.get('x-openbot-actor') === 'session' ? 'session' : 'dashboard';
  try {
    const result = await act(body.botId ?? '', body.action, body.input ?? {}, actor);
    return NextResponse.json(
      { ok: result.ok, decision: result.decision, result: result.body },
      { status: result.ok ? 200 : result.status },
    );
  } catch (error) {
    const status = error instanceof OpenbotError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'The action failed' },
      { status },
    );
  }
}

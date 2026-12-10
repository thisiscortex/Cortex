import { NextResponse } from 'next/server';
import {
  controlState,
  OpenbotError,
  releaseControl,
  supplySecret,
  takeControl,
} from '@/lib/openbot-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Who has the wheel.
 *
 * Not policy-gated, on purpose: a person taking control of a browser running on
 * their own machine is not a bot action, and a rule that could lock somebody
 * out while a bot held the page would be a hazard rather than a control. Every
 * handover is audited.
 */
export async function GET(req: Request) {
  const botId = new URL(req.url).searchParams.get('botId') ?? '';
  try {
    return NextResponse.json(await controlState(botId));
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as {
    botId?: string;
    action?: string;
    value?: string;
  };
  const botId = body.botId ?? '';
  try {
    if (body.action === 'take') return NextResponse.json(await takeControl(botId));
    if (body.action === 'release') return NextResponse.json(await releaseControl(botId));
    if (body.action === 'secret') {
      if (typeof body.value !== 'string' || !body.value) {
        return NextResponse.json({ error: 'A value is required.' }, { status: 400 });
      }
      // The value goes straight to the browser. It is not returned, not logged,
      // and not put in any transcript; the audit row records its length only.
      return NextResponse.json(await supplySecret(botId, body.value));
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    return fail(error);
  }
}

function fail(error: unknown) {
  const status = error instanceof OpenbotError ? error.status : 500;
  return NextResponse.json(
    { error: error instanceof Error ? error.message : 'That request failed' },
    { status },
  );
}

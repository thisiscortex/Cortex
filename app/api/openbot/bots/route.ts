import { NextResponse } from 'next/server';
import {
  ensureComputer,
  listComputers,
  OpenbotError,
  resetComputer,
  stopComputer,
  supervisorHealth,
} from '@/lib/openbot-client';
import { getOpenbotConfigView } from '@/lib/openbot-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(error: unknown) {
  const status = error instanceof OpenbotError ? error.status : 500;
  return NextResponse.json(
    { error: error instanceof Error ? error.message : 'OpenBot request failed' },
    { status },
  );
}

export async function GET() {
  const config = getOpenbotConfigView();
  if (!config.installed) {
    return NextResponse.json({ config, health: null, computers: [] });
  }
  try {
    // Health and the listing are asked for together because the dashboard has
    // to tell "no bots yet" from "the supervisor is not answering", and an
    // empty list looks identical either way.
    const [health, computers] = await Promise.all([supervisorHealth(), listComputers()]);
    return NextResponse.json({ config, health, computers });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as { botId?: string; action?: string };
  const botId = typeof body.botId === 'string' ? body.botId : '';
  try {
    if (body.action === 'ensure') {
      return NextResponse.json({ computer: await ensureComputer(botId) });
    }
    if (body.action === 'stop') {
      return NextResponse.json({ stopped: await stopComputer(botId) });
    }
    if (body.action === 'reset') {
      return NextResponse.json({ reset: await resetComputer(botId) });
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    return fail(error);
  }
}

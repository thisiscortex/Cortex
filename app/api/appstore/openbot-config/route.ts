import { NextResponse } from 'next/server';
import { getOpenbotConfigView, restartOpenbotStack, saveOpenbotConfig } from '@/lib/openbot-config';
import {
  getOpenbotOpStatus,
  startOpenbotIntelligence,
  startOpenbotStackDown,
  startOpenbotStackUp,
  stopOpenbotIntelligence,
} from '@/lib/openbot-installer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 100;

export async function GET() {
  return NextResponse.json({ config: getOpenbotConfigView() });
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json({ config: saveOpenbotConfig(body) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not save configuration' },
      { status: 400 },
    );
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));

  // Turning the full OpenBot app on is a long build, so it is started and then
  // polled through the same op status the Store card already reads, rather than
  // held open on this request.
  if (body?.action === 'intelligence-up' || body?.action === 'intelligence-down') {
    const result = body.action === 'intelligence-up' ? startOpenbotIntelligence() : stopOpenbotIntelligence();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || 'That did not start' }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: getOpenbotOpStatus() });
  }

  // Stop/start the whole stack — every bot's computer and the supervisor —
  // rather than one bot at a time. Same op-status polling as everything else
  // here: stopping every bot computer can take a few seconds, and starting
  // waits on the supervisor's /health the same way install does.
  if (body?.action === 'stack-down' || body?.action === 'stack-up') {
    const result = body.action === 'stack-down' ? startOpenbotStackDown() : startOpenbotStackUp();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || 'That did not start' }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: getOpenbotOpStatus() });
  }

  /*
   * Is the full OpenBot actually answering?
   *
   * Asked here because the dashboard cannot ask it itself: the app listens on
   * its own loopback port, which is a different origin, and a browser will not
   * report the difference between "refused" and "blocked". Cortex can.
   *
   * This is what decides whether somebody who chose Copilot sees its setup or
   * its dashboard. Keys being saved is NOT the same question — that was the
   * first answer, and it put a person who had signed in but not yet built the
   * app back in front of the other product's dashboard.
   */
  if (body?.action === 'app-health') {
    const config = getOpenbotConfigView();
    if (!config.intelligence.available) return NextResponse.json({ running: false });
    // Short: this is polled, and a hung probe would stall the screen behind it.
    const response = await fetch(`${config.intelligence.appUrl}/health`, {
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    return NextResponse.json({ running: Boolean(response?.ok) });
  }

  if (body?.action === 'op-status') {
    return NextResponse.json({ status: getOpenbotOpStatus() });
  }

  if (body?.action !== 'restart') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
  // The port and the memory ceiling live in the compose environment, so a saved
  // change means nothing to the running supervisor until it is recreated.
  const result = await restartOpenbotStack();
  if (!result.ok) {
    return NextResponse.json({ error: result.error || 'Could not restart OpenBot' }, { status: 503 });
  }
  return NextResponse.json({ ok: true, config: getOpenbotConfigView() });
}

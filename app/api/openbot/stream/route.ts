import { NextResponse } from 'next/server';
import { ensureComputer, OpenbotError } from '@/lib/openbot-client';
import { openbotTokens } from '@/lib/openbot-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Where the dashboard's live screen connects, and the credential to connect with.
 *
 * Next route handlers cannot upgrade a connection, so the socket is opened by
 * the page directly against the bot's own loopback port rather than proxied
 * through here. That means the computer token reaches the renderer, which is a
 * deliberate trade and worth stating:
 *
 *  - the socket carries the token as a query parameter because a browser cannot
 *    set headers on an upgrade — that is upstream's own design, see
 *    agent-computer/src/authorisation.ts;
 *  - the URL is loopback and never leaves the machine;
 *  - the page it reaches is Cortex's own, served from the Cortex origin, and it
 *    draws the incoming frames onto a canvas. Frames are images. Nothing the
 *    bot's browser is looking at ever executes in the dashboard;
 *  - the token is fetched per session rather than embedded in the page, so it
 *    is not sitting in the document for the life of the window.
 *
 * A proxy would remove the last point of exposure but needs a WebSocket server
 * outside Next's route handlers. Worth doing if the dashboard ever renders
 * anything the visited page can influence.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as { botId?: string };
  try {
    const computer = await ensureComputer(body.botId ?? '');
    if (!computer.url) {
      return NextResponse.json({ error: 'This bot reported no address to reach it on.' }, { status: 503 });
    }
    const { computer: token } = openbotTokens();
    const url = new URL(computer.url);
    url.protocol = 'ws:';
    url.pathname = '/stream';
    url.searchParams.set('bot', computer.botId);
    url.searchParams.set('token', token);
    return NextResponse.json({ url: url.toString() });
  } catch (error) {
    const status = error instanceof OpenbotError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not open the live screen' },
      { status },
    );
  }
}

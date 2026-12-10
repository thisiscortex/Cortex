import { NextResponse } from 'next/server';
import { exactObject, isMcpRequest, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import {
  confirmConversationConfirmation,
  decideConfirmation,
  publicConfirmation,
} from '@/lib/builder/confirmations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export async function GET() {
  return withBuilder(async () => ({ confirmation: publicConfirmation() }));
}

export async function POST(req: Request) {
  // Two ways to decide a release, and only these:
  //  - the user clicks in the release studio (a human decision made on screen,
  //    see isUserInterfaceRequest), or
  //  - the private MCP bridge acts after the agent receives a later, explicit
  //    text or voice instruction from the user.
  const byClick = isUserInterfaceRequest(req);
  if (!byClick && !isMcpRequest(req)) {
    return NextResponse.json(
      { error: 'Confirm this release in the Builder release studio, or by text or voice in the Builder conversation', code: 'CONFIRMATION_NOT_ALLOWED' },
      { status: 403 },
    );
  }
  return withBuilder(async () => {
    const body = exactObject<{ id?: string; decision?: string }>(await jsonBody(req), ['id', 'decision']);
    if (body.decision !== 'confirm' && body.decision !== 'deny') throw new Error('Unknown confirmation decision');
    // A click decides the exact request on screen, so it never recreates an
    // expired one; only the conversational path does.
    return body.decision === 'confirm' && !byClick
      ? confirmConversationConfirmation(body.id)
      : decideConfirmation(body.id, body.decision);
  });
}

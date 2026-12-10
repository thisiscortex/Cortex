import { NextResponse } from 'next/server';
import { exactObject, isMcpRequest, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import {
  decideSourceClean,
  publicSourceCleanConfirmation,
  requestSourceClean,
} from '@/lib/builder/source-clean';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

// A reset discards local work, so it needs an explicit decision: the agent's
// conversational confirmation (MCP token) or the user's own click in the
// release studio, which opens a confirmation panel first. Any other caller is refused.
function requireMcp(req: Request): NextResponse | null {
  return isMcpRequest(req) || isUserInterfaceRequest(req) ? null : NextResponse.json(
    { error: 'Source cleaning is available only through an explicit Builder confirmation', code: 'SOURCE_CLEAN_REQUIRES_CONVERSATION' },
    { status: 403 },
  );
}

export async function GET(req: Request) {
  const rejected = requireMcp(req);
  if (rejected) return rejected;
  return withBuilder(async () => ({ confirmation: publicSourceCleanConfirmation() }));
}

export async function POST(req: Request) {
  const rejected = requireMcp(req);
  if (rejected) return rejected;
  return withBuilder(async () => {
    const body = exactObject<{ action?: string; id?: string }>(await jsonBody(req), ['action', 'id']);
    if (body.action === 'request') return { confirmation: await requestSourceClean() };
    if (body.action === 'confirm' || body.action === 'deny') {
      return decideSourceClean(body.id, body.action);
    }
    throw new Error('Unknown source clean action');
  });
}

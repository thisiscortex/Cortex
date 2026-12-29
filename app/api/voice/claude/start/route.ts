import { NextResponse } from 'next/server';
import { ClaudeVoiceUnavailableError, startClaudeVoiceCall } from '@/lib/voice/claude-native/session';
import { claudeVoiceAgent } from '@/lib/voice/claude-native/agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SDP_CHARS = 128 * 1024;

export async function POST(req: Request) {
  // A cross-origin page cannot send JSON without a preflight this route never
  // answers; refuse anything else so it cannot open a call with the user's login.
  if (!req.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'application/json is required' }, { status: 415 });
  }
  const body = await req.json().catch(() => ({}));
  const sdp = typeof body.sdp === 'string' ? body.sdp : '';
  if (!sdp.startsWith('v=') || sdp.length > MAX_SDP_CHARS) {
    return NextResponse.json({ error: 'A valid SDP offer is required' }, { status: 400 });
  }
  const short = (value: unknown) => typeof value === 'string' && value.length <= 80 ? value : undefined;
  try {
    const agent = await claudeVoiceAgent(body.provider, body.cwd);
    return NextResponse.json(await startClaudeVoiceCall({
      sdp,
      agentName: agent.name,
      agentSetup: agent.setup,
      language: short(body.language),
      timezone: short(body.timezone),
      signal: req.signal,
    }));
  } catch (error) {
    if (error instanceof ClaudeVoiceUnavailableError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 503 });
    }
    return NextResponse.json({ error: 'Claude voice could not start.' }, { status: 500 });
  }
}

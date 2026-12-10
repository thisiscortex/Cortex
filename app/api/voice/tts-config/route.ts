import { NextResponse } from 'next/server';
import {
  readVoiceTtsConfig,
  saveVoiceTtsConfig,
  VoiceTtsConfigValidationError,
} from '@/lib/voice/tts-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET() {
  return NextResponse.json(readVoiceTtsConfig(), { headers: NO_STORE });
}

export async function PUT(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE });
  }

  try {
    return NextResponse.json(saveVoiceTtsConfig(body), { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not save voice configuration';
    const status = error instanceof VoiceTtsConfigValidationError ? 400 : 500;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}

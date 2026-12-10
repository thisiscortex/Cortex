import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { listRealtimeVoices } from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function requestedDirectory(value: string | null): string | null {
  const cwd = value?.trim() ? path.resolve(value.trim().replace(/^~(?=$|\/)/, process.env.HOME || '')) : process.cwd();
  try {
    return fs.statSync(cwd).isDirectory() ? cwd : null;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const cwd = requestedDirectory(new URL(req.url).searchParams.get('cwd'));
  if (!cwd) return NextResponse.json({ error: 'cwd must be an existing directory' }, { status: 400 });
  try {
    const voices = await listRealtimeVoices(cwd);
    return NextResponse.json(voices, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Voice selection unavailable' }, { status: 503 });
  }
}

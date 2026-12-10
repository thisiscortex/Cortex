import { NextResponse } from 'next/server';
import { ollamaServiceStatus } from '@/lib/models/ollama-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Shared Ollama: installed, reachable, and which apps/features hold a lease. Read-only; never starts it. */
export async function GET() {
  try {
    return NextResponse.json(await ollamaServiceStatus());
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not read Ollama status' }, { status: 500 });
  }
}

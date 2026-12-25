import { NextResponse } from 'next/server';
import { isComputerBackend, resolveBackendWithPriority } from '@/lib/computer-backend';
import { setComputerBackendPreference } from '@/lib/computer-control-preference';
import { loadSettings } from '@/lib/settings';
import { availableBackend, prefersSkyreverse } from '@/lib/skyreverse-runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

/** The backend a new chat runs: the last pick, else what the priority lane would choose. */
export async function GET() {
  const backend = availableBackend(resolveBackendWithPriority('codex', loadSettings().computerBackend, prefersSkyreverse()));
  return NextResponse.json({ backend }, { headers });
}

/** A pick made in a chat that has no settings row yet. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { backend?: unknown } | null;
  if (!isComputerBackend(body?.backend)) return NextResponse.json({ error: 'Unknown Computer backend.' }, { status: 400, headers });
  setComputerBackendPreference(body.backend);
  return NextResponse.json({ backend: body.backend }, { headers });
}

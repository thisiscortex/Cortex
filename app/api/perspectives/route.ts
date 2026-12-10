import { NextResponse } from 'next/server';
import { startBrainBuild } from '@/lib/perspectives/jobs';
import { brainUiBuildAuthority, readBrainJobRequest } from '@/lib/perspectives/job-owner';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';
import { listPerspectives } from '@/lib/perspectives/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ perspectives: listPerspectives() }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  if (!isTrustedPerspectiveMutation(req)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403 });
  try {
    const body = await readBrainJobRequest(req);
    const { provider, slug, sessionId, ...input } = body;
    const authority = brainUiBuildAuthority(provider, String(slug || ''), String(sessionId || ''));
    return NextResponse.json({ operation: startBrainBuild(authority, input) }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not build Brain.' }, { status: typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 400 });
  }
}

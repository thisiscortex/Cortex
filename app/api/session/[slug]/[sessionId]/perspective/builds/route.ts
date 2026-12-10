import { NextResponse } from 'next/server';
import { brainUiBuildAuthority, readBrainJobRequest } from '@/lib/perspectives/job-owner';
import { startBrainBuild, readBrainBuild, listBrainBuilds, cancelBrainBuild } from '@/lib/perspectives/jobs';
import { startBrainRebuild, BrainRebuildError } from '@/lib/perspectives/rebuild';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
type Context = { params: Promise<{ slug: string; sessionId: string }> };
async function authority(request: Request, context: Context) {
  const { slug, sessionId } = await context.params;
  return brainUiBuildAuthority(new URL(request.url).searchParams.get('provider'), slug, sessionId);
}
function failure(error: unknown) {
  const status = (error as { status?: number })?.status;
  return NextResponse.json({ error: status === 404 && !(error instanceof BrainRebuildError) ? 'Session not found.' : error instanceof Error && (!('code' in error) || error instanceof BrainRebuildError) ? error.message : 'Brain job request failed.' }, { status: status || 400, headers });
}
export async function GET(request: Request, context: Context) {
  try {
    const owner = await authority(request, context);
    const jobId = new URL(request.url).searchParams.get('jobId');
    return NextResponse.json(jobId ? { operation: readBrainBuild(owner, { jobId }) } : { operations: listBrainBuilds(owner) }, { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request, context: Context) {
  if (!isTrustedPerspectiveMutation(request)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403, headers });
  try {
    const body = await readBrainJobRequest(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid Brain build request.');
    const owner = await authority(request, context);
    if (body.action === 'rebuild') {
      const { action: _action, ...args } = body;
      return NextResponse.json({ operation: startBrainRebuild(owner, args) }, { status: 202, headers });
    }
    if (body.action !== undefined) throw new Error('Unknown Brain build action.');
    return NextResponse.json({ operation: startBrainBuild(owner, body) }, { status: 202, headers });
  } catch (error) { return failure(error); }
}
export async function PATCH(request: Request, context: Context) {
  if (!isTrustedPerspectiveMutation(request)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403, headers });
  try {
    const body = await readBrainJobRequest(request);
    if (!body || typeof body.jobId !== 'string' || Object.keys(body).some(key => key !== 'jobId')) throw new Error('jobId is required.');
    return NextResponse.json({ operation: cancelBrainBuild(await authority(request, context), body) }, { headers });
  } catch (error) { return failure(error); }
}

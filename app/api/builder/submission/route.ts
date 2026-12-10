import { NextResponse } from 'next/server';
import { SubmissionError, refreshSubmission, submitApp } from '@/lib/builder/app-submission';
import { exactObject, isUserInterfaceRequest, withBuilder } from '@/lib/builder/guard';
import { builderTarget } from '@/lib/builder/targets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FIELDS = ['targetId', 'appName', 'description', 'free', 'priceUsd', 'macDownloadUrl', 'windowsDownloadUrl', 'contactEmail'];

function target(id: unknown) {
  const found = builderTarget(typeof id === 'string' ? id : '');
  if (!found) throw new Error(`Unknown Builder target "${String(id)}"`);
  return found;
}

/** The last submission for a target with its review status, re-read from
 *  thisiscortex at most once a minute (`?refresh=1` re-reads now). */
export async function GET(req: Request) {
  return withBuilder(async () => {
    const params = new URL(req.url).searchParams;
    return { submission: await refreshSubmission(target(params.get('targetId')).id, { force: params.get('refresh') === '1' }) };
  });
}

/** Sends a release to thisiscortex for review. Only a click in the release
 *  studio may do this: it shares the user's contact email with the team. */
export async function POST(req: Request) {
  if (!isUserInterfaceRequest(req)) {
    return NextResponse.json({ error: 'Submit from the Builder release studio.' }, { status: 403 });
  }
  return withBuilder(async () => {
    const body = exactObject<Record<string, unknown>>(await req.json().catch(() => ({})), FIELDS);
    try {
      return { submission: await submitApp(target(body.targetId).id, body) };
    } catch (error) {
      if (error instanceof SubmissionError) throw Object.assign(new Error(error.message), { code: error.code });
      throw error;
    }
  });
}

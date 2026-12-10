import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';
import { ciStatus, prepareCiWorkflows } from '@/lib/builder/ci';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withBuilder(async () => ({ ci: await ciStatus() }));
}

// Setup only. Builder never starts a build: the user does that on GitHub.
export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: string }>(await jsonBody(req), ['action']);
    if (body.action !== 'prepare') throw new Error('Unknown ci action');
    return { prepared: prepareCiWorkflows() };
  });
}

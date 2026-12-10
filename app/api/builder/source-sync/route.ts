import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';
import { syncDevelopSource } from '@/lib/builder/source-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

// Unlike publish and retry this needs no confirmation. It only moves the
// user's own commits to the repository they already selected, and an agent that
// cannot do it here would push with a machine credential instead — landing the
// work on some other remote entirely.
export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ overwriteRemote?: unknown }>(await jsonBody(req), ['overwriteRemote']);
    return syncDevelopSource({ overwriteRemote: body.overwriteRemote === true });
  });
}

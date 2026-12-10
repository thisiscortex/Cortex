import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';
import { abortUpstreamMerge, checkUpstreamUpdates, finishUpstreamMerge, mergeUpstream } from '@/lib/builder/upstream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 900;

// Reading is free. Merging changes only the local Develop checkout, starts from
// a clean tree, and can be aborted, so it needs no confirmation; nothing leaves
// the machine until the separate source sync.
export async function GET() {
  return withBuilder(async () => ({ upstream: await checkUpstreamUpdates() }));
}

export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: string; commitLocal?: unknown }>(await jsonBody(req), ['action', 'commitLocal']);
    switch (body.action) {
      case 'merge':
        // The overlay's update button keeps uncommitted work by committing it
        // first (locally; nothing is pushed). The agent tool never sends it.
        return mergeUpstream(undefined, { commitLocal: body.commitLocal === true });
      case 'finish':
        return finishUpstreamMerge();
      case 'abort':
        return abortUpstreamMerge();
      default:
        throw new Error('Unknown upstream action');
    }
  });
}

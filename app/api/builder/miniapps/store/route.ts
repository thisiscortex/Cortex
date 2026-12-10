import { isUserInterfaceRequest, exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';
import { runStorePreflight } from '@/lib/builder/miniapps/store/preflight';
import { miniAppStoreState, submitMiniAppStore } from '@/lib/builder/miniapps/store/submission';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The preflight downloads, installs and launches the published release.
export const maxDuration = 600;

/** App Store state of one mini app: its last release, saved preflight and submission. */
export async function GET(req: Request) {
  return withBuilder(async () => {
    const params = new URL(req.url).searchParams;
    return miniAppStoreState(params.get('key') || '', { force: params.get('refresh') === '1' });
  });
}

/** Preflight and submit. Both only on the user's click: the preflight runs the
 *  published app and the submission leaves this machine. */
export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: unknown; key?: unknown; listing?: unknown }>(await jsonBody(req), ['action', 'key', 'listing']);
    if (!isUserInterfaceRequest(req)) throw new Error('App Store actions are started from the mini app studio');
    if (body.action === 'preflight') return { preflight: await runStorePreflight(body.key) };
    if (body.action === 'submit') {
      const listing = exactObject<Record<string, unknown>>(body.listing, ['tagline', 'shortDescription', 'description', 'category', 'free', 'priceUsd', 'contactEmail']);
      return { submission: await submitMiniAppStore(body.key, listing) };
    }
    throw new Error('Unknown App Store action');
  });
}

import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  localConciergeRendererError,
  localConciergeRendererResponse,
  rendererOwnerFromUrl,
  requireLocalConciergeDirectCallRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Return the exact private direct target only to the owner-bound retained
 * renderer compatibility surface. This is deliberately separate from campaign
 * snapshots and events: neither may ever contain a raw number or unredacted
 * purpose.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeDirectCallRendererRequest(request, { mutation: false });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    return localConciergeRendererResponse({
      review: localConciergeRuntime().coordinator.readDirectCallReview(owner, id),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Stop is explicit, owner-bound, and dominates any pending authority. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const { campaignId } = await params;
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        await localConciergeRuntime().coordinator.stop(owner, campaignIdFromParam(campaignId)),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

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

/** Start only business discovery. This route has no call/start operation. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    // Parse before any state decision: duplicate or surplus keys cannot alter
    // the operation that a renderer click represents.
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const { campaignId } = await params;
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        await localConciergeRuntime().coordinator.search(owner, campaignIdFromParam(campaignId)),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

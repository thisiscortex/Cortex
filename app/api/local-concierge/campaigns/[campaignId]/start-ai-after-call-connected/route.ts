import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeBusinessRealtimeRendererRequest,
  localConciergeRendererOrigin,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Manual compatibility path: the user presses this only after personally
 * connecting the Phone call. It accepts no attempt, phone, media, mode, or
 * route selector; this route hardcodes the manual-connected lifecycle.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeBusinessRealtimeRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const result = await localConciergeRuntime().coordinator.startBusinessRealtimeForBoundCall({
      owner,
      campaignId: campaignIdFromParam(campaignId),
      // `require...RendererRequest` has already proved this canonical exact
      // loopback origin against both the route URL and Host/Origin headers.
      origin: localConciergeRendererOrigin(request),
      mode: 'manual_connected',
    });
    const response: {
      campaign: ReturnType<typeof toLocalConciergeRendererCampaignSnapshot>;
      callAudio: typeof result.callAudio;
      mediaBootstrap?: string;
    } = {
      campaign: toLocalConciergeRendererCampaignSnapshot(result.campaign),
      callAudio: result.callAudio,
    };
    // The optional adapter bootstrap is an already-validated opaque string.
    // It is returned only from the successful first start; the coordinator
    // neither persists it nor returns it on status/repeat/stop reads.
    if (result.mediaBootstrap !== undefined) response.mediaBootstrap = result.mediaBootstrap;
    return localConciergeRendererResponse(response);
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

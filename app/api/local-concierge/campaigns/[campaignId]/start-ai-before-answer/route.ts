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
 * Automatic-call-only pre-answer media start. The renderer supplies no mode,
 * call state, target, purpose, transcript, attempt, or route selector. This
 * route hardcodes `automatic_preanswer`; the coordinator binds that mode to
 * the exact private automatic scope before it can consume the media grant.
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
      origin: localConciergeRendererOrigin(request),
      mode: 'automatic_preanswer',
    });
    const response: {
      campaign: ReturnType<typeof toLocalConciergeRendererCampaignSnapshot>;
      callAudio: typeof result.callAudio;
      mediaBootstrap?: string;
    } = {
      campaign: toLocalConciergeRendererCampaignSnapshot(result.campaign),
      callAudio: result.callAudio,
    };
    // This one-use value is already validated by the host coordinator and is
    // never persisted or returned from an acknowledgement/status retry.
    if (result.mediaBootstrap !== undefined) response.mediaBootstrap = result.mediaBootstrap;
    return localConciergeRendererResponse(response);
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

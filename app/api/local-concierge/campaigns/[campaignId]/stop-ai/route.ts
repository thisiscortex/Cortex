import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeBusinessRealtimeTakeoverRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Relinquish only Cortex-owned AI media for the exact active handoff attempt.
 * This has no Apple Phone/FaceTime hangup, UI automation, or call-state claim.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeBusinessRealtimeTakeoverRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const result = await localConciergeRuntime().coordinator.stopBusinessRealtimeForTakeover(
      owner,
      campaignIdFromParam(campaignId),
    );
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(result.campaign),
      callAudio: result.callAudio,
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

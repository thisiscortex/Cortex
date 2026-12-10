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
 * Watchdog cleanup for an automatic call that connected but whose renderer
 * media route did not. It accepts no reason/result/attempt selector: the host
 * re-derives the one exact connected native attempt and verifies hangup.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeBusinessRealtimeTakeoverRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    const coordinator = localConciergeRuntime().coordinator;
    // A transport watchdog can win the renderer race after the isolated voice
    // agent already recorded its exact completion result. Reconcile that
    // server-held result first: it remains the agent's decision, carries no
    // renderer-supplied outcome/text, and avoids reclassifying a completed
    // call as a media-start failure merely because its completion event was
    // delivered late or the event stream closed.
    try {
      return localConciergeRendererResponse({
        campaign: toLocalConciergeRendererCampaignSnapshot(
          await coordinator.completeAutomatedBusinessCall(owner, id),
        ),
      });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? (error as { code?: unknown }).code
        : null;
      if (code !== 'local_concierge_business_call_result_not_ready') throw error;
    }
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        await coordinator.failAutomaticBusinessRealtimeStart(
          owner,
          id,
        ),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeBusinessRealtimeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Bind one content-free first-remote-speech edge to the exact active automatic
 * call. No audio, transcript, text, purpose, device, attempt, or evidence body
 * crosses this renderer boundary.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeBusinessRealtimeRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const coordinator = localConciergeRuntime().coordinator;
    const campaign = coordinator.acknowledgeAutomaticBusinessRealtimeCalleeSpeech(owner, id);
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(campaign),
      callAudio: coordinator.businessRealtimeStatus(owner, id),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

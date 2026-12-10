import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  localConciergeRendererError,
  localConciergeRendererResponse,
  rendererOwnerFromUrl,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read one owner-bound, privacy-projected campaign; raw phone data is absent. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: false });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    const coordinator = localConciergeRuntime().coordinator;
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        coordinator.get(owner, id),
      ),
      // A small transient state projection only. It carries neither a media
      // capability nor proof that Phone reports any connected call.
      callAudio: coordinator.businessRealtimeStatus(owner, id),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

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

/** Finalize only the exact automatic call whose isolated speech shell already
 * recorded a bounded result. The renderer supplies no result text, target,
 * outcome, native id, or authority. */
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
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        await localConciergeRuntime().coordinator.completeAutomatedBusinessCall(owner, id),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

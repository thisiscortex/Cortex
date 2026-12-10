import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeMacosHandoffRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The final, user-visible macOS Phone/Continuity action for one exact direct
 * number. The request carries no target or URI. Electron receives only a
 * short-lived opaque capability and can report only that it dispatched a
 * system handoff—not that a call started, connected, or ended.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeMacosHandoffRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        await localConciergeRuntime().coordinator.handoffToMacosPhone(owner, id),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

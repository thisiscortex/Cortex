import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeWindowsPhoneLinkRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Final renderer click for the Windows Phone Link assisted handoff. The body
 * is intentionally empty: the server resolves the reviewed campaign target
 * and Electron receives only a short-lived opaque capability.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeWindowsPhoneLinkRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        await localConciergeRuntime().coordinator.handoffToWindowsPhoneLink(owner, id),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

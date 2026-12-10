import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeDirectCallRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Create a review-only proposal for one already-staged direct target. It is
 * not authority, cannot start a campaign, and cannot place a physical call.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeDirectCallRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    const current = localConciergeRuntime().coordinator.get(owner, id);
    if (current.targetKind !== 'direct_number'
      || current.candidates.length !== 1
      || current.candidates[0]?.provider !== 'direct_number') {
      throw Object.assign(new Error('Direct target review is required.'), {
        code: 'local_concierge_renderer_invalid_input',
      });
    }
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        localConciergeRuntime().coordinator.requestCallAuthority(owner, id),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeDirectCallRendererRequest,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Accepts one exact pending proposal after a deliberate renderer click. It
 * mints server-side click evidence; it never trusts model text or a generic
 * approval id. The resulting authority is still inert until a separate final
 * direct-number macOS Phone handoff click (when that stricter feature is on).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { campaignId } = await params;
    const id = campaignIdFromParam(campaignId);
    // A previously staged direct number must not remain approvable merely
    // because the broader Concierge renderer stays on. Re-run the stricter
    // direct target guard before parsing user-controlled proposal JSON.
    if (localConciergeRuntime().coordinator.get(owner, id).targetKind === 'direct_number') {
      requireLocalConciergeDirectCallRendererRequest(request, { mutation: true });
    }
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['proposalId']);
    if (typeof body.proposalId !== 'string') {
      throw Object.assign(new Error('Invalid proposal id.'), { code: 'local_concierge_renderer_invalid_input' });
    }
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        localConciergeRuntime().coordinator.approveCallAuthorityFromRenderer({
          owner,
          campaignId: id,
          proposalId: campaignIdFromParam(body.proposalId),
        }),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

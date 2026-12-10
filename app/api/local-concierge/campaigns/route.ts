import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  rendererOwnerFromUrl,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { toLocalConciergeRendererCampaignSnapshot } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** List only campaigns owned by the exact active local provider session. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: false });
    const owner = rendererOwnerFromUrl(url);
    return localConciergeRendererResponse({
      campaigns: localConciergeRuntime().coordinator.list(owner).map(toLocalConciergeRendererCampaignSnapshot),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

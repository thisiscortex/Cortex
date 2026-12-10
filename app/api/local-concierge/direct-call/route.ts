import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  directCallInputFromRenderer,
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
 * Stage one exact user-supplied number for review. This is deliberately not a
 * dial endpoint: it creates an inert, owner-bound direct target only. The
 * coordinator keeps the raw number/purpose out of public state and this route
 * never reflects either value in its response or error text.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    // Authenticate loopback intent and the separate direct-call opt-in before
    // body parsing. A malformed or oversized body must not reveal route state.
    const url = requireLocalConciergeDirectCallRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const { phoneNumber, purpose } = directCallInputFromRenderer(
      await readLocalConciergeRendererJson(request),
    );
    return localConciergeRendererResponse({
      campaign: toLocalConciergeRendererCampaignSnapshot(
        localConciergeRuntime().coordinator.createDirectCall({ owner, phoneNumber, purpose }),
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

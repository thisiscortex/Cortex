import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeInboundRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Process-global, opaque feed for the isolated renderer supervisor. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({ pending: localConciergeRuntime().inbound.pending() });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
